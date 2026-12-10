// Pure merge rules shared by the app and the sync server.
//
// - Review events: set union by id (see mergeEvents in backup.ts).
// - Settings: last-writer-wins per field, each field with its own timestamp,
//   so a parent changing "new per day" and the child's device unlocking a
//   family never overwrite each other.
// - Decks: last-writer-wins per deckId by (version, updatedAt).
// Every tie is broken deterministically, so all devices converge.

import type { DeckFile, ReviewEvent, Settings } from './types';

/** ISO timestamp of the last change of each settings field. Missing = never changed. */
export type SettingsClock = Partial<Record<keyof Settings, string>>;

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Stamp `ts` on every field that differs between `before` and `after`. */
export function stampClock(clock: SettingsClock, before: Settings, after: Settings, ts: string): SettingsClock {
  const out: SettingsClock = { ...clock };
  for (const k of Object.keys(after) as (keyof Settings)[]) if (!same(before[k], after[k])) out[k] = ts;
  return out;
}

/** Stamp every field (e.g. after restoring a backup, so it wins). */
export function stampAll(settings: Settings, ts: string): SettingsClock {
  const out: SettingsClock = {};
  for (const k of Object.keys(settings) as (keyof Settings)[]) out[k] = ts;
  return out;
}

export function mergeSettings(
  a: Settings,
  ac: SettingsClock,
  b: Settings,
  bc: SettingsClock,
): { settings: Settings; clock: SettingsClock } {
  const settings = { ...a } as Record<string, unknown>;
  const clock: SettingsClock = { ...ac };
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]) as Set<keyof Settings>;
  for (const k of keys) {
    if (!(k in b)) continue;
    if (!(k in a)) {
      settings[k] = b[k];
      if (bc[k]) clock[k] = bc[k];
      continue;
    }
    const ta = ac[k] ?? '';
    const tb = bc[k] ?? '';
    const bWins = tb > ta || (tb === ta && JSON.stringify(b[k]) > JSON.stringify(a[k]));
    if (bWins) {
      settings[k] = b[k];
      if (tb) clock[k] = tb;
    }
  }
  return { settings: settings as unknown as Settings, clock };
}

/** Which of two copies of the same deck wins. */
export function newerDeck(a: DeckFile, b: DeckFile): DeckFile {
  if (a.version !== b.version) return a.version > b.version ? a : b;
  const ua = a.updatedAt ?? '';
  const ub = b.updatedAt ?? '';
  if (ua !== ub) return ua > ub ? a : b;
  return JSON.stringify(a) >= JSON.stringify(b) ? a : b;
}

export function mergeDecks(a: DeckFile[], b: DeckFile[]): DeckFile[] {
  const m = new Map<string, DeckFile>();
  for (const d of a) m.set(d.deckId, d);
  for (const d of b) {
    const have = m.get(d.deckId);
    m.set(d.deckId, have ? newerDeck(have, d) : d);
  }
  return [...m.values()];
}

// ---- Family key -------------------------------------------------------

const B32 = 'abcdefghijklmnopqrstuvwxyz234567';
/** 128 random bits as 26 base32 characters. */
export const KEY_LENGTH = 26;

export function newFamilyKey(random: (n: number) => Uint8Array = (n) => crypto.getRandomValues(new Uint8Array(n))): string {
  const bytes = random(17); // 136 bits; we use 130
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

export function isFamilyKey(k: string): boolean {
  return k.length === KEY_LENGTH && [...k].every((ch) => B32.includes(ch));
}

/** Accept a pasted link (…#join=KEY), a grouped code (abcd-efgh-…) or a bare key. */
export function parseFamilyKey(input: string): string | null {
  const m = /#join=([A-Za-z2-7 -]+)/.exec(input);
  const raw = (m ? m[1] : input).toLowerCase().replace(/[\s-]/g, '');
  return isFamilyKey(raw) ? raw : null;
}

/** "abcd-efgh-…" for reading aloud or typing. */
export function formatFamilyKey(k: string): string {
  return k.match(/.{1,4}/g)!.join('-');
}

export async function familyId(key: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`fluency-family:${key}`));
  return [...new Uint8Array(digest)].map((x) => x.toString(16).padStart(2, '0')).join('');
}

// ---- Wire format --------------------------------------------------------

export interface SyncRequest {
  cursor: number;
  events: ReviewEvent[];
  settings?: Settings;
  settingsClock?: SettingsClock;
  decks?: DeckFile[];
  /** Create the family if it does not exist (first device only). */
  create?: boolean;
}

export interface SyncResponse {
  events: ReviewEvent[];
  cursor: number;
  hasMore: boolean;
  settings: Settings | null;
  settingsClock: SettingsClock;
  decks: DeckFile[];
}

export const MAX_PUSH_EVENTS = 2000;
export const MAX_PULL_EVENTS = 5000;
export const MAX_BODY_BYTES = 2 * 1024 * 1024;
