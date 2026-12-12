import { describe, expect, it } from 'vitest';
import { SyncClient } from '../src/app/sync';
import { EditError, putCustomDeck, setSuspended, unlockFamilies, updateSettings } from '../src/core/edits';
import { builtInDecks } from '../src/core/defaultDecks';
import { familyId, mergeSettings, stampAll } from '../src/core/sync';
import { defaultSettings } from '../src/core/types';
import { memoryKv } from '../worker/dev/memoryKv';
import { sqliteDb } from '../worker/dev/sqliteDb';
import { app } from '../worker/src/app';
import { handleMcp, SCOPE_READ, SCOPE_WRITE, TOOLS } from '../worker/src/mcp';
import { DAY, FakeClock, local, makeController, runSession, seeded } from './helpers';

const ctx = { waitUntil: () => undefined, passThroughOnException: () => undefined };
const T0 = new Date('2026-12-01T12:00:00.000Z');

/** A family on the server with one device that has practised and synced. */
async function setup() {
  const db = sqliteDb();
  const kv = memoryKv();
  const clock = new FakeClock(local(2026, 12, 1, 17));
  const f = ((url: string | URL | Request, init?: RequestInit) => app(new Request(url, init), { DB: db, OAUTH_KV: kv as never }, ctx)) as typeof fetch;
  const { c, repo } = await makeController(clock, seeded(7));
  const s = new SyncClient(c, repo, { apiBase: 'https://facts.test/api/', fetch: f, now: clock.now, debounceMs: 60_000 });
  await s.load();
  await s.enable();
  for (let d = 0; d < 5; d++) {
    // A few misses on 2 × 3 so it shows up in the reports.
    await runSession(c, clock, (card) => (card.id === 'mul-2-1' && d < 2 ? 5 : card.answer), () => 2500);
    clock.advance(DAY);
  }
  await s.syncNow();
  const fid = await familyId(s.key!);
  let scopes = [SCOPE_READ, SCOPE_WRITE];
  let id = 0;
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const r = await handleMcp(
      new Request('https://facts.test/mcp', { method: 'POST', body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method: 'tools/call', params: { name, arguments: args } }) }),
      db,
      { familyId: fid, scopes, insufficientScope: (need) => new Response(need.join(' '), { status: 403 }) },
      clock.now,
    );
    if (r.status !== 200) return { status: r.status, text: await r.text() };
    const body = (await r.json()) as { result: { isError?: boolean; structuredContent?: any; content: { text: string }[] } };
    return { status: 200, error: body.result.isError ? body.result.content[0].text : null, data: body.result.structuredContent };
  };
  const eventCount = () => (db.raw.prepare('SELECT count(*) n FROM events').get() as { n: number }).n;
  return { db, clock, c, s, fid, call, eventCount, setScopes: (x: string[]) => (scopes = x) };
}

describe('MCP protocol', () => {
  const rpc = (body: unknown, method = 'POST') =>
    handleMcp(new Request('https://x.test/mcp', { method, body: method === 'POST' ? JSON.stringify(body) : undefined }), sqliteDb(), {
      familyId: 'f',
      scopes: [SCOPE_READ],
      insufficientScope: () => new Response(null, { status: 403 }),
    });

  it('initializes, negotiating the protocol version and advertising icons', async () => {
    const r = await (await rpc({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } } })).json();
    expect(r.result.protocolVersion).toBe('2025-06-18');
    expect(r.result.capabilities.tools).toBeDefined();
    expect(r.result.serverInfo.websiteUrl).toBe('https://x.test');
    expect(r.result.serverInfo.icons).toEqual([
      { src: 'https://x.test/icon-192.png', mimeType: 'image/png', sizes: ['192x192'] },
      { src: 'https://x.test/icon-512.png', mimeType: 'image/png', sizes: ['512x512'] },
      expect.objectContaining({ mimeType: 'image/svg+xml', sizes: ['any'] }),
    ]);
    expect(r.result.serverInfo.icons[2].src).toMatch(/^data:image\/svg\+xml;base64,/);

    // Local http:// origins must not emit insecure http: icon URLs.
    const localRes = await handleMcp(
      new Request('http://localhost:8787/mcp', { method: 'POST', body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25' } }) }),
      sqliteDb(),
      { familyId: 'f', scopes: [SCOPE_READ], insufficientScope: () => new Response(null, { status: 403 }) },
    );
    const localInfo = (await localRes.json()).result.serverInfo;
    expect(localInfo.websiteUrl).toBeUndefined();
    expect(localInfo.icons).toHaveLength(1);
    expect(localInfo.icons[0].src).toMatch(/^data:image\/svg\+xml;base64,/);

    const r2 = await (await rpc({ jsonrpc: '2.0', id: 2, method: 'initialize', params: { protocolVersion: '1999-01-01' } })).json();
    expect(r2.result.protocolVersion).toBe('2025-11-25');
  });

  it('answers notifications with 202, GET with 405, unknown methods with -32601', async () => {
    expect((await rpc({ jsonrpc: '2.0', method: 'notifications/initialized' })).status).toBe(202);
    expect((await rpc(null, 'GET')).status).toBe(405);
    expect((await (await rpc({ jsonrpc: '2.0', id: 3, method: 'resources/list' })).json()).error.code).toBe(-32601);
    expect((await rpc([{ jsonrpc: '2.0', id: 1, method: 'ping' }])).status).toBe(400);
  });

  it('lists every tool with a schema, marking which ones only read', async () => {
    const r = await (await rpc({ jsonrpc: '2.0', id: 1, method: 'tools/list' })).json();
    const names = r.result.tools.map((t: { name: string }) => t.name);
    expect(names).toEqual(TOOLS.map((t) => t.name));
    const ro = Object.fromEntries(r.result.tools.map((t: any) => [t.name, t.annotations.readOnlyHint]));
    expect(ro).toMatchObject({ get_overview: true, get_due: true, update_settings: false, put_custom_deck: false });
    for (const t of r.result.tools) expect(t.inputSchema.type).toBe('object');
  });

  it('no tool can record answers or alter the review history', () => {
    const names = TOOLS.map((t) => t.name).join(' ');
    expect(names).not.toMatch(/answer|review|reset|event|record/i);
  });
});

describe('MCP read tools', () => {
  it('report overview, families, facts, sessions, due facts, settings and decks', async () => {
    const t = await setup();
    const ov = (await t.call('get_overview')).data;
    expect(ov.facts).toBe(t.c.cards.length);
    expect(ov.lastPractice).not.toBeNull();
    expect(ov.decks.map((d: any) => d.deckId)).toEqual(['mul', 'addsub']);

    const fams = (await t.call('get_family_progress', { deckId: 'mul' })).data.families;
    expect(fams[0]).toMatchObject({ family: 'mul-2', name: '2 times table', unlocked: true });
    expect(fams[0].byStatus.learning + (fams[0].byStatus.new ?? 0) + (fams[0].byStatus.learned ?? 0)).toBe(12);

    const fact = (await t.call('get_fact_progress', { cardIds: ['mul-2-1'] })).data.facts[0];
    expect(fact).toMatchObject({ cardId: 'mul-2-1', prompt: '2 × 1', answer: 2 });
    // Same derivation as the device: replay of the same log.
    const st = t.c.states.get('mul-2-1')!;
    expect(fact.due).toBe(st.due);
    expect(fact.lapses).toBe(st.lapses);
    expect(fact.accuracy).toBeLessThan(1);
    expect(fact.medianSeconds).toBe(2.5);

    const learning = (await t.call('get_fact_progress', { status: 'learning', limit: 2 })).data;
    expect(learning.facts).toHaveLength(2);
    expect(learning.truncated).toBe(learning.total > 2);

    const hist = (await t.call('get_session_history', { days: 30 })).data.sessions;
    expect(hist).toHaveLength(5);
    expect(hist[4].newFacts).toBe(3); // newPerDay on the first day
    expect(hist[4].missed.some((m: any) => m.cardId === 'mul-2-1' && m.given === 5)).toBe(true);
    expect(hist[0].start > hist[4].start).toBe(true);

    const due = (await t.call('get_due', { hours: 48 })).data;
    expect(due.dueWithin).toBeGreaterThan(0);
    expect(due.nextSession.reviews + due.nextSession.newFacts).toBeGreaterThan(0);

    const set = (await t.call('get_settings')).data;
    expect(set.editable.newPerDay).toBe(3);
    expect(set.unlockedFamilies).toContain('mul-2');

    const decks = (await t.call('get_decks', { deckId: 'addsub', includeCards: true })).data.decks;
    expect(decks[0].cards).toHaveLength(200);
    expect(decks[0].builtIn).toBe(true);
  });

  it('rejects bad arguments with a readable error', async () => {
    const t = await setup();
    expect((await t.call('get_due', { hours: 0 })).error).toMatch(/hours/);
    expect((await t.call('get_overview', { nope: 1 })).error).toMatch(/Unknown argument/);
    expect((await t.call('get_fact_progress', { status: 'great' })).error).toMatch(/status/);
  });

  it('refuses a family that was deleted after the token was issued', async () => {
    const t = await setup();
    await t.s.deleteRemote();
    expect((await t.call('get_overview')).error).toMatch(/no longer exists/);
  });
});

describe('MCP edit tools', () => {
  it('need the write scope (403 step-up) and never touch the review log', async () => {
    const t = await setup();
    t.setScopes([SCOPE_READ]);
    const denied = await t.call('update_settings', { newPerDay: 5 });
    expect(denied.status).toBe(403);
    expect(denied.text).toBe('progress:read progress:write');
    expect((await t.call('get_settings')).status).toBe(200);

    t.setScopes([SCOPE_READ, SCOPE_WRITE]);
    const before = t.eventCount();
    const eventsBefore = t.db.raw.prepare('SELECT seq, id, body FROM events ORDER BY seq').all();
    expect((await t.call('update_settings', { newPerDay: 5, deckOrder: ['addsub'], decks: { mul: { slowMs: 3000, lapseMs: 5000 } } })).error).toBeNull();
    expect((await t.call('unlock_families', { families: ['mul-10'] })).error).toBeNull();
    expect((await t.call('set_suspended', { cards: ['mul-2-1'], families: ['add-doubles'], suspended: true })).error).toBeNull();
    const deck = { deckId: 'bonds', name: 'Bonds to 100', version: 1, cards: [{ id: 'b-30', prompt: '30 + ? = 100', answer: 70, family: 'tens', order: 1 }] };
    expect((await t.call('put_custom_deck', { deck })).error).toBeNull();
    expect(t.eventCount()).toBe(before);
    expect(t.db.raw.prepare('SELECT seq, id, body FROM events ORDER BY seq').all()).toEqual(eventsBefore);
  });

  it('reach devices through the sync merge, without losing their own changes', async () => {
    const t = await setup();
    t.clock.advance(60_000);
    // The device changes a different field before the edit arrives.
    await t.c.updateSettings({ maxMinutesPerSession: 8 });
    t.clock.advance(60_000);
    const r = (await t.call('update_settings', { newPerDay: 5, decks: { addsub: { enabled: false } } })).data;
    expect(r.changed.sort()).toEqual(['decks', 'newPerDay']);
    await t.call('set_suspended', { families: ['mul-2'], suspended: true });
    const deck = { deckId: 'bonds', name: 'Bonds to 100', version: 1, cards: [1, 2, 3].map((i) => ({ id: `b-${i}0`, prompt: `${i}0 + ? = 100`, answer: 100 - i * 10, family: 'tens', order: i })) };
    const put = (await t.call('put_custom_deck', { deck })).data;
    expect(put.deck).toMatchObject({ deckId: 'bonds', version: 1, created: true });

    await t.s.syncNow();
    expect(t.c.settings.newPerDay).toBe(5);
    expect(t.c.settings.maxMinutesPerSession).toBe(8); // the device's own change survived
    expect(t.c.settings.decks.addsub.enabled).toBe(false);
    expect(t.c.settings.suspendedFamilies).toContain('mul-2');
    expect(t.c.decks.map((d) => d.deckId)).toContain('bonds');
    expect(t.c.settings.unlockedFamilies).toContain('tens');
    const s = (await t.call('get_settings')).data;
    expect(s.editable.maxMinutesPerSession).toBe(8);
    // With the new deck first, the next session draws from it, not from suspended or disabled ones.
    t.clock.advance(1000);
    await t.call('update_settings', { deckOrder: ['bonds'] });
    await t.s.syncNow();
    expect(t.c.settings.deckOrder).toEqual(['bonds', 'mul', 'addsub']);
    const plan = t.c.plan();
    expect(plan.queue.some((c) => c.deckId === 'bonds')).toBe(true);
    expect(plan.queue.some((c) => c.family === 'mul-2' || c.deckId === 'addsub')).toBe(false);

    // Updating the deck bumps its version so every device takes it.
    t.clock.advance(60_000);
    const upd = (await t.call('put_custom_deck', { deck: { ...deck, cards: deck.cards.slice(0, 2) } })).data;
    expect(upd.deck.version).toBe(2);
    expect(upd.removedCardIds).toEqual(['b-30']);
    await t.s.syncNow();
    expect(t.c.decks.find((d) => d.deckId === 'bonds')!.cards).toHaveLength(2);
  });

  it('report a field a device changed more recently as not applied', async () => {
    const t = await setup();
    // A device whose clock runs a day ahead set newPerDay.
    await t.c.updateSettings({ newPerDay: 2 });
    await t.s.syncNow();
    t.clock.advance(-DAY);
    const r = (await t.call('update_settings', { newPerDay: 6 })).data;
    expect(r.notApplied).toEqual(['newPerDay']);
    expect((await t.call('get_settings')).data.editable.newPerDay).toBe(2);
  });

  it('validate edits', async () => {
    const t = await setup();
    expect((await t.call('update_settings', { newPerDay: 100 })).error).toMatch(/between 0 and 20/);
    expect((await t.call('update_settings', { deckOrder: ['nope'] })).error).toMatch(/Unknown deck/);
    expect((await t.call('update_settings', { decks: { mul: { fastMs: 9000, slowMs: 8000 } } })).error).toMatch(/fastMs/);
    expect((await t.call('update_settings', { decks: { mul: { slowMs: 5000, lapseMs: 4000 } } })).error).toMatch(/lapseMs/);
    expect((await t.call('update_settings', { requestRetention: 0.8 })).error).toMatch(/Unknown argument/);
    expect((await t.call('unlock_families', { families: ['mul-99'] })).error).toMatch(/Unknown family/);
    expect((await t.call('set_suspended', { cards: ['zzz'], suspended: true })).error).toMatch(/Unknown card/);
    const mul = builtInDecks()[0];
    expect((await t.call('put_custom_deck', { deck: { ...mul, version: 9 } })).error).toMatch(/built-in/);
    expect((await t.call('put_custom_deck', { deck: { deckId: 'x', name: 'X', version: 1, cards: [{ id: 'mul-2-3', prompt: 'a', answer: 1, family: 'f', order: 1 }] } })).error).toMatch(/already used/);
    expect((await t.call('put_custom_deck', { deck: { deckId: 'x', name: 'X', version: 1, cards: [{ id: 'a', prompt: 'a', answer: -1, family: 'f', order: 1 }] } })).error).toMatch(/non-negative/);
  });
});

describe('pure edits', () => {
  const decks = builtInDecks();
  const settings = { ...defaultSettings(), deckOrder: ['mul', 'addsub'], unlockedFamilies: ['mul-2'] };
  const doc = { settings, clock: stampAll(settings, '2026-11-01T00:00:00.000Z') };

  it('stamp only the fields they change, so merges are per field', () => {
    const r = updateSettings(doc, decks, { numbers: { newPerDay: 4 } }, T0);
    expect(r.changed).toEqual(['newPerDay']);
    expect(r.clock.newPerDay).toBe(T0.toISOString());
    expect(r.clock.maxReviewsPerSession).toBe(doc.clock.maxReviewsPerSession);
    // Symmetric with a device copy changed elsewhere.
    const dev = { ...settings, maxMinutesPerSession: 7 };
    const devClock = { ...doc.clock, maxMinutesPerSession: '2026-12-01T13:00:00.000Z' };
    expect(mergeSettings(r.settings, r.clock, dev, devClock)).toEqual(mergeSettings(dev, devClock, r.settings, r.clock));
  });

  it('are no-ops when nothing changes', () => {
    expect(unlockFamilies(doc, decks, ['mul-2'], T0).changed).toEqual([]);
    expect(setSuspended(doc, decks, { cards: ['mul-2-3'] }, false, T0).changed).toEqual([]);
  });

  it('refuse partner ids outside the deck', () => {
    const bad = { deckId: 'x', name: 'X', version: 1, cards: [{ id: 'a', prompt: 'a', answer: 1, family: 'f', order: 1, partner: 'zz' }] };
    expect(() => putCustomDeck(doc, decks, bad, T0)).toThrow(EditError);
  });
});
