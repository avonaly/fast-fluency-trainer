import { familyOrder } from './deck';
import type { StateMap } from './scheduler';
import type { Card, Settings } from './types';

export function isSuspended(card: Card, s: Pick<Settings, 'suspendedCards' | 'suspendedFamilies'>): boolean {
  return s.suspendedCards.includes(card.id) || s.suspendedFamilies.includes(card.family);
}

/** Fraction of a family's (non-suspended) cards whose stability ≥ threshold. */
export function familyProgress(cards: Card[], family: string, states: StateMap, settings: Settings): number {
  const fam = cards.filter((c) => c.family === family && !isSuspended(c, settings));
  if (fam.length === 0) return 1;
  const learned = fam.filter((c) => (states.get(c.id)?.stability ?? 0) >= settings.unlockStabilityDays).length;
  return learned / fam.length;
}

function byDeck(cards: Card[]): Map<string, Card[]> {
  const m = new Map<string, Card[]>();
  for (const c of cards) {
    if (!m.has(c.deckId)) m.set(c.deckId, []);
    m.get(c.deckId)!.push(c);
  }
  return m;
}

/**
 * Unlock the next family in each deck while the family before it meets the
 * threshold (default: 80% of its facts at stability ≥ 7 days). Returns the
 * new unlocked list (same array contents if nothing changed).
 */
export function computeUnlocks(cards: Card[], states: StateMap, settings: Settings): string[] {
  const unlocked = [...settings.unlockedFamilies];
  for (const deckCards of byDeck(cards).values()) {
    const fams = familyOrder(deckCards);
    if (fams.length && !fams.some((f) => unlocked.includes(f))) unlocked.push(fams[0]);
    for (let i = 1; i < fams.length; i++) {
      if (unlocked.includes(fams[i])) continue;
      const prev = fams[i - 1];
      if (!unlocked.includes(prev)) break;
      if (familyProgress(deckCards, prev, states, settings) >= settings.unlockFraction) unlocked.push(fams[i]);
      else break;
    }
  }
  return unlocked;
}

/** The parent's "unlock next family now": the first locked family of a deck. */
export function nextLockedFamily(cards: Card[], deckId: string, settings: Settings): string | null {
  const fams = familyOrder(cards.filter((c) => c.deckId === deckId));
  return fams.find((f) => !settings.unlockedFamilies.includes(f)) ?? null;
}
