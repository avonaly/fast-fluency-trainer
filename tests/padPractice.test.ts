import { describe, expect, it } from 'vitest';
import { Controller } from '../src/app/controller';
import {
  CALIBRATION_STEP_MS,
  MIN_CALIBRATION_TRANSITIONS,
  PAD_PER_LENGTH,
  PAD_RUN_SIZE,
  PadPracticeSession,
  generatePadNumbers,
  summarizePadCalibration,
  type PadTrial,
} from '../src/core/padPractice';
import { INTERRUPTION_MS } from '../src/core/rating';
import { DEFAULT_DECK_SETTINGS } from '../src/core/types';
import { FakeClock, makeController, seeded, uuidGen } from './helpers';

describe('generatePadNumbers', () => {
  it('generates 18 distinct numbers (6 each of 1, 2, and 3 digits) covering 0-9 with no adjacent repeated digits', () => {
    for (let seed = 1; seed <= 25; seed++) {
      const nums = generatePadNumbers(seeded(seed));
      expect(nums).toHaveLength(PAD_RUN_SIZE);
      expect(new Set(nums).size).toBe(PAD_RUN_SIZE);

      const lengths = nums.map((n) => String(n).length);
      expect(lengths.filter((l) => l === 1)).toHaveLength(PAD_PER_LENGTH);
      expect(lengths.filter((l) => l === 2)).toHaveLength(PAD_PER_LENGTH);
      expect(lengths.filter((l) => l === 3)).toHaveLength(PAD_PER_LENGTH);

      // Gentle 1-digit opening.
      expect(lengths[0]).toBe(1);

      // Every key 0-9 appears across the run, and no adjacent digits repeat.
      const seenDigits = new Set<string>();
      for (const n of nums) {
        const s = String(n);
        for (let i = 0; i < s.length; i++) {
          seenDigits.add(s[i]);
          if (i > 0) expect(s[i]).not.toBe(s[i - 1]);
        }
      }
      expect(seenDigits.size).toBe(10);
    }
  });

  it('terminates cleanly even with degenerate constant RNGs', () => {
    for (const rng of [() => 0, () => 0.999999]) {
      const nums = generatePadNumbers(rng);
      expect(nums).toHaveLength(PAD_RUN_SIZE);
      expect(new Set(nums).size).toBe(PAD_RUN_SIZE);
    }
  });
});

function tapDigits(s: PadPracticeSession, clock: FakeClock, n: number, perDigitMs: number[]) {
  let prev = '';
  const digits = String(n);
  for (let i = 0; i < digits.length; i++) {
    clock.advance(perDigitMs[i] ?? 300);
    s.onDigit(prev);
    prev = prev === '0' ? digits[i] : prev + digits[i];
  }
}

describe('PadPracticeSession', () => {
  it('captures total time and inter-digit keystroke offsets for clean 1-, 2-, and 3-digit entries', () => {
    const clock = new FakeClock(1000);
    const s = new PadPracticeSession([7, 42, 385], clock.ms);
    expect(s.progress).toEqual({ done: 0, total: 3 });

    expect(s.next()).toBe(7);
    tapDigits(s, clock, 7, [400]);
    clock.advance(250);
    expect(s.submit(7)).toEqual({ correct: true, target: 7, done: false });

    expect(s.next()).toBe(42);
    tapDigits(s, clock, 42, [500, 320]);
    clock.advance(280);
    expect(s.submit(42)).toEqual({ correct: true, target: 42, done: false });

    expect(s.next()).toBe(385);
    tapDigits(s, clock, 385, [450, 310, 340]);
    clock.advance(220);
    expect(s.submit(385)).toEqual({ correct: true, target: 385, done: true });
    expect(s.finished).toBe(true);
    expect(s.progress).toEqual({ done: 3, total: 3 });

    expect(s.trials).toEqual([
      {
        target: 7,
        digits: 1,
        totalMs: 650,
        digitTimesMs: [400],
        usedBackspace: false,
        hadMistake: false,
        interrupted: false,
      },
      {
        target: 42,
        digits: 2,
        totalMs: 1100,
        digitTimesMs: [500, 820],
        usedBackspace: false,
        hadMistake: false,
        interrupted: false,
      },
      {
        target: 385,
        digits: 3,
        totalMs: 1320,
        digitTimesMs: [450, 760, 1100],
        usedBackspace: false,
        hadMistake: false,
        interrupted: false,
      },
    ]);
  });

  it('keeps the prompt on a wrong entry, flags hadMistake, and excludes it from clean calibration', () => {
    const clock = new FakeClock(0);
    const s = new PadPracticeSession([27, 84], clock.ms);
    expect(s.next()).toBe(27);
    tapDigits(s, clock, 28, [400, 350]);
    clock.advance(200);
    expect(s.submit(28)).toEqual({ correct: false, target: 27, done: false });
    expect(s.current).toBe(27);
    expect(s.progress).toEqual({ done: 0, total: 2 });

    // Retry cleanly on the same prompt.
    tapDigits(s, clock, 27, [400, 350]);
    clock.advance(200);
    expect(s.submit(27)).toEqual({ correct: true, target: 27, done: false });
    expect(s.trials[0].hadMistake).toBe(true);
    expect(s.trials[0].digitTimesMs).toEqual([]);
  });

  it('flags usedBackspace on backspace or leading-zero replacement and excludes trial from calibration', () => {
    const clock = new FakeClock(0);
    const s = new PadPracticeSession([58, 9], clock.ms);

    // Backspace case
    s.next();
    clock.advance(400);
    s.onDigit('');
    clock.advance(300);
    s.onDigit('5'); // typo
    clock.advance(200);
    s.onBackspace();
    clock.advance(300);
    s.onDigit('5');
    clock.advance(200);
    s.submit(58);
    expect(s.trials[0].usedBackspace).toBe(true);
    expect(s.trials[0].digitTimesMs).toEqual([]);

    // Leading-zero replacement case (typed 0 then 9)
    s.next();
    clock.advance(400);
    s.onDigit('');
    clock.advance(300);
    s.onDigit('0');
    clock.advance(200);
    s.submit(9);
    expect(s.trials[1].usedBackspace).toBe(true);
    expect(s.trials[1].digitTimesMs).toEqual([]);
  });

  it('pause defers the current prompt behind later prompts and marks the last prompt interrupted', () => {
    const clock = new FakeClock(0);
    const s = new PadPracticeSession([1, 2, 3, 4, 5], clock.ms, seeded(2));
    const first = s.next()!;
    expect(first).toBe(1);
    clock.advance(10_000);
    s.pause();
    s.pause(); // idempotent while paused
    expect(s.current).toBeNull();
    clock.advance(90_000);

    const resumed = s.next()!;
    expect(resumed).not.toBe(1);
    tapDigits(s, clock, resumed, [400]);
    clock.advance(200);
    s.submit(resumed);

    // Complete remaining items until only one is left, then pause on the last item.
    while (s.progress.done < 4) {
      const n = s.next()!;
      tapDigits(s, clock, n, [400]);
      clock.advance(200);
      s.submit(n);
    }
    const last = s.next()!;
    clock.advance(5000);
    s.pause();
    expect(s.next()).toBe(last);
    tapDigits(s, clock, last, [400]);
    clock.advance(200);
    s.submit(last);
    expect(s.finished).toBe(true);
    expect(s.trials.filter((t) => t.interrupted)).toHaveLength(1);
    expect(s.trials[s.trials.length - 1].interrupted).toBe(true);
  });

  it('marks trials slower than INTERRUPTION_MS as interrupted', () => {
    const clock = new FakeClock(0);
    const s = new PadPracticeSession([42], clock.ms);
    s.next();
    clock.advance(INTERRUPTION_MS + 1);
    s.onDigit('');
    clock.advance(300);
    s.onDigit('4');
    clock.advance(200);
    s.submit(42);
    expect(s.trials[0].interrupted).toBe(true);
    expect(s.trials[0].digitTimesMs).toEqual([]);
  });
});

describe('summarizePadCalibration', () => {
  const now = new Date('2026-12-13T00:00:00.000Z');
  const cleanTrial = (target: number, digitTimesMs: number[], tailMs = 200): PadTrial => ({
    target,
    digits: String(target).length,
    totalMs: digitTimesMs[digitTimesMs.length - 1] + tailMs,
    digitTimesMs,
    usedBackspace: false,
    hadMistake: false,
    interrupted: false,
  });

  it('computes exact odd/even medians, rounds to 50 ms, and summarizes 1/2/3-digit medians', () => {
    // Inter-digit intervals: [310, 330, 360, 410, 440, 470] -> median = (360+410)/2 = 385 -> rounds to 400
    const trials: PadTrial[] = [
      cleanTrial(3, [400], 200), // 1d: 600
      cleanTrial(8, [500], 300), // 1d: 800 -> median 1d: 700
      cleanTrial(24, [400, 710], 200), // +310, total 910
      cleanTrial(57, [400, 730], 200), // +330, total 930
      cleanTrial(182, [400, 760, 1170], 200), // +360, +410, total 1370
      cleanTrial(496, [400, 840, 1310], 200), // +440, +470, total 1510
      // Dirty trials ignored:
      { ...cleanTrial(91, [400, 2400], 200), usedBackspace: true },
      { ...cleanTrial(73, [400, 3400], 200), hadMistake: true },
      { ...cleanTrial(65, [400, 4400], 200), interrupted: true },
    ];
    const cal = summarizePadCalibration(trials, now);
    expect(cal.completedAt).toBe(now.toISOString());
    expect(cal.totalPrompts).toBe(9);
    expect(cal.cleanPrompts).toBe(6);
    expect(cal.transitions).toBe(6);
    expect(cal.interDigitMedianMs).toBe(385);
    expect(cal.recommendedPerExtraDigitMs).toBe(Math.round(385 / CALIBRATION_STEP_MS) * CALIBRATION_STEP_MS);
    expect(cal.recommendedPerExtraDigitMs).toBe(400);
    expect(cal.medianByDigitsMs).toEqual({ 1: 700, 2: 920, 3: 1440 });
  });

  it('returns null recommendation when fewer than MIN_CALIBRATION_TRANSITIONS clean transitions exist', () => {
    const trials: PadTrial[] = [
      cleanTrial(4, [400]),
      cleanTrial(25, [400, 700]), // 1 transition
      cleanTrial(38, [400, 800]), // 1 transition
      cleanTrial(149, [400, 700, 1000]), // 2 transitions -> total 4 (< 5)
    ];
    const cal = summarizePadCalibration(trials, now);
    expect(cal.transitions).toBe(MIN_CALIBRATION_TRANSITIONS - 1);
    expect(cal.interDigitMedianMs).toBe(300);
    expect(cal.recommendedPerExtraDigitMs).toBeNull();
  });

  it('clamps recommendedPerExtraDigitMs to [0, 5000]', () => {
    const slow = summarizePadCalibration(
      [
        cleanTrial(12, [300, 6300]),
        cleanTrial(34, [300, 6400]),
        cleanTrial(56, [300, 6500]),
        cleanTrial(78, [300, 6600]),
        cleanTrial(91, [300, 6700]),
      ],
      now,
    );
    expect(slow.recommendedPerExtraDigitMs).toBe(5000);
  });
});

describe('Controller pad calibration integration', () => {
  it('persists padCalibration locally across reload without touching events or pending', async () => {
    const clock = new FakeClock(Date.UTC(2026, 11, 13, 1, 0, 0));
    const { c, repo } = await makeController(clock);
    c.trackPending = true;
    const cal = summarizePadCalibration(
      [
        { target: 2, digits: 1, totalMs: 550, digitTimesMs: [350], usedBackspace: false, hadMistake: false, interrupted: false },
        { target: 14, digits: 2, totalMs: 1150, digitTimesMs: [400, 1000], usedBackspace: false, hadMistake: false, interrupted: false },
        { target: 36, digits: 2, totalMs: 1250, digitTimesMs: [400, 1050], usedBackspace: false, hadMistake: false, interrupted: false },
        { target: 184, digits: 3, totalMs: 1850, digitTimesMs: [400, 1050, 1690], usedBackspace: false, hadMistake: false, interrupted: false },
        { target: 529, digits: 3, totalMs: 1900, digitTimesMs: [400, 1060, 1710], usedBackspace: false, hadMistake: false, interrupted: false },
      ],
      clock.now(),
    );
    await c.savePadCalibration(cal);
    expect(c.events).toHaveLength(0);
    expect(c.pending.size).toBe(0);

    const c2 = new Controller(repo, { now: clock.now, uuid: uuidGen('reload'), rng: seeded(1), appVersion: 'test' });
    await c2.init();
    expect(c2.padCalibration).toEqual(cal);
  });

  it('setPerExtraDigitMs updates all decks and stamps settingsClock.decks; new decks inherit unified value', async () => {
    const clock = new FakeClock(Date.UTC(2026, 11, 13, 1, 0, 0));
    const { c } = await makeController(clock);
    await c.setPerExtraDigitMs(650);
    expect(c.settings.decks.mul.perExtraDigitMs).toBe(650);
    expect(c.settings.decks.addsub.perExtraDigitMs).toBe(650);
    expect(c.settingsClock.decks).toBe(clock.now().toISOString());

    await c.importDeck({
      deckId: 'sq',
      name: 'Squares',
      version: 1,
      cards: [{ id: 'sq-2', prompt: '2 × 2', answer: 4, family: 'sq', order: 1 }],
    });
    expect(c.settings.decks.sq.perExtraDigitMs).toBe(650);

    // If decks disagree, importing a new deck falls back to DEFAULT_DECK_SETTINGS.perExtraDigitMs.
    await c.updateSettings({
      decks: { ...c.settings.decks, mul: { ...c.settings.decks.mul, perExtraDigitMs: 800 } },
    });
    await c.importDeck({
      deckId: 'cubes',
      name: 'Cubes',
      version: 1,
      cards: [{ id: 'cb-2', prompt: '2 × 2 × 2', answer: 8, family: 'cb', order: 1 }],
    });
    expect(c.settings.decks.cubes.perExtraDigitMs).toBe(DEFAULT_DECK_SETTINGS.perExtraDigitMs);
  });
});
