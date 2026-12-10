import type { DeckCard, DeckFile } from './types';

// Built-in decks. Bump a version when its content changes: the app
// re-imports a built-in deck whose bundled version is newer than the stored
// one, keeping progress on unchanged card ids.

/** Times tables, introduced 2, 10, 5 first, then the rest by difficulty. */
export const MUL_TABLE_ORDER = [2, 10, 5, 3, 4, 8, 6, 9, 11, 7, 12];
/** Within a table, easy and already-known multipliers come first. */
const MUL_FACTOR_ORDER = [1, 2, 10, 5, 3, 4, 8, 6, 9, 11, 7, 12];

export function multiplicationDeck(): DeckFile {
  const cards: DeckCard[] = [];
  const familyNames: Record<string, string> = {};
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

/**
 * Addition facts a + b with a, b in 1..10 (sums to 20), grouped by strategy,
 * each followed by the matching subtraction family (c − b where c = a + b).
 * A fact belongs to the first group whose rule it matches.
 */
export const ADD_GROUPS: { key: string; name: string; subName: string; test: (a: number, b: number) => boolean }[] = [
  { key: 'plus12', name: '+1 and +2', subName: '−1 and −2 (and partners)', test: (a, b) => Math.min(a, b) <= 2 },
  { key: 'doubles', name: 'Doubles', subName: 'Halves', test: (a, b) => a === b },
  { key: 'make10', name: 'Make ten', subName: 'Take from ten', test: (a, b) => a + b === 10 },
  { key: 'plus10', name: '+10', subName: '−10 and teen take-aways', test: (a, b) => Math.max(a, b) === 10 },
  { key: 'neardoubles', name: 'Near doubles', subName: 'Near-double take-aways', test: (a, b) => Math.abs(a - b) === 1 },
  { key: 'within10', name: 'Other sums to 10', subName: 'Other take-aways within 10', test: (a, b) => a + b < 10 },
  { key: 'plus9', name: '+9', subName: '−9 and partners', test: (a, b) => Math.max(a, b) === 9 },
  { key: 'bridge', name: 'Bridging ten', subName: 'Take-aways across ten', test: () => true },
];

export function addSubDeck(): DeckFile {
  const groups = new Map<string, [number, number][]>();
  for (let a = 1; a <= 10; a++)
    for (let b = 1; b <= 10; b++) {
      const g = ADD_GROUPS.find((g) => g.test(a, b))!;
      if (!groups.has(g.key)) groups.set(g.key, []);
      groups.get(g.key)!.push([a, b]);
    }
  const cards: DeckCard[] = [];
  const familyNames: Record<string, string> = {};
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

/** Built-in decks in default new-card priority order. */
export function builtInDecks(): DeckFile[] {
  return [multiplicationDeck(), addSubDeck()];
}
