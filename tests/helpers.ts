import 'fake-indexeddb/auto';
import { Controller } from '../src/app/controller';
import { IdbRepo } from '../src/storage/idb';
import type { Card } from '../src/core/types';

export class FakeClock {
  constructor(public t: number) {}
  now = (): Date => new Date(this.t);
  ms = (): number => this.t;
  advance(ms: number): void {
    this.t += ms;
  }
}

/** Deterministic PRNG (mulberry32). */
export function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

let counter = 0;
export function uuidGen(prefix = 'e'): () => string {
  let n = 0;
  return () => `${prefix}-${String(++n).padStart(6, '0')}`;
}

export async function makeController(clock: FakeClock, rng = seeded(1), dbName?: string) {
  const repo = await IdbRepo.open(dbName ?? `test-${++counter}-${Math.random()}`);
  const c = new Controller(repo, { now: clock.now, uuid: uuidGen(`d${counter}`), rng, appVersion: 'test' });
  await c.init();
  return { c, repo };
}

/**
 * Run one study session. `answerFor` decides what is typed; `thinkMs` how
 * long it takes. Returns the attempts.
 */
export async function runSession(
  c: Controller,
  clock: FakeClock,
  answerFor: (card: Card) => number = (card) => card.answer,
  thinkMs: (card: Card) => number = () => 2300,
) {
  const s = c.startSession(clock.ms);
  let card: Card | null;
  while ((card = s.next())) {
    clock.advance(thinkMs(card));
    await c.answer(answerFor(card));
    clock.advance(1500); // feedback
  }
  await c.endSession();
  return s.attemptsLog;
}

/** Local time in the test TZ. */
export function local(y: number, mo: number, d: number, h = 0, mi = 0): number {
  return new Date(y, mo - 1, d, h, mi).getTime();
}

export const DAY = 86_400_000;

export function mkCard(id: string, extra: Partial<Card> = {}): Card {
  return { id, deckId: 'd', prompt: id, answer: 1, family: 'f', order: 0, ...extra };
}
