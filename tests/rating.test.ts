import { describe, expect, it } from 'vitest';
import { rateAnswer } from '../src/core/rating';
import { Again, DEFAULT_DECK_SETTINGS, Easy, Good, Hard } from '../src/core/types';

const th = { ...DEFAULT_DECK_SETTINGS, perExtraDigitMs: 0 };
const r = (correct: boolean, latencyMs: number, answer = 8, thresholds = th, interrupted = false) =>
  rateAnswer({ correct, latencyMs, answer, thresholds, interrupted });

describe('rateAnswer', () => {
  it('wrong is always Again', () => {
    expect(r(false, 500)).toBe(Again);
    expect(r(false, 20000)).toBe(Again);
    expect(r(false, 500, 8, th, true)).toBe(Again);
  });

  it('latency decides immediately: <1.75 s Easy, 1.75–2.5 s Good, 2.5–4 s Hard, >4 s Again', () => {
    expect(r(true, 1749)).toBe(Easy);
    expect(r(true, 1750)).toBe(Good);
    expect(r(true, 2500)).toBe(Good);
    expect(r(true, 2501)).toBe(Hard);
    expect(r(true, 4000)).toBe(Hard);
    expect(r(true, 4001)).toBe(Again);
    expect(r(true, 29000)).toBe(Again);
  });

  it('a response over 30 s is an interruption and rated Good', () => {
    expect(r(true, 30001)).toBe(Good);
    expect(r(true, 600000)).toBe(Good);
  });

  it('an explicitly interrupted correct answer is rated Good regardless of speed', () => {
    expect(r(true, 500, 8, th, true)).toBe(Good);
    expect(r(true, 15000, 8, th, true)).toBe(Good);
  });

  it('thresholds are per-deck settings', () => {
    const slowDeck = { enabled: true, fastMs: 5000, slowMs: 12000, lapseMs: 18000, perExtraDigitMs: 0 };
    expect(r(true, 4000, 8, slowDeck)).toBe(Easy);
    expect(r(true, 10000, 8, slowDeck)).toBe(Good);
    expect(r(true, 15000, 8, slowDeck)).toBe(Hard);
    expect(r(true, 20000, 8, slowDeck)).toBe(Again);
  });

  it('gives extra time per answer digit beyond the first', () => {
    const t = { ...DEFAULT_DECK_SETTINGS, perExtraDigitMs: 500 };
    expect(r(true, 2000, 8, t)).toBe(Good); // 1 digit: no allowance
    expect(r(true, 2000, 56, t)).toBe(Easy); // 2 digits: +0.5 s (< 2.25 s)
    expect(r(true, 4400, 56, t)).toBe(Hard); // 2 digits: <= 4.5 s
    expect(r(true, 4900, 144, t)).toBe(Hard); // 3 digits: +1.0 s (<= 5.0 s)
    expect(r(true, 5100, 144, t)).toBe(Again); // 3 digits: > 5.0 s
  });
});
