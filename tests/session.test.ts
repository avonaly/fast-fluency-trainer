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

  it('pause defers the current card behind other remaining cards with a fresh clock', () => {
    const clock = new FakeClock(0);
    const s = new StudySession(cards(5), cfg, clock.ms, seeded(2));
    const first = s.next()!;
    clock.advance(12_000);
    s.pause();
    expect(s.current).toBeNull();
    expect(s.progress).toEqual({ done: 0, total: 5 });
    clock.advance(120_000); // away for 2 minutes
    const resumed = s.next()!;
    expect(resumed.id).not.toBe(first.id);
    clock.advance(1500);
    const a = s.answer(resumed.answer);
    expect(a.latencyMs).toBe(1500);
    expect(a.interrupted).toBe(false);
    // The deferred card still appears later and is not flagged interrupted.
    const seen = [resumed.id];
    let c;
    while ((c = s.next())) {
      clock.advance(1500);
      const att = s.answer(c.answer);
      expect(att.interrupted).toBe(false);
      seen.push(c.id);
    }
    expect(seen).toContain(first.id);
    expect(seen).toHaveLength(5);
  });

  it('pause on the only remaining card re-shows it as interrupted', () => {
    const clock = new FakeClock(0);
    const s = new StudySession(cards(1), cfg, clock.ms);
    const only = s.next()!;
    clock.advance(10_000);
    s.pause();
    s.pause(); // idempotent while paused
    clock.advance(60_000);
    expect(s.next()!.id).toBe(only.id);
    clock.advance(1200);
    const a = s.answer(only.answer);
    expect(a.latencyMs).toBe(1200);
    expect(a.interrupted).toBe(true);
    expect(s.finished).toBe(true);
  });

  it('snapshot and fromSnapshot preserve queue, progress, misses, and defer the showing card', () => {
    const clock = new FakeClock(1000);
    const list = cards(5);
    const s = new StudySession(list, cfg, clock.ms, seeded(4));
    const c0 = s.next()!;
    clock.advance(1500);
    s.answer(c0.answer); // 1 done
    const c1 = s.next()!; // showing when app is force-quit
    clock.advance(4000);
    const snap = s.snapshot();

    // Restore after a quit: c1 should be deferred behind remaining cards.
    clock.advance(60_000);
    const restored = StudySession.fromSnapshot(snap, list, cfg, clock.ms, seeded(4))!;
    expect(restored).not.toBeNull();
    expect(restored.startedAt).toBe(1000);
    expect(restored.current).toBeNull();
    expect(restored.progress).toEqual({ done: 1, total: 5 });
    const next = restored.next()!;
    expect(next.id).not.toBe(c1.id);
  });

  it('fromSnapshot returns null when no unfinished work remains', () => {
    const clock = new FakeClock(0);
    const list = cards(1);
    const s = new StudySession(list, cfg, clock.ms);
    const c = s.next()!;
    s.answer(c.answer);
    expect(StudySession.fromSnapshot(s.snapshot(), list, cfg, clock.ms)).toBeNull();
  });
});
