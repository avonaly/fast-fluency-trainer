import { expect, it } from 'vitest';
import { replay } from '../src/core/scheduler';
import { defaultSettings, type ReviewEvent } from '../src/core/types';

it('replaying a heavy year of answers (20,000 events) is fast enough to do at every launch', () => {
  const events: ReviewEvent[] = [];
  const t0 = Date.UTC(2026, 0, 1);
  for (let i = 0; i < 20_000; i++) {
    const day = Math.floor(i / 55);
    events.push({
      kind: 'review', id: `e${i}`, cardId: `c${i % 332}`, ts: new Date(t0 + day * 86_400_000 + i * 1000).toISOString(),
      deviceId: 'd', correct: i % 7 !== 0, latencyMs: 2500, rating: i % 7 ? 3 : 1, graded: true,
    });
  }
  const start = performance.now();
  const s = replay(events, defaultSettings());
  const ms = performance.now() - start;
  console.log(`replay of 20k events: ${ms.toFixed(0)} ms`);
  expect(s.size).toBe(332);
  expect(ms).toBeLessThan(1500);
});
