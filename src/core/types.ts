// Core data model. Framework-free: nothing in src/core touches the DOM,
// IndexedDB or the real clock.

/** One card as it appears in a deck file. */
export interface DeckCard {
  /** Stable, human-readable id, e.g. "mul-7-8". Progress is keyed on this. */
  id: string;
  /** Plain-text prompt, e.g. "7 × 8". */
  prompt: string;
  /** Non-negative integer answer (v1). */
  answer: number;
  /** Fact family, e.g. "mul-7". Families unlock one at a time within a deck. */
  family: string;
  /** Introduction order within the deck. Family order = lowest card order in it. */
  order: number;
  /** Optional: id of the related card that should not be shown back to back
   *  (commutative partner, e.g. mul-8-7 for mul-7-8). */
  partner?: string;
}

/** Deck file format (JSON). */
export interface DeckFile {
  deckId: string;
  name: string;
  version: number;
  cards: DeckCard[];
  /** Optional display names for families (parent view only). */
  familyNames?: Record<string, string>;
  /** Set when a deck is imported on a device; breaks ties between equal versions in sync. */
  updatedAt?: string;
}

/** A card with its deck attached, as used at runtime. */
export interface Card extends DeckCard {
  deckId: string;
}

/** FSRS state of a card, derived by replaying the review log. */
export interface CardState {
  cardId: string;
  due: string; // ISO
  stability: number;
  difficulty: number;
  scheduledDays: number;
  reps: number;
  lapses: number;
  /** ts-fsrs State enum: 0 New, 1 Learning, 2 Review, 3 Relearning */
  state: number;
  lastReview: string | null; // ISO
  /** Consecutive correct *graded* answers (resets to 0 on a wrong one). */
  consecutiveCorrect: number;
  /** When the card was first reviewed (since its last reset). */
  introducedAt: string;
  /** Rating of the card's first graded review (Easy new cards don't consume the daily new budget). */
  introducedRating?: Grade;
}

/** ts-fsrs Rating values we use. */
export const Again = 1;
export const Hard = 2;
export const Good = 3;
export const Easy = 4;
export type Grade = 1 | 2 | 3 | 4;

export interface ReviewEventBase {
  /** UUID, unique per event. Sync = set union by id. */
  id: string;
  cardId: string;
  /** ISO time */
  ts: string;
  deviceId: string;
}

/** An answer to a card. */
export interface AnswerEvent extends ReviewEventBase {
  kind: 'review';
  correct: boolean;
  latencyMs: number;
  rating: Grade;
  /**
   * true for the first attempt at a card in a scheduling day: this one
   * updates FSRS. Later same-day attempts (in-session relearning after a
   * miss) are logged for statistics but do not touch the schedule.
   */
  graded: boolean;
  /** The answer typed (for the parent's curiosity; not used for scheduling). */
  given?: number;
}

/** Parent pressed "reset progress": the card goes back to new. */
export interface ResetEvent extends ReviewEventBase {
  kind: 'reset';
}

export type ReviewEvent = AnswerEvent | ResetEvent;

export interface DeckSettings {
  enabled: boolean;
  /** Correct answers faster than this are Easy. */
  fastMs: number;
  /** Correct answers up to this are Good; slower (up to lapseMs) are Hard. */
  slowMs: number;
  /** Correct answers slower than this (up to 30 s) rate Again (calculated, not recalled). */
  lapseMs?: number;
  /** Extra allowance per answer digit beyond the first (typing "56" takes longer than "8"). */
  perExtraDigitMs: number;
}

export interface Settings {
  schema: 1;
  newPerDay: number;
  maxReviewsPerSession: number;
  maxMinutesPerSession: number;
  requestRetention: number;
  maximumInterval: number;
  /** Local hour at which the scheduling day rolls over (Anki uses 4). */
  dayStartHour: number;
  /** Fraction of a family's cards that must reach unlockStabilityDays. */
  unlockFraction: number;
  unlockStabilityDays: number;
  /** After this many misses of one card in a session, stop re-queuing it (it returns tomorrow). */
  maxMissesPerCardPerSession: number;
  /** New cards are drawn from decks in this order. */
  deckOrder: string[];
  decks: Record<string, DeckSettings>;
  unlockedFamilies: string[];
  suspendedCards: string[];
  suspendedFamilies: string[];
  lastBackupAt: string | null;
}

export const DEFAULT_DECK_SETTINGS: DeckSettings = {
  enabled: true,
  fastMs: 1750,
  slowMs: 2500,
  lapseMs: 4000,
  perExtraDigitMs: 500,
};

export function defaultSettings(): Settings {
  return {
    schema: 1,
    newPerDay: 3,
    maxReviewsPerSession: 40,
    maxMinutesPerSession: 10,
    requestRetention: 0.95,
    maximumInterval: 365,
    dayStartHour: 4,
    unlockFraction: 0.8,
    unlockStabilityDays: 7,
    maxMissesPerCardPerSession: 3,
    deckOrder: [],
    decks: {},
    unlockedFamilies: [],
    suspendedCards: [],
    suspendedFamilies: [],
    lastBackupAt: null,
  };
}
