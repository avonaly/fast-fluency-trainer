import { describe, expect, it } from 'vitest';
import { rateAnswer } from '../src/core/rating';
import { Again, DEFAULT_DECK_SETTINGS, Easy, Good, Hard } from '../src/core/types';

const th = { ...DEFAULT_DECK_SETTINGS, perExtraDigitMs: 0 };
const r = (correct: boolean, latencyMs: number, consecutiveCorrect: number, answer = 8, thresholds = th) =>
  rateAnswer({ correct, latencyMs, consecutiveCorrect, answer, thresholds });

describe('rateAnswer', () => {
  it('wrong is always Again', () => {
    expect(r(false, 500, 10)).toBe(Again);
    expect(r(false, 20000, 0)).toBe(Again);
  });

  it('before 3 consecutive correct, every correct answer is Good regardless of speed', () => {
    for (const cc of [0, 1, 2]) {
      expect(r(true, 500, cc)).toBe(Good);
      expect(r(true, 15000, cc)).toBe(Good);
    }
  });

  it('after the gate, latency decides: <3 s Easy, 3–8 s Good, >8 s Hard', () => {
    expect(r(true, 2999, 3)).toBe(Easy);
    expect(r(true, 3000, 3)).toBe(Good);
    expect(r(true, 8000, 3)).toBe(Good);
    expect(r(true, 8001, 3)).toBe(Hard);
    expect(r(true, 29000, 7)).toBe(Hard);
  });

  it('a response over 30 s is an interruption and rated Good', () => {
    expect(r(true, 30001, 5)).toBe(Good);
    expect(r(true, 600000, 5)).toBe(Good);
  });

  it('thresholds are per-deck settings', () => {
    const slowDeck = { enabled: true, fastMs: 5000, slowMs: 12000, perExtraDigitMs: 0 };
    expect(r(true, 4000, 3, 8, slowDeck)).toBe(Easy);
    expect(r(true, 10000, 3, 8, slowDeck)).toBe(Good);
  });

  it('gives extra time per answer digit beyond the first', () => {
    const t = { ...DEFAULT_DECK_SETTINGS, perExtraDigitMs: 500 };
    expect(r(true, 3200, 3, 8, t)).toBe(Good); // 1 digit: no allowance
    expect(r(true, 3200, 3, 56, t)).toBe(Easy); // 2 digits: +0.5 s
    expect(r(true, 8900, 3, 144, t)).toBe(Good); // 3 digits: +1 s
  });
});
