import { arePartners } from './plan';
import { INTERRUPTION_MS } from './rating';
import type { Card } from './types';

export interface SessionConfig {
  maxAttempts: number;
  maxActiveMs: number;
  maxMissesPerCard: number;
  /** A missed card returns after this many other cards (inclusive range). */
  requeueMin: number;
  requeueMax: number;
}

export interface Attempt {
  card: Card;
  given: number;
  correct: boolean;
  latencyMs: number;
  requeued: boolean;
}

/**
 * The in-session queue: one card at a time, misses re-queued a few cards
 * later, stops at the attempt cap or the active-time cap. Knows nothing about
 * FSRS or storage; clock and random source are injected so it is testable.
 */
export class StudySession {
  private queue: Card[];
  private currentCard: Card | null = null;
  private shownAt = 0;
  private last: Card | null = null;
  private misses = new Map<string, number>();
  attempts = 0;
  correctCount = 0;
  activeMs = 0;
  readonly attemptsLog: Attempt[] = [];

  constructor(
    queue: Card[],
    private cfg: SessionConfig,
    private clock: () => number,
    private rng: () => number = Math.random,
  ) {
    this.queue = [...queue];
  }

  get finished(): boolean {
    return (
      this.currentCard === null &&
      (this.queue.length === 0 || this.attempts >= this.cfg.maxAttempts || this.activeMs >= this.cfg.maxActiveMs)
    );
  }

  get current(): Card | null {
    return this.currentCard;
  }

  /** Cards done and the session target (for the progress bar). */
  get progress(): { done: number; total: number } {
    const total = Math.min(this.cfg.maxAttempts, this.attempts + this.queue.length + (this.currentCard ? 1 : 0));
    return { done: this.attempts, total: Math.max(total, this.attempts) };
  }

  /** Show the next card (or null when the session is over). Starts its timer. */
  next(): Card | null {
    if (this.currentCard) return this.currentCard;
    if (this.finished) return null;
    let idx = 0;
    if (this.last && arePartners(this.last, this.queue[0])) {
      const j = this.queue.findIndex((c) => !arePartners(this.last!, c));
      if (j > 0) idx = j;
    }
    this.currentCard = this.queue.splice(idx, 1)[0];
    this.shownAt = this.clock();
    return this.currentCard;
  }

  /** Submit an answer for the current card. */
  answer(given: number): Attempt {
    const card = this.currentCard;
    if (!card) throw new Error('No card is showing');
    const latencyMs = Math.max(0, this.clock() - this.shownAt);
    const correct = given === card.answer;
    this.attempts++;
    this.activeMs += Math.min(latencyMs, INTERRUPTION_MS);
    let requeued = false;
    if (correct) this.correctCount++;
    else {
      const m = (this.misses.get(card.id) ?? 0) + 1;
      this.misses.set(card.id, m);
      if (m < this.cfg.maxMissesPerCard) {
        const span = this.cfg.requeueMax - this.cfg.requeueMin + 1;
        const k = this.cfg.requeueMin + Math.floor(this.rng() * span);
        this.queue.splice(Math.min(k, this.queue.length), 0, card);
        requeued = true;
      }
    }
    this.last = card;
    this.currentCard = null;
    const a: Attempt = { card, given, correct, latencyMs, requeued };
    this.attemptsLog.push(a);
    return a;
  }

  /** Cards still queued (for tests and diagnostics). */
  remaining(): Card[] {
    return [...this.queue];
  }
}
