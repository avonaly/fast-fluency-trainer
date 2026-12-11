// Pure progress reports, derived from decks, settings and the review log the
// same way the parent view derives them. Used by the MCP server. The clock
// is passed in.

import { deckCards, familyOrder } from './deck';
import { planSession } from './plan';
import { replay, type StateMap } from './scheduler';
import { cardStats, counts, learnState, type LearnState } from './stats';
import { familyProgress, isSuspended } from './unlock';
import type { AnswerEvent, Card, DeckFile, ReviewEvent, Settings } from './types';

export interface Family {
  decks: DeckFile[];
  cards: Card[];
  settings: Settings;
  events: ReviewEvent[];
  states: StateMap;
}

export function loadFamily(decks: DeckFile[], settings: Settings, events: ReviewEvent[]): Family {
  const order = settings.deckOrder;
  const sorted = [...decks].sort((a, b) => (order.indexOf(a.deckId) + 1 || 999) - (order.indexOf(b.deckId) + 1 || 999));
  return { decks: sorted, cards: sorted.flatMap(deckCards), settings, events, states: replay(events, settings) };
}

const round = (x: number | null, digits = 2) => (x === null ? null : Math.round(x * 10 ** digits) / 10 ** digits);
const DAY = 86_400_000;

export interface FactReport {
  cardId: string;
  prompt: string;
  answer: number;
  deckId: string;
  family: string;
  status: LearnState;
  /** FSRS stability in days (null: never practised). */
  stabilityDays: number | null;
  difficulty: number | null;
  due: string | null;
  lastReview: string | null;
  reps: number;
  lapses: number;
  consecutiveCorrect: number;
  attempts: number;
  /** First try of the day correct, 0..1. */
  accuracy: number | null;
  /** Median time of correct first tries, seconds. */
  medianSeconds: number | null;
}

export function factReports(f: Family, filter: { cardIds?: string[]; family?: string; deckId?: string; status?: LearnState } = {}): FactReport[] {
  const stats = cardStats(f.events);
  return f.cards
    .filter((c) => (!filter.cardIds || filter.cardIds.includes(c.id)) && (!filter.family || c.family === filter.family) && (!filter.deckId || c.deckId === filter.deckId))
    .map((c) => {
      const st = f.states.get(c.id);
      const cs = stats.get(c.id);
      return {
        cardId: c.id,
        prompt: c.prompt,
        answer: c.answer,
        deckId: c.deckId,
        family: c.family,
        status: learnState(c, f.states, f.settings),
        stabilityDays: st ? round(st.stability) : null,
        difficulty: st ? round(st.difficulty) : null,
        due: st?.due ?? null,
        lastReview: st?.lastReview ?? null,
        reps: st?.reps ?? 0,
        lapses: st?.lapses ?? 0,
        consecutiveCorrect: st?.consecutiveCorrect ?? 0,
        attempts: cs?.attempts ?? 0,
        accuracy: round(cs?.accuracy ?? null),
        medianSeconds: cs?.medianMs != null ? round(cs.medianMs / 1000, 1) : null,
      };
    })
    .filter((r) => !filter.status || r.status === filter.status);
}

export interface FamilyReport {
  deckId: string;
  family: string;
  name: string;
  unlocked: boolean;
  suspended: boolean;
  facts: number;
  byStatus: Partial<Record<LearnState, number>>;
  /** Share of (non-suspended) facts at stability ≥ unlockStabilityDays; the next family unlocks at unlockFraction. */
  learnedFraction: number;
  accuracy: number | null;
  medianSeconds: number | null;
  meanStabilityDays: number | null;
}

export function familyReports(f: Family, deckId?: string): FamilyReport[] {
  const facts = factReports(f, { deckId });
  const out: FamilyReport[] = [];
  for (const deck of f.decks) {
    if (deckId && deck.deckId !== deckId) continue;
    const cards = deckCards(deck);
    for (const fam of familyOrder(cards)) {
      const rows = facts.filter((r) => r.deckId === deck.deckId && r.family === fam);
      const byStatus: Partial<Record<LearnState, number>> = {};
      for (const r of rows) byStatus[r.status] = (byStatus[r.status] ?? 0) + 1;
      const graded = rows.filter((r) => r.accuracy !== null);
      const times = rows.map((r) => r.medianSeconds).filter((x): x is number => x !== null).sort((a, b) => a - b);
      const stab = rows.map((r) => r.stabilityDays).filter((x): x is number => x !== null);
      out.push({
        deckId: deck.deckId,
        family: fam,
        name: deck.familyNames?.[fam] ?? fam,
        unlocked: f.settings.unlockedFamilies.includes(fam),
        suspended: f.settings.suspendedFamilies.includes(fam),
        facts: rows.length,
        byStatus,
        learnedFraction: round(familyProgress(cards, fam, f.states, f.settings))!,
        accuracy: graded.length ? round(graded.reduce((s, r) => s + r.accuracy!, 0) / graded.length) : null,
        medianSeconds: times.length ? times[times.length >> 1] : null,
        meanStabilityDays: stab.length ? round(stab.reduce((a, b) => a + b, 0) / stab.length, 1) : null,
      });
    }
  }
  return out;
}

export interface SessionReport {
  start: string;
  end: string;
  deviceId: string;
  answers: number;
  /** Answers that were the first try at a fact that day. */
  firstTries: number;
  firstTryAccuracy: number | null;
  medianSeconds: number | null;
  newFacts: number;
  missed: { cardId: string; prompt: string; given: number | null }[];
}

/** Answers grouped into sessions: same device, less than `gapMinutes` apart. Newest first. */
export function sessionHistory(f: Family, now: Date, days = 14, gapMinutes = 20): SessionReport[] {
  const since = now.getTime() - days * DAY;
  const answers = f.events
    .filter((e): e is AnswerEvent => e.kind === 'review')
    .sort((a, b) => a.ts.localeCompare(b.ts) || a.id.localeCompare(b.id));
  // A fact's first-ever graded answer (since its last reset) introduces it.
  const firstSeen = new Map<string, string>();
  for (const e of [...f.events].sort((a, b) => a.ts.localeCompare(b.ts))) {
    if (e.kind === 'reset') firstSeen.delete(e.cardId);
    else if (e.graded && !firstSeen.has(e.cardId)) firstSeen.set(e.cardId, e.id);
  }
  const introducing = new Set(firstSeen.values());
  const prompts = new Map(f.cards.map((c) => [c.id, c.prompt]));
  const groups: AnswerEvent[][] = [];
  const open = new Map<string, AnswerEvent[]>();
  for (const e of answers) {
    if (Date.parse(e.ts) < since) continue;
    const g = open.get(e.deviceId);
    if (g && Date.parse(e.ts) - Date.parse(g[g.length - 1].ts) < gapMinutes * 60_000) g.push(e);
    else {
      const ng = [e];
      groups.push(ng);
      open.set(e.deviceId, ng);
    }
  }
  return groups
    .map((g) => {
      const first = g.filter((e) => e.graded);
      const times = first.filter((e) => e.correct).map((e) => e.latencyMs).sort((a, b) => a - b);
      return {
        start: g[0].ts,
        end: g[g.length - 1].ts,
        deviceId: g[0].deviceId,
        answers: g.length,
        firstTries: first.length,
        firstTryAccuracy: first.length ? round(first.filter((e) => e.correct).length / first.length) : null,
        medianSeconds: times.length ? round(times[times.length >> 1] / 1000, 1) : null,
        newFacts: g.filter((e) => introducing.has(e.id)).length,
        missed: g.filter((e) => !e.correct).map((e) => ({ cardId: e.cardId, prompt: prompts.get(e.cardId) ?? e.cardId, given: e.given ?? null })),
      };
    })
    .reverse();
}

export interface DueReport {
  now: string;
  /** Facts whose due time has passed. */
  overdue: number;
  /** Facts due within the next `hours` hours (including overdue ones). */
  dueWithin: number;
  hours: number;
  facts: { cardId: string; prompt: string; due: string; stabilityDays: number }[];
  /** What the next session would hold if it started now. */
  nextSession: { reviews: number; newFacts: number; newFactPrompts: string[] };
}

export function dueReport(f: Family, now: Date, hours = 24): DueReport {
  const until = now.getTime() + hours * 3_600_000;
  const enabled = (c: Card) => (f.settings.decks[c.deckId]?.enabled ?? true) && !isSuspended(c, f.settings);
  const facts = f.cards
    .filter((c) => enabled(c) && f.states.has(c.id) && Date.parse(f.states.get(c.id)!.due) <= until)
    .map((c) => ({ cardId: c.id, prompt: c.prompt, due: f.states.get(c.id)!.due, stabilityDays: round(f.states.get(c.id)!.stability)! }))
    .sort((a, b) => a.due.localeCompare(b.due));
  const plan = planSession(f.cards, f.states, f.settings, now);
  const news = plan.queue.filter((c) => !f.states.has(c.id));
  return {
    now: now.toISOString(),
    overdue: facts.filter((x) => Date.parse(x.due) <= now.getTime()).length,
    dueWithin: facts.length,
    hours,
    facts,
    nextSession: { reviews: plan.dueCount, newFacts: plan.newCount, newFactPrompts: news.map((c) => c.prompt) },
  };
}

export function overview(f: Family, now: Date) {
  const c = counts(f.cards, f.states, f.events, f.settings, now);
  const last = f.events.reduce<string | null>((m, e) => (e.kind === 'review' && (!m || e.ts > m) ? e.ts : m), null);
  const statuses: Partial<Record<LearnState, number>> = {};
  for (const card of f.cards) {
    const s = learnState(card, f.states, f.settings);
    statuses[s] = (statuses[s] ?? 0) + 1;
  }
  return {
    now: now.toISOString(),
    lastPractice: last,
    facts: f.cards.length,
    byStatus: statuses,
    reviewsToday: c.reviewsToday,
    reviewsLast7Days: c.reviewsThisWeek,
    dueToday: c.dueToday,
    decks: f.decks.map((d) => ({
      deckId: d.deckId,
      name: d.name,
      enabled: f.settings.decks[d.deckId]?.enabled ?? true,
      facts: d.cards.length,
      unlockedFamilies: familyOrder(deckCards(d)).filter((x) => f.settings.unlockedFamilies.includes(x)),
    })),
  };
}
