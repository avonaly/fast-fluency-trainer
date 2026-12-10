// Sync API. Pure Web Request → Response over a minimal D1-shaped database,
// so the same code runs in a Cloudflare Worker and in Node (tests, local
// dev server).

import { validEvent } from '../../src/core/backup';
import { DeckError, validateDeck } from '../../src/core/deck';
import {
  familyId,
  isFamilyKey,
  MAX_BODY_BYTES,
  MAX_PULL_EVENTS,
  MAX_PUSH_EVENTS,
  mergeSettings,
  newerDeck,
  type SettingsClock,
  type SyncResponse,
} from '../../src/core/sync';
import type { DeckFile, ReviewEvent, Settings } from '../../src/core/types';

export interface Stmt {
  bind(...values: unknown[]): Stmt;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
  run(): Promise<unknown>;
}
export interface Db {
  prepare(sql: string): Stmt;
  /** Runs the statements in one transaction. */
  batch(stmts: Stmt[]): Promise<unknown[]>;
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  });
const fail = (status: number, error: string) => json({ error }, status);

async function auth(req: Request): Promise<string | null> {
  const m = /^Bearer ([a-z2-7]+)$/.exec(req.headers.get('authorization') ?? '');
  if (!m || !isFamilyKey(m[1])) return null;
  return familyId(m[1]);
}

async function readBody(req: Request): Promise<unknown> {
  const len = Number(req.headers.get('content-length') ?? 0);
  if (len > MAX_BODY_BYTES) throw new HttpError(413, 'Request too large.');
  const text = await req.text();
  if (text.length > MAX_BODY_BYTES) throw new HttpError(413, 'Request too large.');
  try {
    return JSON.parse(text);
  } catch {
    throw new HttpError(400, 'Body is not JSON.');
  }
}

class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

export async function handle(req: Request, db: Db, now: () => Date = () => new Date()): Promise<Response> {
  const url = new URL(req.url);
  try {
    if (url.pathname.endsWith('/api/health')) return json({ ok: true });
    const fid = await auth(req);
    if (!fid) return fail(401, 'Missing or malformed family key.');
    if (url.pathname.endsWith('/api/sync') && req.method === 'POST') return await sync(req, db, fid, now);
    if (url.pathname.endsWith('/api/family') && req.method === 'DELETE') {
      await db.batch([
        db.prepare('DELETE FROM events WHERE family_id = ?').bind(fid),
        db.prepare('DELETE FROM docs WHERE family_id = ?').bind(fid),
        db.prepare('DELETE FROM families WHERE id = ?').bind(fid),
      ]);
      return json({ deleted: true });
    }
    return fail(404, 'Not found.');
  } catch (e) {
    if (e instanceof HttpError) return fail(e.status, e.message);
    if (e instanceof DeckError) return fail(400, e.message);
    console.error(e);
    return fail(500, 'Server error.');
  }
}

async function sync(req: Request, db: Db, fid: string, now: () => Date): Promise<Response> {
  const body = (await readBody(req)) as Record<string, unknown>;
  if (!body || typeof body !== 'object') throw new HttpError(400, 'Bad request.');
  const cursor = Number(body.cursor ?? 0);
  if (!Number.isInteger(cursor) || cursor < 0) throw new HttpError(400, 'Bad cursor.');
  const events = (body.events ?? []) as unknown[];
  if (!Array.isArray(events)) throw new HttpError(400, 'events must be an array.');
  if (events.length > MAX_PUSH_EVENTS) throw new HttpError(413, `At most ${MAX_PUSH_EVENTS} events per request.`);
  const bad = events.findIndex((e) => !validEvent(e) || (e as ReviewEvent).id.length > 100);
  if (bad >= 0) throw new HttpError(400, `Event #${bad + 1} is malformed.`);
  const decks = ((body.decks ?? []) as unknown[]).map((d) => validateDeck(d));
  const settings = body.settings as Settings | undefined;
  if (settings !== undefined && (typeof settings !== 'object' || settings === null || Array.isArray(settings)))
    throw new HttpError(400, 'settings must be an object.');
  const clock = (body.settingsClock ?? {}) as SettingsClock;

  const ts = now().toISOString();
  const fam = await db.prepare('SELECT id FROM families WHERE id = ?').bind(fid).first();
  if (!fam) {
    if (body.create !== true) return fail(404, 'No family with that code. Check the code, or turn on sync on the first device.');
    await db.prepare('INSERT OR IGNORE INTO families (id, created_at, last_seen) VALUES (?, ?, ?)').bind(fid, ts, ts).run();
  }

  const writes: Stmt[] = [db.prepare('UPDATE families SET last_seen = ? WHERE id = ?').bind(ts, fid)];
  for (const e of events as ReviewEvent[])
    writes.push(db.prepare('INSERT OR IGNORE INTO events (family_id, id, body) VALUES (?, ?, ?)').bind(fid, e.id, JSON.stringify(e)));

  // Settings: per-field last-writer-wins.
  const sRow = await db.prepare("SELECT body FROM docs WHERE family_id = ? AND kind = 'settings'").bind(fid).first<{ body: string }>();
  let stored = sRow ? (JSON.parse(sRow.body) as { settings: Settings; clock: SettingsClock }) : null;
  if (settings) {
    const merged = stored ? mergeSettings(stored.settings, stored.clock, settings, clock) : { settings, clock };
    if (!stored || JSON.stringify(merged) !== JSON.stringify(stored)) {
      stored = merged;
      writes.push(
        db.prepare("INSERT OR REPLACE INTO docs (family_id, kind, body) VALUES (?, 'settings', ?)").bind(fid, JSON.stringify(merged)),
      );
    }
  }

  // Decks: per-deck last-writer-wins.
  const dRows = await db.prepare("SELECT body FROM docs WHERE family_id = ? AND kind LIKE 'deck:%'").bind(fid).all<{ body: string }>();
  const deckMap = new Map<string, DeckFile>(dRows.results.map((r) => {
    const d = JSON.parse(r.body) as DeckFile;
    return [d.deckId, d];
  }));
  for (const d of decks) {
    const have = deckMap.get(d.deckId);
    const win = have ? newerDeck(have, d) : d;
    if (win !== have) {
      deckMap.set(d.deckId, win);
      writes.push(db.prepare('INSERT OR REPLACE INTO docs (family_id, kind, body) VALUES (?, ?, ?)').bind(fid, `deck:${d.deckId}`, JSON.stringify(win)));
    }
  }

  for (let i = 0; i < writes.length; i += 500) await db.batch(writes.slice(i, i + 500));

  const rows = await db
    .prepare('SELECT seq, body FROM events WHERE family_id = ? AND seq > ? ORDER BY seq LIMIT ?')
    .bind(fid, cursor, MAX_PULL_EVENTS + 1)
    .all<{ seq: number; body: string }>();
  const page = rows.results.slice(0, MAX_PULL_EVENTS);
  const res: SyncResponse = {
    events: page.map((r) => JSON.parse(r.body) as ReviewEvent),
    cursor: page.length ? page[page.length - 1].seq : cursor,
    hasMore: rows.results.length > MAX_PULL_EVENTS,
    settings: stored?.settings ?? null,
    settingsClock: stored?.clock ?? {},
    decks: [...deckMap.values()],
  };
  return json(res);
}
