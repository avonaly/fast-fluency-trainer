// Pure edits of a family's settings and custom decks, made away from a device
// (by the MCP server). Each edit returns the new settings with a settings
// clock stamped by stampClock, exactly as a parent's change on a device is,
// so the sync merge rules carry it to every device. Nothing here touches the
// review log: answers and resets are only ever recorded by a device.

import { deckCards, familyOrder, settingsAfterImport, validateDeck } from './deck';
import { builtInDecks } from './defaultDecks';
import { stampClock, type SettingsClock } from './sync';
import { DEFAULT_DECK_SETTINGS, type DeckFile, type DeckSettings, type Settings } from './types';

export class EditError extends Error {}

export interface FamilyDoc {
  settings: Settings;
  clock: SettingsClock;
}

export interface EditResult extends FamilyDoc {
  /** Settings fields whose value changed. */
  changed: (keyof Settings)[];
}

export const BUILT_IN_DECK_IDS: readonly string[] = builtInDecks().map((d) => d.deckId);

/** Settings a remote editor may change, with their allowed ranges. */
export const EDITABLE_NUMBERS = {
  newPerDay: { min: 0, max: 20, integer: true },
  maxReviewsPerSession: { min: 5, max: 200, integer: true },
  maxMinutesPerSession: { min: 1, max: 60, integer: true },
  maxMissesPerCardPerSession: { min: 1, max: 10, integer: true },
  unlockFraction: { min: 0.5, max: 1, integer: false },
  unlockStabilityDays: { min: 1, max: 60, integer: true },
} as const;
export type EditableNumber = keyof typeof EDITABLE_NUMBERS;

export const DECK_NUMBERS = {
  fastMs: { min: 500, max: 30_000 },
  slowMs: { min: 1000, max: 60_000 },
  lapseMs: { min: 1500, max: 60_000 },
  perExtraDigitMs: { min: 0, max: 5000 },
} as const;

/**
 * Speed thresholds must rise: fastMs < slowMs < lapseMs (lapseMs may be unset).
 * Shared by remote edits and the parent view on a device.
 */
export function deckThresholdProblem(ds: Pick<DeckSettings, 'fastMs' | 'slowMs' | 'lapseMs'>): 'fast-slow' | 'slow-lapse' | null {
  if (ds.fastMs >= ds.slowMs) return 'fast-slow';
  if (ds.lapseMs !== undefined && ds.slowMs >= ds.lapseMs) return 'slow-lapse';
  return null;
}

export interface SettingsPatch {
  numbers?: Partial<Record<EditableNumber, number>>;
  deckOrder?: string[];
  decks?: Record<string, Partial<DeckSettings>>;
}

function finish(doc: FamilyDoc, after: Settings, now: Date): EditResult {
  const clock = stampClock(doc.clock, doc.settings, after, now.toISOString());
  const changed = (Object.keys(after) as (keyof Settings)[]).filter((k) => clock[k] !== doc.clock[k]);
  return { settings: after, clock, changed };
}

function checkNumber(name: string, v: unknown, r: { min: number; max: number; integer?: boolean }): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) throw new EditError(`${name} must be a number.`);
  if (r.integer && !Number.isInteger(v)) throw new EditError(`${name} must be a whole number.`);
  if (v < r.min || v > r.max) throw new EditError(`${name} must be between ${r.min} and ${r.max}.`);
  return v;
}

/** Change plain settings, the deck order and per-deck settings. */
export function updateSettings(doc: FamilyDoc, decks: DeckFile[], patch: SettingsPatch, now: Date): EditResult {
  const s: Settings = structuredClone(doc.settings);
  const deckIds = new Set(decks.map((d) => d.deckId));
  for (const [k, v] of Object.entries(patch.numbers ?? {})) {
    const range = EDITABLE_NUMBERS[k as EditableNumber];
    if (!range) throw new EditError(`${k} cannot be changed here.`);
    (s as unknown as Record<string, number>)[k] = checkNumber(k, v, range);
  }
  if (patch.deckOrder) {
    const order = patch.deckOrder;
    if (!Array.isArray(order) || order.some((d) => typeof d !== 'string')) throw new EditError('deckOrder must be a list of deck ids.');
    const unknown = order.filter((d) => !deckIds.has(d));
    if (unknown.length) throw new EditError(`Unknown deck: ${unknown.join(', ')}.`);
    if (new Set(order).size !== order.length) throw new EditError('deckOrder lists a deck twice.');
    // Decks not named keep their relative order after the named ones.
    s.deckOrder = [...order, ...s.deckOrder.filter((d) => !order.includes(d))];
  }
  for (const [deckId, p] of Object.entries(patch.decks ?? {})) {
    if (!deckIds.has(deckId)) throw new EditError(`Unknown deck: ${deckId}.`);
    const ds: DeckSettings = { ...(s.decks[deckId] ?? DEFAULT_DECK_SETTINGS) };
    for (const [k, v] of Object.entries(p ?? {})) {
      if (k === 'enabled') {
        if (typeof v !== 'boolean') throw new EditError('enabled must be true or false.');
        ds.enabled = v;
      } else if (k in DECK_NUMBERS) {
        ds[k as keyof typeof DECK_NUMBERS] = Math.round(checkNumber(`${deckId}.${k}`, v, DECK_NUMBERS[k as keyof typeof DECK_NUMBERS]));
      } else throw new EditError(`${k} is not a deck setting.`);
    }
    const problem = deckThresholdProblem(ds);
    if (problem === 'fast-slow') throw new EditError(`${deckId}: fastMs must be less than slowMs.`);
    if (problem === 'slow-lapse') throw new EditError(`${deckId}: slowMs must be less than lapseMs.`);
    s.decks = { ...s.decks, [deckId]: ds };
  }
  return finish(doc, s, now);
}

function allFamilies(decks: DeckFile[]): Set<string> {
  return new Set(decks.flatMap((d) => d.cards.map((c) => c.family)));
}

/** Unlock families now (as the parent view's "unlock next family" does). */
export function unlockFamilies(doc: FamilyDoc, decks: DeckFile[], families: string[], now: Date): EditResult {
  const known = allFamilies(decks);
  const unknown = families.filter((f) => !known.has(f));
  if (unknown.length) throw new EditError(`Unknown family: ${unknown.join(', ')}.`);
  const unlocked = [...doc.settings.unlockedFamilies];
  for (const f of families) if (!unlocked.includes(f)) unlocked.push(f);
  return finish(doc, { ...doc.settings, unlockedFamilies: unlocked }, now);
}

/** Suspend or unsuspend facts (card ids) and whole families. */
export function setSuspended(
  doc: FamilyDoc,
  decks: DeckFile[],
  target: { cards?: string[]; families?: string[] },
  suspended: boolean,
  now: Date,
): EditResult {
  const cardIds = new Set(decks.flatMap((d) => d.cards.map((c) => c.id)));
  const fams = allFamilies(decks);
  const badCards = (target.cards ?? []).filter((c) => !cardIds.has(c));
  const badFams = (target.families ?? []).filter((f) => !fams.has(f));
  if (badCards.length) throw new EditError(`Unknown card: ${badCards.join(', ')}.`);
  if (badFams.length) throw new EditError(`Unknown family: ${badFams.join(', ')}.`);
  const apply = (list: string[], ids: string[] = []) => {
    const set = new Set(list);
    for (const id of ids) {
      if (suspended) set.add(id);
      else set.delete(id);
    }
    return [...set];
  };
  return finish(
    doc,
    {
      ...doc.settings,
      suspendedCards: apply(doc.settings.suspendedCards, target.cards),
      suspendedFamilies: apply(doc.settings.suspendedFamilies, target.families),
    },
    now,
  );
}

export interface DeckPutResult extends EditResult {
  deck: DeckFile;
  created: boolean;
  /** Card ids in the previous version that the new one no longer has. */
  removedCardIds: string[];
}

/**
 * Add a custom deck, or replace one. The version is set to one more than the
 * stored copy's, so the new deck wins the per-deck merge on every device.
 * Built-in decks can't be replaced: the app ships them and their card ids
 * key the child's progress.
 */
export function putCustomDeck(doc: FamilyDoc, decks: DeckFile[], raw: unknown, now: Date): DeckPutResult {
  const parsed = validateDeck(raw);
  if (BUILT_IN_DECK_IDS.includes(parsed.deckId)) throw new EditError(`"${parsed.deckId}" is a built-in deck and can't be changed. Use another deckId.`);
  const ids = new Set(parsed.cards.map((c) => c.id));
  for (const d of decks)
    if (d.deckId !== parsed.deckId) {
      const clash = d.cards.find((c) => ids.has(c.id));
      if (clash) throw new EditError(`Card id "${clash.id}" is already used by deck "${d.deckId}". Card ids must be unique across decks.`);
    }
  for (const c of parsed.cards)
    if (c.partner && !ids.has(c.partner)) throw new EditError(`Card "${c.id}" names partner "${c.partner}", which is not in the deck.`);
  const prev = decks.find((d) => d.deckId === parsed.deckId);
  const deck: DeckFile = { ...parsed, version: prev ? Math.max(prev.version + 1, parsed.version) : parsed.version, updatedAt: now.toISOString() };
  const removedCardIds = prev ? prev.cards.map((c) => c.id).filter((id) => !ids.has(id)) : [];
  const r = finish(doc, settingsAfterImport(doc.settings, deck), now);
  return { ...r, deck, created: !prev, removedCardIds };
}

/** Families of every deck, in introduction order, for listings. */
export function deckFamilies(deck: DeckFile): string[] {
  return familyOrder(deckCards(deck));
}
