import { describe, expect, it } from 'vitest';
import { multiplicationDeck } from '../src/core/defaultDecks';
import { newFamilyKey, stampAll, type SyncRequest, type SyncResponse } from '../src/core/sync';
import { defaultSettings, type AnswerEvent } from '../src/core/types';
import { sqliteDb } from '../worker/dev/sqliteDb';
import { handle } from '../worker/src/handler';

const ev = (i: number, extra: Partial<AnswerEvent> = {}): AnswerEvent => ({
  kind: 'review',
  id: `ev-${i}`,
  cardId: 'mul-2-3',
  ts: new Date(Date.UTC(2026, 11, 1) + i * 1000).toISOString(),
  deviceId: 'dev',
  correct: true,
  latencyMs: 2000,
  rating: 3,
  graded: true,
  ...extra,
});

function client(db = sqliteDb(), key = newFamilyKey()) {
  const call = async (body: unknown, opts: { method?: string; path?: string; auth?: string | null; raw?: string } = {}) => {
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    const a = opts.auth === undefined ? key : opts.auth;
    if (a) headers.authorization = `Bearer ${a}`;
    const r = await handle(
      new Request(`https://x.test${opts.path ?? '/api/sync'}`, {
        method: opts.method ?? 'POST',
        headers,
        body: opts.method === 'DELETE' ? undefined : (opts.raw ?? JSON.stringify(body)),
      }),
      db,
    );
    return { status: r.status, body: (await r.json()) as SyncResponse & { error?: string } };
  };
  const sync = (req: Partial<SyncRequest>) => call({ cursor: 0, events: [], ...req });
  return { db, key, call, sync };
}

describe('sync API', () => {
  it('rejects requests without a well-formed family key', async () => {
    const c = client();
    expect((await c.call({}, { auth: null })).status).toBe(401);
    expect((await c.call({}, { auth: 'not-a-key' })).status).toBe(401);
  });

  it('an unknown family is 404 unless create is set', async () => {
    const c = client();
    const r = await c.sync({ events: [ev(1)] });
    expect(r.status).toBe(404);
    expect(r.body.error).toMatch(/No family/);
    const r2 = await c.sync({ events: [ev(1)], create: true });
    expect(r2.status).toBe(200);
    expect(r2.body.events).toHaveLength(1);
  });

  it('never stores the raw key', async () => {
    const c = client();
    await c.sync({ create: true });
    const row = c.db.raw.prepare('SELECT id FROM families').get() as { id: string };
    expect(row.id).toMatch(/^[0-9a-f]{64}$/);
    expect(row.id).not.toContain(c.key);
  });

  it('events are idempotent (same id twice is stored once)', async () => {
    const c = client();
    await c.sync({ create: true, events: [ev(1), ev(2)] });
    const r = await c.sync({ events: [ev(2), ev(3)] });
    expect(r.body.events.map((e) => e.id)).toEqual(['ev-1', 'ev-2', 'ev-3']);
  });

  it('pulls only events after the cursor', async () => {
    const c = client();
    const r1 = await c.sync({ create: true, events: [ev(1), ev(2)] });
    const r2 = await c.sync({ cursor: r1.body.cursor, events: [ev(3)] });
    expect(r2.body.events.map((e) => e.id)).toEqual(['ev-3']);
    const r3 = await c.sync({ cursor: r2.body.cursor });
    expect(r3.body.events).toEqual([]);
    expect(r3.body.cursor).toBe(r2.body.cursor);
  });

  it('pages large pulls', async () => {
    const c = client();
    await c.sync({ create: true });
    for (let b = 0; b < 3; b++) await c.sync({ events: Array.from({ length: 2000 }, (_, i) => ev(b * 2000 + i)) });
    const p1 = await c.sync({});
    expect(p1.body.events).toHaveLength(5000);
    expect(p1.body.hasMore).toBe(true);
    const p2 = await c.sync({ cursor: p1.body.cursor });
    expect(p2.body.events).toHaveLength(1000);
    expect(p2.body.hasMore).toBe(false);
  });

  it('families are isolated from each other', async () => {
    const db = sqliteDb();
    const a = client(db);
    const b = client(db);
    await a.sync({ create: true, events: [ev(1)] });
    const r = await b.sync({ create: true });
    expect(r.body.events).toEqual([]);
  });

  it('merges settings per field (last writer wins)', async () => {
    const c = client();
    const s = defaultSettings();
    await c.sync({ create: true, settings: s, settingsClock: stampAll(s, '2026-12-01T00:00:00Z') });
    // Device A changes newPerDay; device B (older copy) changes the session cap.
    await c.sync({ settings: { ...s, newPerDay: 4 }, settingsClock: { ...stampAll(s, '2026-12-01T00:00:00Z'), newPerDay: '2026-12-02T00:00:00Z' } });
    const r = await c.sync({
      settings: { ...s, maxReviewsPerSession: 30 },
      settingsClock: { ...stampAll(s, '2026-12-01T00:00:00Z'), maxReviewsPerSession: '2026-12-03T00:00:00Z' },
    });
    expect(r.body.settings!.newPerDay).toBe(4);
    expect(r.body.settings!.maxReviewsPerSession).toBe(30);
  });

  it('keeps the newest version of each deck', async () => {
    const c = client();
    const d = multiplicationDeck();
    await c.sync({ create: true, decks: [{ ...d, version: 2 }] });
    const r = await c.sync({ decks: [d] });
    expect(r.body.decks).toHaveLength(1);
    expect(r.body.decks[0].version).toBe(2);
  });

  it('validates input', async () => {
    const c = client();
    await c.sync({ create: true });
    expect((await c.sync({ events: [{ id: 'x' }] as never })).status).toBe(400);
    expect((await c.sync({ cursor: -1 })).status).toBe(400);
    expect((await c.sync({ decks: [{ deckId: '' }] as never })).status).toBe(400);
    expect((await c.call(null, { raw: '{nope' })).status).toBe(400);
    expect((await c.sync({ events: Array.from({ length: 2001 }, (_, i) => ev(i)) })).status).toBe(413);
  });

  it('DELETE /api/family erases the family', async () => {
    const c = client();
    await c.sync({ create: true, events: [ev(1)] });
    expect((await c.call(null, { method: 'DELETE', path: '/api/family' })).status).toBe(200);
    expect((await c.sync({})).status).toBe(404);
    expect(c.db.raw.prepare('SELECT count(*) n FROM events').get()).toMatchObject({ n: 0 });
  });
});
