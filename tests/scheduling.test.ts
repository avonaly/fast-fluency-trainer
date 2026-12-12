import { describe, expect, it } from 'vitest';
import { Controller, SettingsError, type SessionStore } from '../src/app/controller';
import { nextDayStart } from '../src/core/day';
import { interleave, planSession } from '../src/core/plan';
import { replay } from '../src/core/scheduler';
import type { SessionSnapshot } from '../src/core/session';
import { Again, Easy, Good, Hard, type AnswerEvent } from '../src/core/types';
import { DAY, FakeClock, local, makeController, mkCard, runSession, seeded } from './helpers';

const reviews = (c: { events: unknown[] }) => c.events.filter((e) => (e as AnswerEvent).kind === 'review') as AnswerEvent[];

describe('scheduling through the controller (fake clock, fake IndexedDB)', () => {
  it('first day: only the new-card cap (3) is introduced, from the earliest family', async () => {
    const clock = new FakeClock(local(2026, 12, 10, 17));
    const { c } = await makeController(clock);
    const plan = c.plan();
    expect(plan.queue.map((x) => x.id)).toEqual(['mul-2-1', 'mul-2-2', 'mul-2-10']);
    await runSession(c, clock);
    // A second session the same day has nothing new to offer.
    expect(c.plan().queue).toHaveLength(0);
  });

  it('new-card cap is per scheduling day and respects the 4 a.m. rollover', async () => {
    const clock = new FakeClock(local(2026, 12, 10, 21));
    const { c } = await makeController(clock);
    await runSession(c, clock);
    clock.t = local(2026, 12, 11, 1); // after midnight, same scheduling day
    expect(c.plan().newCount).toBe(0);
    clock.t = local(2026, 12, 11, 4, 1); // new day
    expect(c.plan().newCount).toBe(3);
  });

  it('parent can change the new-card cap', async () => {
    const clock = new FakeClock(local(2026, 12, 10, 17));
    const { c } = await makeController(clock);
    await c.updateSettings({ newPerDay: 4 });
    expect(c.plan().newCount).toBe(4);
  });

  it('parent speed thresholds must rise (Easy < Good < Again), as remote edits require', async () => {
    const clock = new FakeClock(local(2026, 12, 10, 17));
    const { c } = await makeController(clock);
    const mul = c.settings.decks.mul;
    const withMul = (p: object) => ({ decks: { ...c.settings.decks, mul: { ...mul, ...p } } });
    await expect(c.updateSettings(withMul({ slowMs: 5000 }))).rejects.toThrow(SettingsError); // above lapseMs 4000
    await expect(c.updateSettings(withMul({ fastMs: 3000 }))).rejects.toThrow(SettingsError); // above slowMs 2500
    expect(c.settings.decks.mul).toEqual(mul); // nothing saved
    await c.updateSettings(withMul({ slowMs: 3000, lapseMs: 5000 }));
    expect(c.settings.decks.mul).toMatchObject({ slowMs: 3000, lapseMs: 5000 });

    // Settings from before lapseMs existed: "Again" is off, and a slow Good is still allowed.
    await c.updateSettings({ decks: { ...c.settings.decks, mul: { enabled: true, fastMs: 3000, slowMs: 8000, perExtraDigitMs: 500 } } });
    await expect(c.updateSettings(withMul({ fastMs: 3000, slowMs: 8000, lapseMs: 4000 }))).rejects.toThrow(SettingsError);
    // Toggling a deck whose thresholds are unchanged is never refused.
    await c.updateSettings({ decks: { ...c.settings.decks, mul: { ...c.settings.decks.mul, enabled: false } } });
    expect(c.settings.decks.mul.enabled).toBe(false);
  });

  it('same-day relearning: a miss is re-queued in the session, FSRS sends it to tomorrow, not later today', async () => {
    const clock = new FakeClock(local(2026, 12, 10, 17));
    const { c } = await makeController(clock);
    let missed = false;
    const log = await runSession(c, clock, (card) => {
      if (card.id === 'mul-2-2' && !missed) {
        missed = true;
        return 5;
      }
      return card.answer;
    });
    expect(log.map((a) => a.card.id)).toEqual(['mul-2-1', 'mul-2-2', 'mul-2-10', 'mul-2-2']);
    const evs = reviews(c).filter((e) => e.cardId === 'mul-2-2');
    expect(evs.map((e) => [e.correct, e.graded, e.rating])).toEqual([
      [false, true, Again],
      [true, false, Good],
    ]);
    const st = c.states.get('mul-2-2')!;
    expect(st.consecutiveCorrect).toBe(0); // the ungraded re-try does not count
    // Due tomorrow (within the next scheduling day), not today.
    expect(new Date(st.due).getTime()).toBeGreaterThanOrEqual(nextDayStart(clock.now()).getTime());
    expect(new Date(st.due).getTime()).toBeLessThan(nextDayStart(clock.now()).getTime() + DAY);
  });

  it('fast correct answers are rated Easy from the very first review', async () => {
    const clock = new FakeClock(local(2026, 12, 1, 17));
    const { c } = await makeController(clock);
    await c.updateSettings({ newPerDay: 1 });
    for (let d = 0; d < 30; d++) {
      clock.t = local(2026, 12, 1, 17) + d * DAY;
      await runSession(c, clock, (x) => x.answer, () => 1000);
    }
    const first = reviews(c)
      .filter((e) => e.cardId === 'mul-2-1' && e.graded)
      .map((e) => e.rating);
    expect(first.length).toBeGreaterThanOrEqual(2);
    expect(first.every((x) => x === Easy)).toBe(true);
  });

  it('slow but correct answers are rated Hard in the Hard band from the first review', async () => {
    const clock = new FakeClock(local(2026, 12, 1, 17));
    const { c } = await makeController(clock);
    await c.updateSettings({ newPerDay: 1 });
    for (let d = 0; d < 15; d++) {
      clock.t = local(2026, 12, 1, 17) + d * DAY;
      await runSession(c, clock, (x) => x.answer, () => 3000);
    }
    const r = reviews(c)
      .filter((e) => e.cardId === 'mul-2-1' && e.graded)
      .map((e) => e.rating);
    expect(r.length).toBeGreaterThanOrEqual(4);
    expect(r.every((x) => x === Hard)).toBe(true);
  });

  it('very slow correct answers (> lapseMs) rate Again and silently re-queue in-session', async () => {
    const clock = new FakeClock(local(2026, 12, 10, 17));
    const { c } = await makeController(clock);
    let slowOnce = false;
    const log = await runSession(
      c,
      clock,
      (card) => card.answer,
      (card) => {
        if (card.id === 'mul-2-2' && !slowOnce) {
          slowOnce = true;
          return 6000; // > 4 s lapseMs -> Again + silent requeue
        }
        return 2300;
      },
    );
    expect(log.map((a) => a.card.id)).toEqual(['mul-2-1', 'mul-2-2', 'mul-2-10', 'mul-2-2']);
    const evs = reviews(c).filter((e) => e.cardId === 'mul-2-2');
    expect(evs.map((e) => [e.correct, e.graded, e.rating])).toEqual([
      [true, true, Again],
      [true, false, Good],
    ]);
    // Scheduled for tomorrow like a miss.
    const st = c.states.get('mul-2-2')!;
    expect(new Date(st.due).getTime()).toBeGreaterThanOrEqual(nextDayStart(clock.now()).getTime());
    expect(new Date(st.due).getTime()).toBeLessThan(nextDayStart(clock.now()).getTime() + DAY);
  });

  it('pausing on the last remaining card caps its correct rating at Good', async () => {
    const clock = new FakeClock(local(2026, 12, 1, 17));
    const { c } = await makeController(clock);
    await c.updateSettings({ newPerDay: 1 });
    const s = c.startSession(clock.ms);
    const card = s.next()!;
    clock.advance(5000);
    s.pause();
    clock.advance(60_000);
    expect(s.next()!.id).toBe(card.id);
    clock.advance(1000); // fast enough for Easy, but interrupted -> Good
    const { event } = await c.answer(card.answer);
    expect(event.rating).toBe(Good);
  });

  it('detects stale sessions across the 4 a.m. day rollover', async () => {
    const clock = new FakeClock(local(2026, 12, 10, 21));
    const { c } = await makeController(clock);
    c.startSession(clock.ms);
    expect(c.isSessionStale()).toBe(false);
    clock.t = local(2026, 12, 11, 1); // after midnight, still same scheduling day
    expect(c.isSessionStale()).toBe(false);
    clock.t = local(2026, 12, 11, 4, 1); // past 4 a.m. rollover
    expect(c.isSessionStale()).toBe(true);
  });

  it('persists session state across relaunch on the same day and discards it on a new day', async () => {
    const clock = new FakeClock(local(2026, 12, 10, 17));
    let saved: SessionSnapshot | null = null;
    const sessionStore: SessionStore = {
      load: () => saved,
      save: (s) => {
        saved = s;
      },
      clear: () => {
        saved = null;
      },
    };
    const { repo } = await makeController(clock);
    const c1 = new Controller(repo, { now: clock.now, uuid: () => crypto.randomUUID(), rng: seeded(1), appVersion: 'test', sessionStore });
    await c1.init();
    c1.startSession(clock.ms);
    const first = c1.nextCard()!;
    clock.advance(2000); // Good (not Easy, so no replacement card added)
    await c1.answer(first.answer);
    const second = c1.nextCard()!; // on screen when force-quit
    expect(saved).not.toBeNull();

    // Relaunch same day: session restores paused, with 1/3 done and second card deferred.
    clock.advance(300_000);
    const c2 = new Controller(repo, { now: clock.now, uuid: () => crypto.randomUUID(), rng: seeded(1), appVersion: 'test', sessionStore });
    await c2.init();
    expect(c2.session).not.toBeNull();
    expect(c2.sessionPaused).toBe(true);
    expect(c2.session!.progress).toEqual({ done: 1, total: 3 });
    expect(c2.nextCard()!.id).not.toBe(second.id);

    // Relaunch next scheduling day: stale session is cleared.
    clock.t = local(2026, 12, 11, 5, 0);
    const c3 = new Controller(repo, { now: clock.now, uuid: () => crypto.randomUUID(), rng: seeded(1), appVersion: 'test', sessionStore });
    await c3.init();
    expect(c3.session).toBeNull();
    expect(saved).toBeNull();
  });

  it('Easy new cards do not consume the daily new budget (up to 4x newPerDay) and unlock the next family mid-session', async () => {
    const clock = new FakeClock(local(2026, 12, 10, 17));
    const { c } = await makeController(clock);
    // All Easy (< 1.75 s): replaces each Easy new card up to 3 * 4 = 12 new cards today.
    const log = await runSession(c, clock, (card) => card.answer, () => 1000);
    expect(log).toHaveLength(12);
    expect(c.settings.unlockedFamilies).toContain('mul-10'); // 10/12 of mul-2 reached S >= 7d mid-session
    expect(c.plan().newCount).toBe(0); // hit the 4x ceiling for today
  });

  it('stops introducing new cards once newPerDay non-Easy cards are seen', async () => {
    const clock = new FakeClock(local(2026, 12, 10, 17));
    const { c } = await makeController(clock);
    // First 2 Easy (free), then 3 Good (consumes budget of 3) -> 5 total new cards, then stops.
    let count = 0;
    const log = await runSession(
      c,
      clock,
      (card) => card.answer,
      () => (count++ < 2 ? 1000 : 2300),
    );
    expect(log).toHaveLength(5);
    expect(c.plan().newCount).toBe(0);
  });

  it('session cap: stops at 40 cards; the rest carries over', async () => {
    const clock = new FakeClock(local(2026, 12, 1, 17));
    const { c } = await makeController(clock);
    await c.updateSettings({ newPerDay: 60 });
    await runSession(c, clock);
    expect(reviews(c)).toHaveLength(40);
  });

  it('session cap: stops at 10 minutes of active time', async () => {
    const clock = new FakeClock(local(2026, 12, 1, 17));
    const { c } = await makeController(clock);
    await c.updateSettings({ newPerDay: 60 });
    const log = await runSession(c, clock, (x) => x.answer, () => 25_000);
    expect(log).toHaveLength(24); // 24 × 25 s = 10 min
  });

  it('overdue reviews come first; new cards are interleaved, not a block', () => {
    const r = ['r1', 'r2', 'r3', 'r4', 'r5', 'r6'].map((id) => mkCard(id));
    const n = ['n1', 'n2', 'n3'].map((id) => mkCard(id));
    expect(interleave(r, n).map((x) => x.id)).toEqual(['r1', 'r2', 'n1', 'r3', 'n2', 'r4', 'r5', 'n3', 'r6']);
  });

  it('a big backlog (missed week) is reviewed before any new cards are added', async () => {
    const clock = new FakeClock(local(2026, 12, 1, 17));
    const { c } = await makeController(clock);
    await c.updateSettings({ newPerDay: 45 });
    await runSession(c, clock);
    await c.updateSettings({ newPerDay: 3 });
    clock.t += 10 * DAY;
    const plan = planSession(c.cards, c.states, c.settings, clock.now());
    expect(plan.dueCount).toBe(40);
    expect(plan.newCount).toBe(0);
  });

  it('replaying the review log reproduces the live card state exactly', async () => {
    const clock = new FakeClock(local(2026, 11, 1, 18));
    const { c } = await makeController(clock, seeded(7));
    const rng = seeded(42);
    await c.updateSettings({ newPerDay: 4 });
    for (let d = 0; d < 60; d++) {
      if (rng() < 0.15) continue; // skipped days
      clock.t = local(2026, 11, 1, 18) + d * DAY + Math.floor(rng() * 4) * 3600_000;
      await runSession(
        c,
        clock,
        (x) => (rng() < 0.8 ? x.answer : x.answer + 1),
        () => 800 + rng() * 12_000,
      );
    }
    expect(reviews(c).length).toBeGreaterThan(300);
    const rebuilt = replay(c.events, c.settings);
    expect(rebuilt.size).toBe(c.states.size);
    for (const [id, s] of c.states) expect(rebuilt.get(id)).toEqual(s);
  });
});
