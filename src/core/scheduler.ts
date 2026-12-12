import { createEmptyCard, fsrs, generatorParameters, type Card as FsrsCard, type FSRS } from 'ts-fsrs';
import { dayStart } from './day';
import { rateAnswer } from './rating';
import type { AnswerEvent, Card, CardState, DeckSettings, Grade, ReviewEvent, Settings } from './types';

export type StateMap = Map<string, CardState>;

export function makeScheduler(s: Pick<Settings, 'requestRetention' | 'maximumInterval'>): FSRS {
  return fsrs(
    generatorParameters({
      request_retention: s.requestRetention,
      maximum_interval: s.maximumInterval,
      // Same-day relearning is handled by the session queue, so FSRS
      // short-term (minute) steps are off: a lapse is due the next day.
      enable_short_term: false,
      // Deterministic, so replaying the log reproduces state exactly.
      enable_fuzz: false,
    }),
  );
}

function toFsrs(s: CardState): FsrsCard {
  return {
    due: new Date(s.due),
    stability: s.stability,
    difficulty: s.difficulty,
    elapsed_days: 0,
    scheduled_days: s.scheduledDays,
    learning_steps: 0,
    reps: s.reps,
    lapses: s.lapses,
    state: s.state,
    last_review: s.lastReview ? new Date(s.lastReview) : undefined,
  };
}

/**
 * Apply one event to the state map (mutates). Ungraded answers change
 * nothing. A graded answer to a card that was already graded in the same
 * scheduling day is also skipped: with several devices syncing, two of them
 * may each mark "their" first answer of the day as graded, and only the
 * earliest one should move the schedule.
 */
export function applyEvent(states: StateMap, ev: ReviewEvent, sched: FSRS, dayStartHour = 4): void {
  if (ev.kind === 'reset') {
    states.delete(ev.cardId);
    return;
  }
  if (!ev.graded) return;
  const prev = states.get(ev.cardId);
  if (prev && !isGraded(prev, new Date(ev.ts), dayStartHour)) return;
  const at = new Date(ev.ts);
  const base: FsrsCard = prev ? toFsrs(prev) : createEmptyCard(at);
  const next = sched.next(base, at, ev.rating).card;
  states.set(ev.cardId, {
    cardId: ev.cardId,
    due: next.due.toISOString(),
    stability: next.stability,
    difficulty: next.difficulty,
    scheduledDays: next.scheduled_days,
    reps: next.reps,
    lapses: next.lapses,
    state: next.state,
    lastReview: next.last_review ? next.last_review.toISOString() : ev.ts,
    consecutiveCorrect: ev.correct ? (prev?.consecutiveCorrect ?? 0) + 1 : 0,
    introducedAt: prev?.introducedAt ?? ev.ts,
    introducedRating: prev ? prev.introducedRating : ev.rating,
  });
}

export function sortEvents<T extends ReviewEvent>(events: T[]): T[] {
  return [...events].sort((a, b) => (a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/** Rebuild all card state from the review log (the source of truth). */
export function replay(
  events: ReviewEvent[],
  settings: Pick<Settings, 'requestRetention' | 'maximumInterval'> & { dayStartHour?: number },
): StateMap {
  const sched = makeScheduler(settings);
  const states: StateMap = new Map();
  for (const ev of sortEvents(events)) applyEvent(states, ev, sched, settings.dayStartHour ?? 4);
  return states;
}

/** First attempt at a card in the current scheduling day → it updates FSRS. */
export function isGraded(state: CardState | undefined, now: Date, dayStartHour: number): boolean {
  if (!state || !state.lastReview) return true;
  return new Date(state.lastReview).getTime() < dayStart(now, dayStartHour).getTime();
}

export interface AnswerInput {
  card: Card;
  state: CardState | undefined;
  given: number;
  latencyMs: number;
  now: Date;
  settings: Settings;
  deckSettings: DeckSettings;
  deviceId: string;
  id: string;
  interrupted?: boolean;
}

/** Build the review event for an answer (pure). */
export function makeAnswerEvent(i: AnswerInput): AnswerEvent {
  const correct = i.given === i.card.answer;
  const rating: Grade = rateAnswer({
    correct,
    latencyMs: i.latencyMs,
    answer: i.card.answer,
    thresholds: i.deckSettings,
    interrupted: i.interrupted,
  });
  return {
    kind: 'review',
    id: i.id,
    cardId: i.card.id,
    ts: i.now.toISOString(),
    deviceId: i.deviceId,
    correct,
    latencyMs: Math.round(i.latencyMs),
    rating,
    graded: isGraded(i.state, i.now, i.settings.dayStartHour),
    given: i.given,
  };
}
