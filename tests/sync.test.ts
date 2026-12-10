import { describe, expect, it } from 'vitest';
import { SyncClient } from '../src/app/sync';
import { replay } from '../src/core/scheduler';
import {
  formatFamilyKey,
  isFamilyKey,
  mergeDecks,
  mergeSettings,
  newFamilyKey,
  parseFamilyKey,
  stampAll,
} from '../src/core/sync';
import { multiplicationDeck } from '../src/core/defaultDecks';
import { defaultSettings, type AnswerEvent } from '../src/core/types';
import { sqliteDb } from '../worker/dev/sqliteDb';
import { handle } from '../worker/src/handler';
import { DAY, FakeClock, local, makeController, runSession, seeded } from './helpers';

describe('family key', () => {
  it('is 26 base32 characters and parses from a link or a grouped code', () => {
    const k = newFamilyKey();
    expect(isFamilyKey(k)).toBe(true);
    expect(new Set(Array.from({ length: 50 }, () => newFamilyKey())).size).toBe(50);
    expect(parseFamilyKey(`https://facts.example/#join=${k}`)).toBe(k);
    expect(parseFamilyKey(formatFamilyKey(k).toUpperCase())).toBe(k);
    expect(parseFamilyKey(` ${formatFamilyKey(k)} `)).toBe(k);
    expect(parseFamilyKey('hello')).toBeNull();
  });
});

describe('merge rules', () => {
  const s = defaultSettings();
  const t0 = stampAll(s, '2026-12-01T00:00:00.000Z');

  it('settings: per-field last writer wins, both directions agree', () => {
    const a = { ...s, newPerDay: 4 };
    const ac = { ...t0, newPerDay: '2026-12-02T00:00:00.000Z' };
    const b = { ...s, maxMinutesPerSession: 8 };
    const bc = { ...t0, maxMinutesPerSession: '2026-12-03T00:00:00.000Z' };
    const ab = mergeSettings(a, ac, b, bc);
    const ba = mergeSettings(b, bc, a, ac);
    expect(ab.settings.newPerDay).toBe(4);
    expect(ab.settings.maxMinutesPerSession).toBe(8);
    expect(ab).toEqual(ba);
  });

  it('settings: an unstamped (fresh) device loses to a stamped family copy', () => {
    const fresh = defaultSettings();
    const family = { ...s, newPerDay: 2 };
    expect(mergeSettings(fresh, {}, family, t0).settings.newPerDay).toBe(2);
  });

  it('decks: higher version wins, then later updatedAt', () => {
    const d = multiplicationDeck();
    expect(mergeDecks([d], [{ ...d, version: 2 }])[0].version).toBe(2);
    expect(mergeDecks([{ ...d, updatedAt: 'b' }], [{ ...d, updatedAt: 'a' }])[0].updatedAt).toBe('b');
  });

  it('replay: two devices grading the same card on the same day count once', () => {
    const base = { kind: 'review' as const, cardId: 'c', correct: true, latencyMs: 2000, rating: 3 as const, graded: true };
    const one: AnswerEvent[] = [{ ...base, id: 'a', ts: '2026-12-01T17:00:00.000Z', deviceId: 'phone' }];
    const two: AnswerEvent[] = [...one, { ...base, id: 'b', ts: '2026-12-01T17:30:00.000Z', deviceId: 'ipad', rating: 1, correct: false }];
    expect(replay(two, defaultSettings())).toEqual(replay(one, defaultSettings()));
  });
});

/** A fetch that calls the Worker handler directly, with an on/off switch. */
function serverFetch() {
  const db = sqliteDb();
  const net = { online: true, calls: 0 };
  const f = (async (input: RequestInfo | URL, init?: RequestInit) => {
    if (!net.online) throw new TypeError('Failed to fetch');
    net.calls++;
    return handle(new Request(input, init), db);
  }) as typeof fetch;
  return { f, net, db };
}

async function device(clock: FakeClock, f: typeof fetch, seed: number) {
  const { c, repo } = await makeController(clock, seeded(seed));
  const s = new SyncClient(c, repo, { apiBase: 'https://facts.test/api/', fetch: f, now: clock.now, debounceMs: 60_000 });
  await s.load();
  return { c, s };
}

describe('two devices syncing through the server', () => {
  it('child and parent converge on events, state, settings and plan', async () => {
    const clock = new FakeClock(local(2026, 12, 1, 17));
    const { f } = serverFetch();
    const child = await device(clock, f, 1);
    // Some practice before sync was turned on.
    await runSession(child.c, clock);
    await child.s.enable();
    expect(child.s.status.pending).toBe(0);

    const parent = await device(clock, f, 2);
    await parent.s.join(child.s.joinLink('https://facts.test', '/')!, 'parent');
    expect(parent.s.role).toBe('parent');
    expect(parent.c.events).toHaveLength(child.c.events.length);
    expect(parent.c.states).toEqual(child.c.states);

    // The parent changes a setting; the child picks it up.
    await parent.c.updateSettings({ newPerDay: 4 });
    await parent.s.syncNow();
    await child.s.syncNow();
    expect(child.c.settings.newPerDay).toBe(4);

    // More practice on the child over several days.
    for (let d = 1; d < 12; d++) {
      clock.t = local(2026, 12, 1, 17) + d * DAY;
      await runSession(child.c, clock);
      await child.s.syncNow();
    }
    await parent.s.syncNow();
    expect(parent.c.states).toEqual(child.c.states);
    expect(parent.c.settings).toEqual(child.c.settings);
    expect(parent.c.plan().queue.map((x) => x.id)).toEqual(child.c.plan().queue.map((x) => x.id));
  });

  it('works offline: answers queue up and are pushed when back online', async () => {
    const clock = new FakeClock(local(2026, 12, 1, 17));
    const { f, net } = serverFetch();
    const a = await device(clock, f, 1);
    await a.s.enable();
    const b = await device(clock, f, 2);
    await b.s.join(a.s.key!, 'parent');

    net.online = false;
    await runSession(a.c, clock);
    await a.s.syncNow();
    expect(a.s.status.error).toMatch(/Offline/);
    expect(a.s.status.pending).toBe(3);

    net.online = true;
    await a.s.syncNow();
    expect(a.s.status.error).toBeNull();
    expect(a.s.status.pending).toBe(0);
    await b.s.syncNow();
    expect(b.c.events).toHaveLength(3);
  });

  it('two children practising on two devices merge (the earlier answer of the day counts)', async () => {
    const clock = new FakeClock(local(2026, 12, 1, 17));
    const { f } = serverFetch();
    const phone = await device(clock, f, 1);
    await phone.s.enable();
    const ipad = await device(clock, f, 2);
    await ipad.s.join(phone.s.key!, 'child');
    // Both practise the same new cards on the same day without syncing in between.
    await runSession(phone.c, clock);
    clock.advance(3600_000);
    await runSession(ipad.c, clock, (card) => card.answer + 1); // all wrong
    await phone.s.syncNow();
    await ipad.s.syncNow();
    await phone.s.syncNow();
    expect(phone.c.states).toEqual(ipad.c.states);
    // The phone's (earlier, correct) answers set the schedule.
    for (const st of phone.c.states.values()) expect(st.consecutiveCorrect).toBe(1);
  });

  it('joining with a wrong code fails clearly and leaves sync off', async () => {
    const clock = new FakeClock(local(2026, 12, 1, 17));
    const { f } = serverFetch();
    const d = await device(clock, f, 1);
    await expect(d.s.join(newFamilyKey(), 'child')).rejects.toThrow(/No family/);
    await expect(d.s.join('banana', 'child')).rejects.toThrow(/family code/);
    expect(d.s.status.enabled).toBe(false);
    expect(d.c.trackPending).toBe(false);
  });

  it('uploads a big history in chunks', async () => {
    const clock = new FakeClock(local(2026, 9, 1, 17));
    const { f, net } = serverFetch();
    const a = await device(clock, f, 1);
    const rng = seeded(9);
    await a.c.updateSettings({ newPerDay: 20 });
    for (let d = 0; d < 150; d++) {
      clock.t = local(2026, 9, 1, 17) + d * DAY;
      await runSession(a.c, clock, (x) => (rng() < 0.3 ? x.answer + 1 : x.answer), () => 1500);
    }
    expect(a.c.events.length).toBeGreaterThan(2000);
    await a.s.enable();
    expect(net.calls).toBeGreaterThan(1);
    const b = await device(clock, f, 2);
    await b.s.join(a.s.key!, 'parent');
    expect(b.c.events).toHaveLength(a.c.events.length);
    expect(b.c.states).toEqual(a.c.states);
  });

  it('deleting the family erases the server copy and turns sync off', async () => {
    const clock = new FakeClock(local(2026, 12, 1, 17));
    const { f, db } = serverFetch();
    const a = await device(clock, f, 1);
    await runSession(a.c, clock);
    await a.s.enable();
    await a.s.deleteRemote();
    expect(a.s.status.enabled).toBe(false);
    expect(db.raw.prepare('SELECT count(*) n FROM events').get()).toMatchObject({ n: 0 });
    expect(a.c.events).toHaveLength(3); // local data stays
  });
});
