import { Again, Easy, Good, Hard, type DeckSettings, type Grade } from './types';

/** A correct answer slower than this is treated as an interruption. */
export const INTERRUPTION_MS = 30_000;
/** Correct answers needed in a row before speed affects the rating. */
export const LATENCY_GATE = 3;

export interface RateInput {
  correct: boolean;
  latencyMs: number;
  /** consecutiveCorrect of the card *before* this answer. */
  consecutiveCorrect: number;
  answer: number;
  thresholds: Pick<DeckSettings, 'fastMs' | 'slowMs' | 'perExtraDigitMs'>;
}

/**
 * Map correctness and latency to an FSRS rating.
 * - wrong → Again
 * - correct, fewer than 3 correct in a row before it → Good (slowness never
 *   penalised while a fact is still being learned)
 * - correct, latency > 30 s → Good (interruption)
 * - otherwise by speed: < fast → Easy, ≤ slow → Good, > slow → Hard,
 *   with a small allowance per extra answer digit.
 */
export function rateAnswer(i: RateInput): Grade {
  if (!i.correct) return Again;
  if (i.consecutiveCorrect < LATENCY_GATE) return Good;
  if (i.latencyMs > INTERRUPTION_MS) return Good;
  const extra = Math.max(0, String(Math.abs(i.answer)).length - 1) * i.thresholds.perExtraDigitMs;
  if (i.latencyMs < i.thresholds.fastMs + extra) return Easy;
  if (i.latencyMs <= i.thresholds.slowMs + extra) return Good;
  return Hard;
}
