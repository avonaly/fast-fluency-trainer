import { DEFAULT_DECK_SETTINGS, type Card, type DeckFile, type Settings } from './types';

export class DeckError extends Error {}

/** Validate an untrusted deck JSON object. Throws DeckError with a readable message. */
export function validateDeck(raw: unknown): DeckFile {
  if (!raw || typeof raw !== 'object') throw new DeckError('Deck must be a JSON object.');
  const d = raw as Record<string, unknown>;
  if (typeof d.deckId !== 'string' || !/^[A-Za-z0-9_-]+$/.test(d.deckId))
    throw new DeckError('deckId must be a non-empty string of letters, digits, - or _.');
  if (typeof d.name !== 'string' || !d.name) throw new DeckError('name must be a non-empty string.');
  if (typeof d.version !== 'number') throw new DeckError('version must be a number.');
  if (!Array.isArray(d.cards) || d.cards.length === 0) throw new DeckError('cards must be a non-empty array.');
  const seen = new Set<string>();
  const cards = d.cards.map((c: unknown, i: number) => {
    const x = c as Record<string, unknown>;
    const where = `cards[${i}]`;
    if (!x || typeof x !== 'object') throw new DeckError(`${where} must be an object.`);
    if (typeof x.id !== 'string' || !x.id) throw new DeckError(`${where}.id must be a non-empty string.`);
    if (seen.has(x.id)) throw new DeckError(`Duplicate card id "${x.id}".`);
    seen.add(x.id);
    if (typeof x.prompt !== 'string' || !x.prompt) throw new DeckError(`${where}.prompt must be a non-empty string.`);
    if (typeof x.answer !== 'number' || !Number.isInteger(x.answer) || x.answer < 0 || x.answer > 99999)
      throw new DeckError(`${where}.answer must be a non-negative integer.`);
    if (typeof x.family !== 'string' || !x.family) throw new DeckError(`${where}.family must be a non-empty string.`);
    if (typeof x.order !== 'number' || !Number.isFinite(x.order)) throw new DeckError(`${where}.order must be a number.`);
    if (x.partner !== undefined && typeof x.partner !== 'string') throw new DeckError(`${where}.partner must be a string.`);
    return {
      id: x.id,
      prompt: x.prompt,
      answer: x.answer,
      family: x.family,
      order: x.order,
      ...(x.partner ? { partner: x.partner as string } : {}),
    };
  });
  const out: DeckFile = { deckId: d.deckId, name: d.name, version: d.version, cards };
  if (d.familyNames && typeof d.familyNames === 'object') out.familyNames = d.familyNames as Record<string, string>;
  if (typeof d.updatedAt === 'string') out.updatedAt = d.updatedAt;
  return out;
}

export function deckCards(deck: DeckFile): Card[] {
  return deck.cards.map((c) => ({ ...c, deckId: deck.deckId }));
}

/** Families of a deck in introduction order (by lowest card order). */
export function familyOrder(cards: Card[]): string[] {
  const min = new Map<string, number>();
  for (const c of cards) min.set(c.family, Math.min(min.get(c.family) ?? Infinity, c.order));
  return [...min.entries()].sort((a, b) => a[1] - b[1] || (a[0] < b[0] ? -1 : 1)).map(([f]) => f);
}

/**
 * Settings changes needed after a deck is added or updated. Progress needs no
 * change at all: it lives in the review log keyed by card id, so cards whose
 * ids are unchanged keep their history automatically.
 */
export function settingsAfterImport(settings: Settings, deck: DeckFile): Settings {
  const s: Settings = structuredClone(settings);
  if (!s.deckOrder.includes(deck.deckId)) s.deckOrder.push(deck.deckId);
  if (!s.decks[deck.deckId]) {
    const existing = Object.values(s.decks);
    const perExtraDigitMs =
      existing.length > 0 && existing.every((d) => d.perExtraDigitMs === existing[0].perExtraDigitMs)
        ? existing[0].perExtraDigitMs
        : DEFAULT_DECK_SETTINGS.perExtraDigitMs;
    s.decks[deck.deckId] = { ...DEFAULT_DECK_SETTINGS, perExtraDigitMs };
  }
  const fams = familyOrder(deckCards(deck));
  if (fams.length && !fams.some((f) => s.unlockedFamilies.includes(f))) s.unlockedFamilies.push(fams[0]);
  return s;
}
