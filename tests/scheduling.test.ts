import { describe, expect, it } from 'vitest';
import { nextDayStart } from '../src/core/day';
import { interleave, planSession } from '../src/core/plan';
import { replay } from '../src/core/scheduler';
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

  it('latency only counts after 3 consecutive correct graded answers', async () => {
    const clock = new FakeClock(local(2026, 12, 1, 17));
    const { c } = await makeController(clock);
    await c.updateSettings({ newPerDay: 1 });
    // Always correct and very fast; walk day by day for a month.
    for (let d = 0; d < 90; d++) {
      clock.t = local(2026, 12, 1, 17) + d * DAY;
      await runSession(c, clock, (x) => x.answer, () => 1000);
    }
    const first = reviews(c)
      .filter((e) => e.cardId === 'mul-2-1' && e.graded)
      .map((e) => e.rating);
    expect(first.slice(0, 3)).toEqual([Good, Good, Good]);
    expect(first[3]).toBe(Easy);
  });

  it('slow but correct answers are Hard only after the gate', async () => {
    const clock = new FakeClock(local(2026, 12, 1, 17));
    const { c } = await makeController(clock);
    await c.updateSettings({ newPerDay: 1 });
    for (let d = 0; d < 120; d++) {
      clock.t = local(2026, 12, 1, 17) + d * DAY;
      await runSession(c, clock, (x) => x.answer, () => 12_000);
    }
    const r = reviews(c)
      .filter((e) => e.cardId === 'mul-2-1' && e.graded)
      .map((e) => e.rating);
    expect(r.slice(0, 3)).toEqual([Good, Good, Good]);
    expect(r.length).toBeGreaterThanOrEqual(4);
    expect(r.slice(3).every((x) => x === Hard)).toBe(true);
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
