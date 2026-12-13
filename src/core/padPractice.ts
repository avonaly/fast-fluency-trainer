// Pure number-pad practice & per-digit timing calibration.
// Framework-free: no DOM, no IndexedDB, clock and rng are injected.

import { DECK_NUMBERS } from './edits';
import { INTERRUPTION_MS } from './rating';

export const PAD_PER_LENGTH = 6;
export const PAD_RUN_SIZE = PAD_PER_LENGTH * 3; // 18
export const MIN_CALIBRATION_TRANSITIONS = 5;
export const CALIBRATION_STEP_MS = 50;

export interface PadTrial {
  target: number;
  digits: number;
  /** Prompt shown -> Enter submitted, ms. */
  totalMs: number;
  /** Offset from prompt shown to each clean digit tap, ms. */
  digitTimesMs: number[];
  usedBackspace: boolean;
  hadMistake: boolean;
  interrupted: boolean;
}

export interface PadCalibration {
  completedAt: string;
  totalPrompts: number;
  cleanPrompts: number;
  transitions: number;
  recommendedPerExtraDigitMs: number | null;
  interDigitMedianMs: number | null;
  medianByDigitsMs: {
    1: number | null;
    2: number | null;
    3: number | null;
  };
}

const ALL_DIGITS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9] as const;

function randInt(max: number, rng: () => number): number {
  return Math.min(max - 1, Math.max(0, Math.floor(rng() * max)));
}

function shuffle<T>(items: T[], rng: () => number): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = randInt(i + 1, rng);
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function takeDigit(pool: number[], disallow: (d: number) => boolean): number {
  const idx = pool.findIndex((d) => !disallow(d));
  if (idx >= 0) return pool.splice(idx, 1)[0];
  return ALL_DIGITS.find((d) => !disallow(d))!;
}

/**
 * Generate 18 distinct numbers: 6 one-digit (0-9), 6 two-digit (10-99), and
 * 6 three-digit (100-999). Covers every key 0-9, avoids adjacent repeated
 * digits so every extra digit requires moving to a different key, and starts
 * with a 1-digit prompt followed by interleaved 1/2/3-digit blocks.
 */
export function generatePadNumbers(rng: () => number = Math.random): number[] {
  const shuffledDigits = shuffle([...ALL_DIGITS], rng);
  const ones = shuffledDigits.slice(0, PAD_PER_LENGTH);
  const pool = [
    ...shuffledDigits.slice(PAD_PER_LENGTH),
    ...shuffle([...ALL_DIGITS], rng),
    ...shuffle([...ALL_DIGITS], rng),
    ...shuffle([...ALL_DIGITS], rng),
  ];

  const twos: number[] = [];
  const usedTwos = new Set<number>();
  for (let i = 0; i < PAD_PER_LENGTH; i++) {
    const d0 = takeDigit(pool, (d) => d === 0);
    let d1 = takeDigit(pool, (d) => d === d0);
    if (usedTwos.has(d0 * 10 + d1)) {
      d1 = ALL_DIGITS.find((d) => d !== d0 && !usedTwos.has(d0 * 10 + d))!;
    }
    const n = d0 * 10 + d1;
    usedTwos.add(n);
    twos.push(n);
  }

  const threes: number[] = [];
  const usedThrees = new Set<number>();
  for (let i = 0; i < PAD_PER_LENGTH; i++) {
    const d0 = takeDigit(pool, (d) => d === 0);
    const d1 = takeDigit(pool, (d) => d === d0);
    let d2 = takeDigit(pool, (d) => d === d1);
    if (usedThrees.has(d0 * 100 + d1 * 10 + d2)) {
      d2 = ALL_DIGITS.find((d) => d !== d1 && !usedThrees.has(d0 * 100 + d1 * 10 + d))!;
    }
    const n = d0 * 100 + d1 * 10 + d2;
    usedThrees.add(n);
    threes.push(n);
  }

  const out: number[] = [];
  for (let i = 0; i < PAD_PER_LENGTH; i++) {
    const block = [ones[i], twos[i], threes[i]];
    out.push(...(i === 0 ? block : shuffle(block, rng)));
  }
  return out;
}

function median(xs: number[]): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 === 1 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/**
 * Derive median entry times and recommended `perExtraDigitMs` from a
 * completed number-pad run.
 */
export function summarizePadCalibration(trials: PadTrial[], now: Date): PadCalibration {
  const clean = trials.filter(
    (t) => !t.usedBackspace && !t.hadMistake && !t.interrupted && t.totalMs <= INTERRUPTION_MS,
  );
  const medianFor = (digits: 1 | 2 | 3): number | null => {
    const m = median(clean.filter((t) => t.digits === digits).map((t) => t.totalMs));
    return m === null ? null : Math.round(m);
  };

  const intervals: number[] = [];
  for (const t of clean) {
    if (t.digits < 2 || t.digitTimesMs.length !== t.digits) continue;
    for (let i = 1; i < t.digits; i++) {
      const dt = t.digitTimesMs[i] - t.digitTimesMs[i - 1];
      if (dt >= 0 && dt <= INTERRUPTION_MS) intervals.push(dt);
    }
  }

  const rawMedian = median(intervals);
  const interDigitMedianMs = rawMedian === null ? null : Math.round(rawMedian);
  const recommendedPerExtraDigitMs =
    intervals.length < MIN_CALIBRATION_TRANSITIONS || interDigitMedianMs === null
      ? null
      : Math.min(
          DECK_NUMBERS.perExtraDigitMs.max,
          Math.max(
            DECK_NUMBERS.perExtraDigitMs.min,
            Math.round(interDigitMedianMs / CALIBRATION_STEP_MS) * CALIBRATION_STEP_MS,
          ),
        );

  return {
    completedAt: now.toISOString(),
    totalPrompts: trials.length,
    cleanPrompts: clean.length,
    transitions: intervals.length,
    recommendedPerExtraDigitMs,
    interDigitMedianMs,
    medianByDigitsMs: {
      1: medianFor(1),
      2: medianFor(2),
      3: medianFor(3),
    },
  };
}

/**
 * Fixed-run number pad practice session with clean keystroke timing capture
 * and pause/interruption handling matching StudySession.
 */
export class PadPracticeSession {
  private queue: number[];
  private totalCount: number;
  private currentTarget: number | null = null;
  private shownAt = 0;
  private digitTimesMs: number[] = [];
  private usedBackspace = false;
  private hadMistake = false;
  private currentInterrupted = false;
  private interruptedTargets = new Set<number>();
  readonly trials: PadTrial[] = [];

  constructor(
    targets: number[],
    private clock: () => number,
    private rng: () => number = Math.random,
  ) {
    this.queue = [...targets];
    this.totalCount = targets.length;
  }

  get current(): number | null {
    return this.currentTarget;
  }

  get finished(): boolean {
    return this.currentTarget === null && this.queue.length === 0;
  }

  get progress(): { done: number; total: number } {
    return { done: this.trials.length, total: this.totalCount };
  }

  next(): number | null {
    if (this.currentTarget !== null) return this.currentTarget;
    if (this.queue.length === 0) return null;
    this.currentTarget = this.queue.shift()!;
    this.shownAt = this.clock();
    this.digitTimesMs = [];
    this.usedBackspace = false;
    this.hadMistake = false;
    this.currentInterrupted = this.interruptedTargets.delete(this.currentTarget);
    return this.currentTarget;
  }

  onDigit(prevValue: string): void {
    if (this.currentTarget === null) return;
    if (prevValue === '0') {
      this.usedBackspace = true;
    } else if (!this.usedBackspace && !this.hadMistake) {
      this.digitTimesMs.push(Math.max(0, this.clock() - this.shownAt));
    }
  }

  onBackspace(): void {
    if (this.currentTarget === null) return;
    this.usedBackspace = true;
  }

  submit(given: number): { correct: boolean; target: number; done: boolean } {
    const target = this.currentTarget;
    if (target === null) throw new Error('No number is showing');
    if (given !== target) {
      this.hadMistake = true;
      return { correct: false, target, done: false };
    }
    const totalMs = Math.max(0, this.clock() - this.shownAt);
    const interrupted = this.currentInterrupted || totalMs > INTERRUPTION_MS;
    const digits = String(target).length;
    const cleanTiming =
      !this.usedBackspace && !this.hadMistake && !interrupted && this.digitTimesMs.length === digits;
    this.trials.push({
      target,
      digits,
      totalMs,
      digitTimesMs: cleanTiming ? [...this.digitTimesMs] : [],
      usedBackspace: this.usedBackspace,
      hadMistake: this.hadMistake,
      interrupted,
    });
    this.currentTarget = null;
    return { correct: true, target, done: this.queue.length === 0 };
  }

  pause(): void {
    const target = this.currentTarget;
    if (target === null) return;
    this.currentTarget = null;
    if (this.queue.length > 0) {
      const k = Math.min(3 + randInt(3, this.rng), this.queue.length);
      this.queue.splice(k, 0, target);
    } else {
      this.queue.push(target);
      this.interruptedTargets.add(target);
    }
  }

  summarize(now: Date): PadCalibration {
    return summarizePadCalibration(this.trials, now);
  }
}
