import { dayStart, nextDayStart } from './day';
import { familyOrder } from './deck';
import type { StateMap } from './scheduler';
import { isSuspended } from './unlock';
import { Easy, type Card, type Settings } from './types';

/** Hard ceiling on new cards per day as a multiple of `newPerDay` when Easy cards are replaced. */
export const MAX_NEW_MULTIPLIER = 4;

function deckEnabled(card: Card, s: Settings): boolean {
  return s.decks[card.deckId]?.enabled ?? true;
}

/** Cards due by the end of the current scheduling day, most overdue first. */
export function dueCards(cards: Card[], states: StateMap, settings: Settings, now: Date): Card[] {
  const end = nextDayStart(now, settings.dayStartHour).getTime();
  return cards
    .filter((c) => {
      const st = states.get(c.id);
      return st && new Date(st.due).getTime() < end && !isSuspended(c, settings) && deckEnabled(c, settings);
    })
    .sort((a, b) => states.get(a.id)!.due.localeCompare(states.get(b.id)!.due) || a.order - b.order);
}

export function newIntroducedToday(states: StateMap, settings: Settings, now: Date): number {
  const start = dayStart(now, settings.dayStartHour).getTime();
  let n = 0;
  for (const s of states.values()) if (new Date(s.introducedAt).getTime() >= start) n++;
  return n;
}

/**
 * How many more new cards can still be introduced today. Easy first-sight
 * cards don't consume the `newPerDay` budget, up to `newPerDay * MAX_NEW_MULTIPLIER`.
 */
export function newRoomToday(states: StateMap, settings: Settings, now: Date): number {
  const start = dayStart(now, settings.dayStartHour).getTime();
  let total = 0;
  let paid = 0;
  for (const s of states.values()) {
    if (new Date(s.introducedAt).getTime() >= start) {
      total++;
      if (s.introducedRating !== Easy) paid++;
    }
  }
  const byBudget = Math.max(0, settings.newPerDay - paid);
  const byCeiling = Math.max(0, settings.newPerDay * MAX_NEW_MULTIPLIER - total);
  return Math.min(byBudget, byCeiling);
}

/**
 * Candidate new cards: decks in priority order, unlocked families in
 * introduction order (earliest first), cards in order.
 */
export function newCandidates(cards: Card[], states: StateMap, settings: Settings): Card[] {
  const out: Card[] = [];
  const decks = [...settings.deckOrder, ...new Set(cards.map((c) => c.deckId))].filter((d, i, a) => a.indexOf(d) === i);
  for (const deckId of decks) {
    const dc = cards.filter((c) => c.deckId === deckId);
    if (!dc.length || !(settings.decks[deckId]?.enabled ?? true)) continue;
    for (const fam of familyOrder(dc)) {
      if (!settings.unlockedFamilies.includes(fam)) continue;
      out.push(
        ...dc
          .filter((c) => c.family === fam && !states.has(c.id) && !isSuspended(c, settings))
          .sort((a, b) => a.order - b.order),
      );
    }
  }
  return out;
}

/** Spread `news` through `reviews`: a couple of reviews first, then evenly. */
export function interleave(reviews: Card[], news: Card[]): Card[] {
  if (!news.length) return [...reviews];
  if (!reviews.length) return [...news];
  const out: Card[] = [];
  const lead = Math.min(2, reviews.length);
  out.push(...reviews.slice(0, lead));
  const rest = reviews.slice(lead);
  const gap = rest.length / news.length;
  let ri = 0;
  news.forEach((n, i) => {
    const until = Math.round(gap * i);
    while (ri < until) out.push(rest[ri++]);
    out.push(n);
  });
  while (ri < rest.length) out.push(rest[ri++]);
  return out;
}

/** Reorder so no card directly follows its partner where avoidable. */
export function separatePartners(queue: Card[], previous?: Card | null): Card[] {
  const q = [...queue];
  let prev = previous ?? null;
  for (let i = 0; i < q.length; i++) {
    if (prev && arePartners(prev, q[i])) {
      const p = prev;
      const j = q.findIndex((c, k) => k > i && !arePartners(p, c));
      if (j > i) [q[i], q[j]] = [q[j], q[i]];
    }
    prev = q[i];
  }
  return q;
}

export function arePartners(a: Card, b: Card): boolean {
  return a.partner === b.id || b.partner === a.id;
}

export interface Plan {
  queue: Card[];
  dueCount: number;
  newCount: number;
}

/**
 * Build today's session queue. Due reviews come first (most overdue first);
 * new cards (up to what is left of the daily new-card cap) are spread among
 * them. New cards are only added when the due backlog leaves room under the
 * session's card cap, so after a missed week she catches up first.
 */
export function planSession(cards: Card[], states: StateMap, settings: Settings, now: Date): Plan {
  const cap = settings.maxReviewsPerSession;
  const due = dueCards(cards, states, settings, now);
  const room = newRoomToday(states, settings, now);
  const news = newCandidates(cards, states, settings).slice(0, Math.min(room, Math.max(0, cap - due.length)));
  const reviews = due.slice(0, Math.max(0, cap - news.length));
  return { queue: separatePartners(interleave(reviews, news)), dueCount: reviews.length, newCount: news.length };
}
