import { describe, expect, it } from 'vitest';
import { recentCards } from '../src/core/stats';
import { Again, Easy, Good, Hard, type AnswerEvent, type ResetEvent, type ReviewEvent } from '../src/core/types';
import { local, mkCard } from './helpers';

const ev = (
  id: string,
  cardId: string,
  tsMs: number,
  extra: Partial<AnswerEvent> = {},
): AnswerEvent => ({
  kind: 'review',
  id,
  cardId,
  ts: new Date(tsMs).toISOString(),
  deviceId: 'dev-1',
  correct: true,
  latencyMs: 1500,
  rating: Easy,
  graded: true,
  ...extra,
});

const rst = (id: string, cardId: string, tsMs: number): ResetEvent => ({
  kind: 'reset',
  id,
  cardId,
  ts: new Date(tsMs).toISOString(),
  deviceId: 'dev-1',
});

describe('recentCards', () => {
  const settings = { dayStartHour: 4 };
  const cards = [
    mkCard('a', { prompt: '2 × 1', answer: 2 }),
    mkCard('b', { prompt: '2 × 2', answer: 4 }),
    mkCard('c', { prompt: '2 × 3', answer: 6 }),
    mkCard('d', { prompt: '2 × 4', answer: 8 }),
  ];

  it('returns an empty list when there are no events', () => {
    expect(recentCards(cards, [], settings)).toEqual([]);
  });

  it('orders cards newest first by lastTs and breaks timestamp ties by id descending regardless of input order', () => {
    const t0 = local(2026, 12, 10, 17, 0);
    const t1 = local(2026, 12, 10, 17, 1);
    const events: ReviewEvent[] = [
      ev('e-1', 'a', t0, { rating: Easy, latencyMs: 1100 }),
      ev('e-3', 'c', t1, { rating: Good, latencyMs: 2100 }),
      ev('e-2', 'b', t1, { rating: Hard, latencyMs: 3100 }),
    ];

    const res = recentCards(cards, events, settings);
    expect(res.map((r) => r.card.id)).toEqual(['c', 'b', 'a']);
    expect(res.map((r) => [r.rating, r.latencyMs, r.attempts])).toEqual([
      [Good, 2100, 1],
      [Hard, 3100, 1],
      [Easy, 1100, 1],
    ]);

    // Reverse input array produces identical output.
    expect(recentCards(cards, [...events].reverse(), settings)).toEqual(res);
  });

  it('deduplicates same-day miss and retry into one entry ordered at retry time with first-try grade and latency', () => {
    const events: ReviewEvent[] = [
      ev('e-1', 'a', local(2026, 12, 10, 17, 0), { correct: false, rating: Again, latencyMs: 2400, graded: true }),
      ev('e-2', 'b', local(2026, 12, 10, 17, 1), { correct: true, rating: Easy, latencyMs: 1200, graded: true }),
      ev('e-3', 'a', local(2026, 12, 10, 17, 2), { correct: true, rating: Good, latencyMs: 1900, graded: false }),
    ];

    const res = recentCards(cards, events, settings);
    expect(res.map((r) => r.card.id)).toEqual(['a', 'b']);
    expect(res[0]).toMatchObject({
      day: '2026-12-10',
      lastTs: new Date(local(2026, 12, 10, 17, 2)).toISOString(),
      rating: Again,
      latencyMs: 2400,
      correct: false,
      attempts: 2,
    });
  });

  it('preserves correct: true when a slow-correct Again answer is retried on the same day', () => {
    const events: ReviewEvent[] = [
      ev('e-1', 'a', local(2026, 12, 10, 17, 0), { correct: true, rating: Again, latencyMs: 5200, graded: true }),
      ev('e-2', 'a', local(2026, 12, 10, 17, 2), { correct: true, rating: Easy, latencyMs: 1400, graded: false }),
    ];

    const [r] = recentCards(cards, events, settings);
    expect(r).toMatchObject({
      rating: Again,
      latencyMs: 5200,
      correct: true,
      attempts: 2,
    });
  });

  it('keeps the earlier graded rating/latency when two synced devices both graded the same card on the same day', () => {
    const events: ReviewEvent[] = [
      ev('e-late', 'a', local(2026, 12, 10, 17, 5), {
        deviceId: 'dev-2',
        correct: true,
        rating: Easy,
        latencyMs: 1100,
        graded: true,
      }),
      ev('e-early', 'a', local(2026, 12, 10, 17, 1), {
        deviceId: 'dev-1',
        correct: false,
        rating: Again,
        latencyMs: 3100,
        graded: true,
      }),
    ];

    const [r] = recentCards(cards, events, settings);
    expect(r).toMatchObject({
      lastTs: new Date(local(2026, 12, 10, 17, 5)).toISOString(),
      rating: Again,
      latencyMs: 3100,
      correct: false,
      attempts: 2,
    });
  });

  it('reports only the latest scheduling day when a card is practised across multiple days', () => {
    const events: ReviewEvent[] = [
      ev('e-1', 'a', local(2026, 12, 10, 17, 0), { correct: false, rating: Again, latencyMs: 2800, graded: true }),
      ev('e-2', 'a', local(2026, 12, 10, 17, 2), { correct: true, rating: Good, latencyMs: 1900, graded: false }),
      ev('e-3', 'a', local(2026, 12, 11, 16, 0), { correct: true, rating: Easy, latencyMs: 1300, graded: true }),
    ];

    const [r] = recentCards(cards, events, settings);
    expect(r).toMatchObject({
      day: '2026-12-11',
      rating: Easy,
      latencyMs: 1300,
      correct: true,
      attempts: 1,
    });
  });

  it('respects the 4 a.m. dayStartHour rollover', () => {
    const events: ReviewEvent[] = [
      // 23:30 and 01:00 belong to the 2026-12-10 scheduling day.
      ev('e-1', 'a', local(2026, 12, 10, 23, 30), { correct: false, rating: Again, latencyMs: 3000, graded: true }),
      ev('e-2', 'a', local(2026, 12, 11, 1, 0), { correct: true, rating: Good, latencyMs: 2000, graded: false }),
      // 04:05 starts the 2026-12-11 scheduling day.
      ev('e-3', 'b', local(2026, 12, 11, 4, 5), { correct: true, rating: Easy, latencyMs: 1200, graded: true }),
    ];

    const res = recentCards(cards, events, settings);
    expect(res.map((r) => [r.card.id, r.day, r.attempts])).toEqual([
      ['b', '2026-12-11', 1],
      ['a', '2026-12-10', 2],
    ]);
  });

  it('ignores events prior to a reset event and includes post-reset completions', () => {
    const events: ReviewEvent[] = [
      ev('e-1', 'a', local(2026, 12, 10, 17, 0)),
      ev('e-2', 'b', local(2026, 12, 10, 17, 1)),
      rst('r-1', 'a', local(2026, 12, 10, 17, 2)),
      rst('r-2', 'b', local(2026, 12, 10, 17, 2)),
      ev('e-3', 'a', local(2026, 12, 10, 17, 3), { rating: Good, latencyMs: 2100 }),
    ];

    const res = recentCards(cards, events, settings);
    expect(res.map((r) => r.card.id)).toEqual(['a']);
    expect(res[0]).toMatchObject({ rating: Good, latencyMs: 2100, attempts: 1 });
  });

  it('skips unknown card ids not present in cards', () => {
    const events: ReviewEvent[] = [
      ev('e-1', 'removed-card', local(2026, 12, 10, 17, 5)),
      ev('e-2', 'a', local(2026, 12, 10, 17, 0)),
    ];

    const res = recentCards(cards, events, settings);
    expect(res.map((r) => r.card.id)).toEqual(['a']);
  });

  it('truncates results when limit is provided', () => {
    const events: ReviewEvent[] = [
      ev('e-1', 'a', local(2026, 12, 10, 17, 0)),
      ev('e-2', 'b', local(2026, 12, 10, 17, 1)),
      ev('e-3', 'c', local(2026, 12, 10, 17, 2)),
      ev('e-4', 'd', local(2026, 12, 10, 17, 3)),
    ];

    const res = recentCards(cards, events, settings, 2);
    expect(res.map((r) => r.card.id)).toEqual(['d', 'c']);
  });
});
