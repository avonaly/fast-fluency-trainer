// Pure, dependency-free preview dataset generator for `scripts/seed-preview.mjs`.
// Generates valid Settings, DeckFile[], and ReviewEvent[] matching `src/core/`
// so the script works with plain `node` (no build step or node_modules needed).

import crypto from 'node:crypto';

export const PRESET_NAMES = ['fresh', 'steady', 'struggling', 'due-backlog'];

const B32 = 'abcdefghijklmnopqrstuvwxyz234567';
const KEY_LENGTH = 26;

export function newFamilyKey() {
  const bytes = crypto.randomBytes(17);
  let bits = 0;
  let acc = 0;
  let out = '';
  for (const byte of bytes) {
    acc = (acc << 8) | byte;
    bits += 8;
    while (bits >= 5 && out.length < KEY_LENGTH) {
      out += B32[(acc >> (bits - 5)) & 31];
      bits -= 5;
    }
    acc &= (1 << bits) - 1;
  }
  return out;
}

export function isFamilyKey(k) {
  return k.length === KEY_LENGTH && [...k].every((ch) => B32.includes(ch));
}

export function parseFamilyKey(input) {
  const m = /#join=([A-Za-z2-7 -]+)/.exec(input);
  const raw = (m ? m[1] : input).toLowerCase().replace(/[\s-]/g, '');
  return isFamilyKey(raw) ? raw : null;
}

export function formatFamilyKey(k) {
  return k.match(/.{1,4}/g).join('-');
}

export function familyId(key) {
  return crypto.createHash('sha256').update(`fluency-family:${key}`).digest('hex');
}

// ---- Built-in decks (mirrors src/core/defaultDecks.ts) ------------------

const MUL_TABLE_ORDER = [2, 10, 5, 3, 4, 8, 6, 9, 11, 7, 12];
const MUL_FACTOR_ORDER = [1, 2, 10, 5, 3, 4, 8, 6, 9, 11, 7, 12];

export function multiplicationDeck() {
  const cards = [];
  const familyNames = {};
  MUL_TABLE_ORDER.forEach((t, ti) => {
    familyNames[`mul-${t}`] = `${t} times table`;
    MUL_FACTOR_ORDER.forEach((b, bi) => {
      cards.push({
        id: `mul-${t}-${b}`,
        prompt: `${t} × ${b}`,
        answer: t * b,
        family: `mul-${t}`,
        order: ti * 100 + bi,
        ...(b >= 2 && b !== t ? { partner: `mul-${b}-${t}` } : {}),
      });
    });
  });
  return { deckId: 'mul', name: 'Times tables', version: 1, cards, familyNames };
}

const ADD_GROUPS = [
  { key: 'plus12', name: '+1 and +2', subName: '−1 and −2 (and partners)', test: (a, b) => Math.min(a, b) <= 2 },
  { key: 'doubles', name: 'Doubles', subName: 'Halves', test: (a, b) => a === b },
  { key: 'make10', name: 'Make ten', subName: 'Take from ten', test: (a, b) => a + b === 10 },
  { key: 'plus10', name: '+10', subName: '−10 and teen take-aways', test: (a, b) => Math.max(a, b) === 10 },
  { key: 'neardoubles', name: 'Near doubles', subName: 'Near-double take-aways', test: (a, b) => Math.abs(a - b) === 1 },
  { key: 'within10', name: 'Other sums to 10', subName: 'Other take-aways within 10', test: (a, b) => a + b < 10 },
  { key: 'plus9', name: '+9', subName: '−9 and partners', test: (a, b) => Math.max(a, b) === 9 },
  { key: 'bridge', name: 'Bridging ten', subName: 'Take-aways across ten', test: () => true },
];

export function addSubDeck() {
  const groups = new Map();
  for (let a = 1; a <= 10; a++) {
    for (let b = 1; b <= 10; b++) {
      const g = ADD_GROUPS.find((grp) => grp.test(a, b));
      if (!groups.has(g.key)) groups.set(g.key, []);
      groups.get(g.key).push([a, b]);
    }
  }
  const cards = [];
  const familyNames = {};
  ADD_GROUPS.forEach((g, gi) => {
    const facts = (groups.get(g.key) ?? []).sort((x, y) => x[0] + x[1] - (y[0] + y[1]) || x[0] - y[0]);
    familyNames[`add-${g.key}`] = `Add: ${g.name}`;
    familyNames[`sub-${g.key}`] = `Subtract: ${g.subName}`;
    facts.forEach(([a, b], i) => {
      cards.push({
        id: `add-${a}-${b}`,
        prompt: `${a} + ${b}`,
        answer: a + b,
        family: `add-${g.key}`,
        order: gi * 2000 + i,
        ...(a !== b ? { partner: `add-${b}-${a}` } : {}),
      });
    });
    facts.forEach(([a, b], i) => {
      const c = a + b;
      cards.push({
        id: `sub-${c}-${b}`,
        prompt: `${c} − ${b}`,
        answer: a,
        family: `sub-${g.key}`,
        order: gi * 2000 + 1000 + i,
        ...(a !== b ? { partner: `sub-${c}-${a}` } : {}),
      });
    });
  });
  return { deckId: 'addsub', name: 'Adding and subtracting to 20', version: 1, cards, familyNames };
}

export function builtInDecks() {
  return [multiplicationDeck(), addSubDeck()];
}

// ---- Rating & PRNG helpers ----------------------------------------------

// Mirrors rateAnswer in src/core/rating.ts.
function rateAnswer(correct, latencyMs, answer, thresholds) {
  if (!correct) return 1;
  if (latencyMs > 30_000) return 3;
  const extra = Math.max(0, String(Math.abs(answer)).length - 1) * thresholds.perExtraDigitMs;
  if (latencyMs < thresholds.fastMs + extra) return 4;
  if (latencyMs <= thresholds.slowMs + extra) return 3;
  if (thresholds.lapseMs !== undefined && latencyMs > thresholds.lapseMs + extra) return 1;
  return 2;
}

// Mirrors DEFAULT_DECK_SETTINGS in src/core/types.ts.
const DECK_SETTINGS = { enabled: true, fastMs: 1750, slowMs: 2500, lapseMs: 4000, perExtraDigitMs: 500 };

function makeRng(seed) {
  let s = seed >>> 0;
  const next = () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
  const int = (min, max) => Math.floor(next() * (max - min + 1)) + min;
  return { next, int };
}

function makeSettings(overrides = {}) {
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
    deckOrder: ['mul', 'addsub'],
    decks: {
      mul: { ...DECK_SETTINGS },
      addsub: { ...DECK_SETTINGS },
    },
    unlockedFamilies: ['mul-2', 'add-plus12'],
    suspendedCards: [],
    suspendedFamilies: [],
    lastBackupAt: null,
    ...overrides,
  };
}

function stampAll(settings, ts) {
  const clock = {};
  for (const k of Object.keys(settings)) clock[k] = ts;
  return clock;
}

function simulatePractice({
  cards,
  unlockedFamilies,
  days,
  endOffsetDays = 0,
  skipDays = [],
  newPerDay = 3,
  maxPool = 60,
  sessionMin = 8,
  sessionMax = 14,
  baseMiss = 0.08,
  hardFamilies = new Set(),
  hardMiss = 0.2,
  slowMode = false,
  now,
  seed,
}) {
  const rng = makeRng(seed);
  const deviceId = 'd8a1f3c2-4b7e-49a1-8c2d-91f0e3a4b5c6';
  const famOrder = new Map(unlockedFamilies.map((f, i) => [f, i]));
  const unintroduced = cards
    .filter((c) => unlockedFamilies.includes(c.family))
    .sort((a, b) => (famOrder.get(a.family) ?? 99) - (famOrder.get(b.family) ?? 99) || a.order - b.order);

  const introduced = [];
  const stats = new Map();
  for (const c of unintroduced) stats.set(c.id, { reps: 0, consecutiveCorrect: 0, lastDay: -99 });

  const thresholds = DECK_SETTINGS;
  const events = [];
  const dayMs = 86_400_000;
  const endAnchorMs = now.getTime() - endOffsetDays * dayMs;
  const startAnchorMs = endAnchorMs - (days - 1) * dayMs;

  for (let day = 0; day < days; day++) {
    if (skipDays.includes(day)) continue;
    for (let n = 0; n < newPerDay && unintroduced.length > 0 && introduced.length < maxPool; n++) {
      introduced.push(unintroduced.shift());
    }
    const count = Math.min(introduced.length, rng.int(sessionMin, sessionMax));
    const candidates = introduced
      .filter((c) => day - stats.get(c.id).lastDay >= 1)
      .sort((a, b) => stats.get(a.id).reps - stats.get(b.id).reps || rng.next() - 0.5)
      .slice(0, count);

    let tsMs = startAnchorMs + day * dayMs - rng.int(600_000, 3_600_000);
    for (const card of candidates) {
      const st = stats.get(card.id);
      const isHard = hardFamilies.has(card.family);
      const missChance = st.reps === 0 ? Math.min(0.45, baseMiss + 0.14) : isHard ? hardMiss : baseMiss;
      const correct = rng.next() > missChance;

      let latencyMs;
      if (!correct) {
        latencyMs = rng.int(2400, 8500);
      } else if (slowMode && isHard) {
        latencyMs = rng.int(4200, 11500);
      } else if (st.consecutiveCorrect >= 3 && !isHard) {
        latencyMs = rng.int(950, 2600);
      } else if (isHard) {
        latencyMs = rng.int(2500, 8800);
      } else {
        latencyMs = rng.int(1400, 4800);
      }

      const rating = rateAnswer(correct, latencyMs, card.answer, thresholds);
      const wrongOffset = rng.next() < 0.5 ? rng.int(1, 3) : -rng.int(1, 2);
      const given = correct ? card.answer : Math.max(0, card.answer + wrongOffset) || card.answer + 1;

      events.push({
        kind: 'review',
        id: crypto.randomUUID(),
        cardId: card.id,
        ts: new Date(tsMs).toISOString(),
        deviceId,
        correct,
        latencyMs,
        rating,
        graded: true,
        given,
      });

      st.reps += 1;
      st.lastDay = day;
      st.consecutiveCorrect = correct ? st.consecutiveCorrect + 1 : 0;
      // A miss, or a correct answer slow enough to rate Again, comes back later in the session (ungraded).
      if (rating === 1) {
        tsMs += rng.int(35_000, 75_000);
        events.push({
          kind: 'review',
          id: crypto.randomUUID(),
          cardId: card.id,
          ts: new Date(tsMs).toISOString(),
          deviceId,
          correct: true,
          latencyMs: rng.int(1800, 4500),
          rating: 3,
          graded: false,
          given: card.answer,
        });
      }
      tsMs += rng.int(4000, 11000);
    }
  }

  return { events, introducedCount: introduced.length };
}

/**
 * Generate a complete, self-consistent preview dataset for a named preset.
 * @param {'fresh'|'steady'|'struggling'|'due-backlog'} preset
 * @param {{ now?: Date }} [opts]
 */
export function generatePreset(preset, { now = new Date() } = {}) {
  if (!PRESET_NAMES.includes(preset)) {
    throw new Error(`Unknown preset "${preset}". Expected one of: ${PRESET_NAMES.join(', ')}`);
  }

  const decks = builtInDecks();
  const allCards = decks.flatMap((d) => d.cards);
  const nowIso = now.toISOString();

  if (preset === 'fresh') {
    const settings = makeSettings({
      unlockedFamilies: ['mul-2', 'add-plus12'],
    });
    return {
      preset,
      description: 'Brand-new family with default settings and no reviews yet',
      settings,
      settingsClock: stampAll(settings, nowIso),
      decks,
      events: [],
      introducedCards: 0,
    };
  }

  if (preset === 'steady') {
    const unlockedFamilies = ['mul-2', 'mul-10', 'mul-5', 'mul-3', 'add-plus12', 'sub-plus12', 'add-doubles'];
    const settings = makeSettings({
      unlockedFamilies,
      lastBackupAt: new Date(now.getTime() - 6 * 86_400_000).toISOString(),
    });
    const clock = stampAll(settings, new Date(now.getTime() - 21 * 86_400_000).toISOString());
    clock.unlockedFamilies = new Date(now.getTime() - 2 * 86_400_000).toISOString();
    clock.lastBackupAt = settings.lastBackupAt;
    const { events, introducedCount } = simulatePractice({
      cards: allCards,
      unlockedFamilies,
      days: 22,
      skipDays: [5, 13],
      newPerDay: 3,
      maxPool: 60,
      hardFamilies: new Set(['mul-3', 'mul-5', 'sub-plus12']),
      now,
      seed: 20261212,
    });
    return {
      preset,
      description: 'Three weeks of calm daily practice across 7 unlocked families',
      settings,
      settingsClock: clock,
      decks,
      events,
      introducedCards: introducedCount,
    };
  }

  if (preset === 'struggling') {
    const unlockedFamilies = ['mul-2', 'mul-10', 'mul-5', 'mul-6', 'mul-7', 'add-plus12', 'sub-plus12'];
    const settings = makeSettings({
      newPerDay: 2,
      unlockedFamilies,
      suspendedCards: ['mul-7-8'],
    });
    const clock = stampAll(settings, new Date(now.getTime() - 14 * 86_400_000).toISOString());
    const { events, introducedCount } = simulatePractice({
      cards: allCards,
      unlockedFamilies,
      days: 14,
      skipDays: [4, 9],
      newPerDay: 3,
      maxPool: 44,
      sessionMin: 10,
      sessionMax: 16,
      baseMiss: 0.14,
      hardFamilies: new Set(['mul-6', 'mul-7', 'sub-plus12']),
      hardMiss: 0.34,
      slowMode: true,
      now,
      seed: 9876543,
    });
    return {
      preset,
      description: 'Higher miss rate and slower recall on 6s, 7s, and subtraction facts',
      settings,
      settingsClock: clock,
      decks,
      events,
      introducedCards: introducedCount,
    };
  }

  // 'due-backlog'
  const unlockedFamilies = ['mul-2', 'mul-10', 'mul-5', 'mul-3', 'mul-4', 'add-plus12', 'sub-plus12'];
  const settings = makeSettings({
    unlockedFamilies,
    maxReviewsPerSession: 40,
  });
  const clock = stampAll(settings, new Date(now.getTime() - 25 * 86_400_000).toISOString());
  const { events, introducedCount } = simulatePractice({
    cards: allCards,
    unlockedFamilies,
    days: 15,
    endOffsetDays: 10,
    skipDays: [6],
    newPerDay: 4,
    maxPool: 56,
    sessionMin: 12,
    sessionMax: 18,
    hardFamilies: new Set(['mul-3', 'mul-4']),
    now,
    seed: 5551234,
  });
  return {
    preset,
    description: '15 days of practice followed by a 10-day break (large due backlog)',
    settings,
    settingsClock: clock,
    decks,
    events,
    introducedCards: introducedCount,
  };
}
