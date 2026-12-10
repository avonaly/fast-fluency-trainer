import { describe, expect, it } from 'vitest';
import { StudySession, type SessionConfig } from '../src/core/session';
import { FakeClock, mkCard, seeded } from './helpers';

const cfg: SessionConfig = { maxAttempts: 40, maxActiveMs: 600_000, maxMissesPerCard: 3, requeueMin: 3, requeueMax: 5 };
const cards = (n: number) => Array.from({ length: n }, (_, i) => mkCard(`c${i}`, { answer: i }));

describe('StudySession', () => {
  it('measures latency from display to submit with the injected clock', () => {
    const clock = new FakeClock(0);
    const s = new StudySession(cards(2), cfg, clock.ms);
    s.next();
    clock.advance(4200);
    expect(s.answer(0).latencyMs).toBe(4200);
  });

  it('re-queues a missed card after 3 to 5 other cards', () => {
    for (let seed = 1; seed < 30; seed++) {
      const clock = new FakeClock(0);
      const s = new StudySession(cards(10), cfg, clock.ms, seeded(seed));
      s.next();
      s.answer(999); // miss c0
      const pos = s.remaining().findIndex((c) => c.id === 'c0');
      expect(pos).toBeGreaterThanOrEqual(3);
      expect(pos).toBeLessThanOrEqual(5);
    }
  });

  it('a missed card comes back in the same session until correct, up to the miss limit', () => {
    const clock = new FakeClock(0);
    const s = new StudySession(cards(6), cfg, clock.ms, seeded(3));
    const seen: string[] = [];
    let c;
    while ((c = s.next())) {
      seen.push(c.id);
      s.answer(c.id === 'c0' ? -1 : c.answer); // always wrong on c0
    }
    expect(seen.filter((x) => x === 'c0')).toHaveLength(3); // shown, re-queued twice, then left for tomorrow
    expect(s.finished).toBe(true);
  });

  it('stops at the attempt cap', () => {
    const clock = new FakeClock(0);
    const s = new StudySession(cards(100), { ...cfg, maxAttempts: 40 }, clock.ms);
    let n = 0;
    while (s.next()) {
      s.answer(-1);
      n++;
    }
    expect(n).toBe(40);
  });

  it('stops at the active-time cap, counting at most 30 s per card', () => {
    const clock = new FakeClock(0);
    const s = new StudySession(cards(100), { ...cfg, maxActiveMs: 10 * 60_000 }, clock.ms);
    let n = 0;
    let c;
    while ((c = s.next())) {
      clock.advance(5 * 60_000); // 5 minutes away from the phone: counts as 30 s
      s.answer(c.answer);
      n++;
    }
    expect(n).toBe(20);
  });

  it('does not show a card right after its commutative partner when it can avoid it', () => {
    const a = mkCard('mul-3-7', { partner: 'mul-7-3' });
    const b = mkCard('mul-7-3', { partner: 'mul-3-7' });
    const x = mkCard('x');
    const clock = new FakeClock(0);
    const s = new StudySession([a, b, x], cfg, clock.ms);
    const order: string[] = [];
    let c;
    while ((c = s.next())) {
      order.push(c.id);
      s.answer(c.answer);
    }
    expect(order).toEqual(['mul-3-7', 'x', 'mul-7-3']);
  });

  it('reports progress as done / target', () => {
    const clock = new FakeClock(0);
    const s = new StudySession(cards(5), cfg, clock.ms, seeded(1));
    s.next();
    expect(s.progress).toEqual({ done: 0, total: 5 });
    s.answer(-1); // re-queued: target grows
    expect(s.progress).toEqual({ done: 1, total: 6 });
  });
});
