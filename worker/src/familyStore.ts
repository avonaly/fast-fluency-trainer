// Reads a family's synced data from D1 and writes remote edits back, for the
// MCP tools. Writes go through the same rules as /api/sync: settings carry a
// per-field clock (merged last-writer-wins on every device), decks win by
// (version, updatedAt). The events table is only ever read here.
import { builtInDecks } from '../../src/core/defaultDecks';
import type { FamilyDoc } from '../../src/core/edits';
import { mergeDecks, mergeSettings, newerDeck } from '../../src/core/sync';
import { defaultSettings, type DeckFile, type ReviewEvent } from '../../src/core/types';
import type { Db } from './handler';

export class NoFamilyData extends Error {}

export async function familyExists(db: Db, fid: string): Promise<boolean> {
  return !!(await db.prepare('SELECT id FROM families WHERE id = ?').bind(fid).first());
}

async function settingsRow(db: Db, fid: string): Promise<string | null> {
  const r = await db.prepare("SELECT body FROM docs WHERE family_id = ? AND kind = 'settings'").bind(fid).first<{ body: string }>();
  return r?.body ?? null;
}

export async function loadDoc(db: Db, fid: string): Promise<FamilyDoc> {
  const body = await settingsRow(db, fid);
  if (!body) throw new NoFamilyData('This family has no settings on the server yet. Open the app on a device with sync turned on, then try again.');
  const d = JSON.parse(body) as FamilyDoc;
  return { settings: { ...defaultSettings(), ...d.settings }, clock: d.clock ?? {} };
}

/** Stored decks, plus the built-in decks every device has. */
export async function loadDecks(db: Db, fid: string): Promise<DeckFile[]> {
  const rows = await db.prepare("SELECT body FROM docs WHERE family_id = ? AND kind LIKE 'deck:%'").bind(fid).all<{ body: string }>();
  return mergeDecks(builtInDecks(), rows.results.map((r) => JSON.parse(r.body) as DeckFile));
}

export async function loadEvents(db: Db, fid: string): Promise<ReviewEvent[]> {
  const rows = await db.prepare('SELECT body FROM events WHERE family_id = ? ORDER BY seq').bind(fid).all<{ body: string }>();
  return rows.results.map((r) => JSON.parse(r.body) as ReviewEvent);
}

const changes = (r: unknown): number => {
  const x = r as { changes?: number; meta?: { changes?: number } } | null;
  return Number(x?.meta?.changes ?? x?.changes ?? 0);
};

/**
 * Read the settings, apply `edit`, and write the result back if nobody wrote
 * in between (compare-and-swap on the stored document). The result is merged
 * with the stored copy by the sync rules, so a concurrent device change to
 * another field is never lost. Retries a few times on contention.
 */
export async function editSettings<R extends FamilyDoc>(
  db: Db,
  fid: string,
  edit: (doc: FamilyDoc, decks: DeckFile[]) => R,
  extra?: (r: R) => Promise<{ kind: string; body: string } | null>,
): Promise<R> {
  for (let attempt = 0; attempt < 5; attempt++) {
    const before = await settingsRow(db, fid);
    const doc = await loadDoc(db, fid);
    const decks = await loadDecks(db, fid);
    const r = edit(doc, decks);
    const merged = mergeSettings(doc.settings, doc.clock, r.settings, r.clock);
    const body = JSON.stringify(merged);
    if (body !== before) {
      const res = await db
        .prepare("UPDATE docs SET body = ? WHERE family_id = ? AND kind = 'settings' AND body = ?")
        .bind(body, fid, before)
        .run();
      if (changes(res) !== 1) continue; // someone synced in between: start again
    }
    const doc2 = extra ? await extra(r) : null;
    if (doc2) await db.prepare('INSERT OR REPLACE INTO docs (family_id, kind, body) VALUES (?, ?, ?)').bind(fid, doc2.kind, doc2.body).run();
    return { ...r, settings: merged.settings, clock: merged.clock };
  }
  throw new Error('The family’s settings are changing too often right now. Try again in a moment.');
}

/** The deck document to store, unless the stored copy is already newer. */
export async function deckWrite(db: Db, fid: string, deck: DeckFile): Promise<{ kind: string; body: string } | null> {
  const r = await db.prepare('SELECT body FROM docs WHERE family_id = ? AND kind = ?').bind(fid, `deck:${deck.deckId}`).first<{ body: string }>();
  const have = r ? (JSON.parse(r.body) as DeckFile) : null;
  if (have && newerDeck(have, deck) === have) return null;
  return { kind: `deck:${deck.deckId}`, body: JSON.stringify(deck) };
}
