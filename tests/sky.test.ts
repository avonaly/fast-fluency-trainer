import { describe, expect, it } from 'vitest';
import { starPoints } from '../src/ui/Sky';
import { completeFamilies, markCelebrated, pendingCelebrations, skyFamilies, skyName, starLevel } from '../src/ui/SkyHome';
import { layoutSky } from '../src/ui/starMap';
import { defaultSettings } from '../src/core/types';
import { deckCards } from '../src/core/deck';
import { addSubDeck, multiplicationDeck } from '../src/core/defaultDecks';

describe('night sky drawing helpers', () => {
  it('draws a five-pointed star', () => {
    expect(starPoints(0, 0, 10).split(' ')).toHaveLength(10);
  });

  it('names constellations in a child’s words', () => {
    const mul = multiplicationDeck();
    const addsub = addSubDeck();
    expect(skyName(mul, 'mul-7')).toBe('The 7s');
    expect(skyName(addsub, 'add-doubles')).toBe('Doubles');
    expect(skyName(addsub, 'sub-plus12')).toBe('−1 and −2');
    expect(skyName(undefined, 'custom-x')).toBe('custom-x');
  });

  it('maps learning states to star brightness', () => {
    expect(['locked', 'new', 'learning', 'suspended', 'learned', 'mastered'].map((s) => starLevel(s as never))).toEqual([0, 1, 2, 2, 3, 4]);
  });
});

describe('the home star map', () => {
  const decks = [multiplicationDeck(), addSubDeck()];
  const cards = decks.flatMap((d) => deckCards(d));
  const settings = { ...defaultSettings(), deckOrder: ['mul', 'addsub'] };

  it('interleaves the decks’ families by rank and keeps every card', () => {
    const fams = skyFamilies({ cards, decks, settings } as never);
    expect(fams.slice(0, 4).map((f) => f.deck.deckId)).toEqual(['mul', 'addsub', 'mul', 'addsub']);
    expect(fams.reduce((n, f) => n + f.cardIds.length, 0)).toBe(cards.length);
    expect(new Set(fams.map((f) => f.family)).size).toBe(fams.length);
  });

  it('leaves a disabled deck out of the sky', () => {
    const off = { ...settings, decks: { ...settings.decks, addsub: { ...settings.decks.addsub, enabled: false } } };
    const fams = skyFamilies({ cards, decks, settings: off } as never);
    expect(fams.every((f) => f.deck.deckId === 'mul')).toBe(true);
  });

  it('joins a family’s lines only when every star is known', () => {
    const g = layoutSky([{ family: 'a', cardIds: ['a1', 'a2', 'a3'] }, { family: 'b', cardIds: ['b1', 'b2'] }]);
    const st: Record<string, string> = { a1: 'learned', a2: 'mastered', a3: 'suspended', b1: 'learned', b2: 'learning' };
    expect([...completeFamilies(g, (id) => st[id] as never)]).toEqual(['a']);
  });

  it('celebrates a newly finished family once, and never a backlog on first run', () => {
    const mem = new Map<string, string>();
    const store = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v) };
    expect(pendingCelebrations(new Set(['a', 'b']), store)).toEqual([]);
    expect(pendingCelebrations(new Set(['a', 'b', 'c']), store)).toEqual(['c']);
    markCelebrated('c', store);
    expect(pendingCelebrations(new Set(['a', 'b', 'c']), store)).toEqual([]);
  });
});
