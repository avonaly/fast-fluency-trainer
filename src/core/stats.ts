import { dayKey, dayStart, daysAgoStart, nextDayStart } from './day';
import { sortEvents, type StateMap } from './scheduler';
import { isSuspended } from './unlock';
import type { AnswerEvent, Card, Grade, ReviewEvent, Settings } from './types';

export type LearnState = 'locked' | 'new' | 'learning' | 'learned' | 'mastered' | 'suspended';

/** Stability (days) at which a fact counts as mastered in the parent grid. */
export const MASTERED_DAYS = 30;

export function learnState(card: Card, states: StateMap, settings: Settings): LearnState {
  if (isSuspended(card, settings)) return 'suspended';
  const st = states.get(card.id);
  if (!st) return settings.unlockedFamilies.includes(card.family) ? 'new' : 'locked';
  if (st.stability >= MASTERED_DAYS) return 'mastered';
  if (st.stability >= settings.unlockStabilityDays) return 'learned';
  return 'learning';
}

export interface CardStats {
  attempts: number;
  /** First-try-of-the-day accuracy (graded answers only), 0..1, or null. */
  accuracy: number | null;
  /** Median latency of correct graded answers, ms, or null. */
  medianMs: number | null;
}

function median(xs: number[]): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** Per-card statistics since the card's last reset. */
export function cardStats(events: ReviewEvent[]): Map<string, CardStats> {
  const byCard = new Map<string, AnswerEvent[]>();
  for (const e of [...events].sort((a, b) => a.ts.localeCompare(b.ts))) {
    if (e.kind === 'reset') byCard.delete(e.cardId);
    else {
      if (!byCard.has(e.cardId)) byCard.set(e.cardId, []);
      byCard.get(e.cardId)!.push(e);
    }
  }
  const out = new Map<string, CardStats>();
  for (const [id, evs] of byCard) {
    const graded = evs.filter((e) => e.graded);
    out.set(id, {
      attempts: evs.length,
      accuracy: graded.length ? graded.filter((e) => e.correct).length / graded.length : null,
      medianMs: median(graded.filter((e) => e.correct).map((e) => e.latencyMs)),
    });
  }
  return out;
}

export interface Counts {
  new: number;
  learning: number;
  review: number;
  dueToday: number;
  reviewsToday: number;
  reviewsThisWeek: number;
}

export function counts(cards: Card[], states: StateMap, events: ReviewEvent[], settings: Settings, now: Date): Counts {
  const end = nextDayStart(now, settings.dayStartHour).getTime();
  const c: Counts = { new: 0, learning: 0, review: 0, dueToday: 0, reviewsToday: 0, reviewsThisWeek: 0 };
  for (const card of cards) {
    if (isSuspended(card, settings)) continue;
    const st = states.get(card.id);
    if (!st) c.new++;
    else {
      if (st.stability >= settings.unlockStabilityDays) c.review++;
      else c.learning++;
      if (new Date(st.due).getTime() < end) c.dueToday++;
    }
  }
  const today = dayStart(now, settings.dayStartHour).getTime();
  const week = daysAgoStart(now, 6, settings.dayStartHour).getTime();
  for (const e of events) {
    if (e.kind !== 'review') continue;
    const t = new Date(e.ts).getTime();
    if (t >= today) c.reviewsToday++;
    if (t >= week) c.reviewsThisWeek++;
  }
  return c;
}

export interface RecentCard {
  card: Card;
  /** Scheduling day ("YYYY-MM-DD", using settings.dayStartHour) of the card's most recent completion. */
  day: string;
  /** ISO timestamp of the card's most recent answer event (used for ordering). */
  lastTs: string;
  /** First-try (graded) FSRS rating on that scheduling day. */
  rating: Grade;
  /** Response time (ms) of that first-try answer. */
  latencyMs: number;
  /** Whether that first-try answer was correct. */
  correct: boolean;
  /** Total attempts on this card during that scheduling day (1 = no retries). */
  attempts: number;
}

/**
 * Most recently completed unique cards, newest attempt first.
 * Each card summarizes its most recent scheduling day: first-try graded rating
 * and latency, plus total attempts on that day. Pre-reset events are ignored.
 */
export function recentCards(
  cards: Card[],
  events: ReviewEvent[],
  settings: Pick<Settings, 'dayStartHour'>,
  limit?: number,
): RecentCard[] {
  const byId = new Map(cards.map((c) => [c.id, c]));
  const acc = new Map<
    string,
    { day: string; lastTs: string; lastId: string; first: AnswerEvent; hasGraded: boolean; attempts: number }
  >();
  for (const e of sortEvents(events)) {
    if (e.kind === 'reset') {
      acc.delete(e.cardId);
      continue;
    }
    if (!byId.has(e.cardId)) continue;
    const day = dayKey(new Date(e.ts), settings.dayStartHour);
    const cur = acc.get(e.cardId);
    if (!cur || cur.day !== day) {
      acc.set(e.cardId, { day, lastTs: e.ts, lastId: e.id, first: e, hasGraded: e.graded, attempts: 1 });
    } else {
      cur.lastTs = e.ts;
      cur.lastId = e.id;
      cur.attempts++;
      if (!cur.hasGraded && e.graded) {
        cur.first = e;
        cur.hasGraded = true;
      }
    }
  }
  const list = [...acc.values()].sort((a, b) =>
    b.lastTs < a.lastTs ? -1 : b.lastTs > a.lastTs ? 1 : b.lastId < a.lastId ? -1 : b.lastId > a.lastId ? 1 : 0,
  );
  const sliced = limit !== undefined ? list.slice(0, limit) : list;
  return sliced.map((a) => ({
    card: byId.get(a.first.cardId)!,
    day: a.day,
    lastTs: a.lastTs,
    rating: a.first.rating,
    latencyMs: a.first.latencyMs,
    correct: a.first.correct,
    attempts: a.attempts,
  }));
}
