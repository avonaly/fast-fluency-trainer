import { Again, Easy, Good, Hard, type DeckSettings, type Grade } from './types';

/** A correct answer slower than this is treated as an interruption. */
export const INTERRUPTION_MS = 30_000;

export interface RateInput {
  correct: boolean;
  latencyMs: number;
  answer: number;
  thresholds: Pick<DeckSettings, 'fastMs' | 'slowMs' | 'lapseMs' | 'perExtraDigitMs'>;
  /** True when the card was interrupted (e.g. paused as the last card in a session). */
  interrupted?: boolean;
}

/**
 * Map correctness and latency to an FSRS rating.
 * - wrong → Again
 * - correct, interrupted or latency > 30 s → Good
 * - otherwise by speed (with a small allowance per extra answer digit):
 *   < fast → Easy, ≤ slow → Good, ≤ lapse → Hard, > lapse → Again.
 */
export function rateAnswer(i: RateInput): Grade {
  if (!i.correct) return Again;
  if (i.interrupted || i.latencyMs > INTERRUPTION_MS) return Good;
  const extra = Math.max(0, String(Math.abs(i.answer)).length - 1) * i.thresholds.perExtraDigitMs;
  if (i.latencyMs < i.thresholds.fastMs + extra) return Easy;
  if (i.latencyMs <= i.thresholds.slowMs + extra) return Good;
  if (i.thresholds.lapseMs !== undefined && i.latencyMs > i.thresholds.lapseMs + extra) return Again;
  return Hard;
}
