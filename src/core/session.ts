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
  interrupted: boolean;
}

export interface SessionSnapshot {
  v: 1;
  startedAt: number;
  queueIds: string[];
  currentId: string | null;
  lastId: string | null;
  misses: Record<string, number>;
  interruptedIds: string[];
  attempts: number;
  correctCount: number;
  activeMs: number;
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
  private interruptedCards = new Set<string>();
  readonly startedAt: number;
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
    this.startedAt = this.clock();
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

  /**
   * Pause while a card is showing: put the current card back behind other
   * remaining cards so latency stays clean on resume. If it is the only card
   * left, mark it interrupted so a correct answer is capped at Good.
   */
  pause(): void {
    const card = this.currentCard;
    if (!card) return;
    this.currentCard = null;
    if (this.queue.length > 0) {
      const span = this.cfg.requeueMax - this.cfg.requeueMin + 1;
      const k = Math.max(1, this.cfg.requeueMin + Math.floor(this.rng() * span));
      this.queue.splice(Math.min(k, this.queue.length), 0, card);
    } else {
      this.queue.push(card);
      this.interruptedCards.add(card.id);
    }
  }

  /** Append a card to the end of the session queue (e.g. replacement for an Easy new card). */
  enqueue(card: Card): void {
    this.queue.push(card);
  }

  /** Re-queue a card after a miss or slow lapse, up to the per-card cap. */
  requeue(card: Card): boolean {
    const m = (this.misses.get(card.id) ?? 0) + 1;
    this.misses.set(card.id, m);
    if (m >= this.cfg.maxMissesPerCard) return false;
    const span = this.cfg.requeueMax - this.cfg.requeueMin + 1;
    const k = this.cfg.requeueMin + Math.floor(this.rng() * span);
    this.queue.splice(Math.min(k, this.queue.length), 0, card);
    return true;
  }

  /** Submit an answer for the current card. */
  answer(given: number): Attempt {
    const card = this.currentCard;
    if (!card) throw new Error('No card is showing');
    const latencyMs = Math.max(0, this.clock() - this.shownAt);
    const correct = given === card.answer;
    const interrupted = this.interruptedCards.delete(card.id);
    this.attempts++;
    this.activeMs += Math.min(latencyMs, INTERRUPTION_MS);
    let requeued = false;
    if (correct) this.correctCount++;
    else requeued = this.requeue(card);
    this.last = card;
    this.currentCard = null;
    const a: Attempt = { card, given, correct, latencyMs, requeued, interrupted };
    this.attemptsLog.push(a);
    return a;
  }

  /** Cards still queued (for tests and diagnostics). */
  remaining(): Card[] {
    return [...this.queue];
  }

  /** Serialize session state so it can survive a reload or app quit. */
  snapshot(): SessionSnapshot {
    return {
      v: 1,
      startedAt: this.startedAt,
      queueIds: this.queue.map((c) => c.id),
      currentId: this.currentCard?.id ?? null,
      lastId: this.last?.id ?? null,
      misses: Object.fromEntries(this.misses),
      interruptedIds: [...this.interruptedCards],
      attempts: this.attempts,
      correctCount: this.correctCount,
      activeMs: this.activeMs,
    };
  }

  /**
   * Restore a session from a snapshot. Any card that was on screen when the
   * app closed is paused (deferred behind other cards, or flagged interrupted
   * if it is the only card left). Returns null if no unfinished work remains.
   */
  static fromSnapshot(
    snap: SessionSnapshot,
    cards: Card[],
    cfg: SessionConfig,
    clock: () => number,
    rng: () => number = Math.random,
  ): StudySession | null {
    const byId = new Map(cards.map((c) => [c.id, c]));
    const queue = snap.queueIds.map((id) => byId.get(id)).filter((c): c is Card => !!c);
    const s = new StudySession(queue, cfg, clock, rng);
    (s as { startedAt: number }).startedAt = snap.startedAt;
    s.currentCard = snap.currentId ? (byId.get(snap.currentId) ?? null) : null;
    s.last = snap.lastId ? (byId.get(snap.lastId) ?? null) : null;
    for (const [id, n] of Object.entries(snap.misses ?? {})) {
      if (byId.has(id) && typeof n === 'number' && n > 0) s.misses.set(id, n);
    }
    for (const id of snap.interruptedIds ?? []) {
      if (byId.has(id)) s.interruptedCards.add(id);
    }
    s.attempts = Math.max(0, snap.attempts || 0);
    s.correctCount = Math.max(0, snap.correctCount || 0);
    s.activeMs = Math.max(0, snap.activeMs || 0);
    if (s.currentCard) s.pause();
    if (s.finished) return null;
    return s;
  }
}
