import { describe, expect, it } from 'vitest';
import { validEvent } from '../src/core/backup';
import { validateDeck } from '../src/core/deck';
import { builtInDecks as coreBuiltInDecks } from '../src/core/defaultDecks';
import { replay } from '../src/core/scheduler';
import { familyId as coreFamilyId, formatFamilyKey as coreFormatFamilyKey, parseFamilyKey as coreParseFamilyKey } from '../src/core/sync';
// @ts-expect-error plain ESM helper without type declarations
import { PRESET_NAMES, builtInDecks, familyId, formatFamilyKey, generatePreset, newFamilyKey, parseFamilyKey } from '../scripts/preview-presets.mjs';

describe('preview-presets', () => {
  it('mirrors built-in decks from src/core/defaultDecks', () => {
    expect(builtInDecks()).toEqual(coreBuiltInDecks());
  });

  it('generates and hashes family keys compatibly with src/core/sync', async () => {
    const key = newFamilyKey();
    const formatted = formatFamilyKey(key);
    expect(formatted).toBe(coreFormatFamilyKey(key));
    expect(parseFamilyKey(formatted)).toBe(coreParseFamilyKey(formatted));
    expect(familyId(key)).toBe(await coreFamilyId(key));
  });

  it.each(PRESET_NAMES as string[])('generates valid decks, settings, and replayable events for "%s"', (name: string) => {
    const now = new Date('2026-12-12T02:00:00.000Z');
    const data = generatePreset(name, { now });

    expect(data.decks.map((d: unknown) => validateDeck(d))).toHaveLength(2);
    for (const ev of data.events) {
      expect(validEvent(ev)).toBe(true);
    }

    const state = replay(data.events, data.settings);
    expect(state.size).toBe(data.introducedCards);
  });
});
