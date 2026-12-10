import { validateDeck } from './deck';
import { defaultSettings, type DeckFile, type ReviewEvent, type Settings } from './types';

export const BACKUP_SCHEMA = 1;
export const BACKUP_APP = 'fast-fluency-trainer';

export interface Backup {
  app: typeof BACKUP_APP;
  schema: number;
  exportedAt: string;
  appVersion: string;
  decks: DeckFile[];
  settings: Settings;
  events: ReviewEvent[];
}

export function makeBackup(
  decks: DeckFile[],
  settings: Settings,
  events: ReviewEvent[],
  now: Date,
  appVersion: string,
): Backup {
  return {
    app: BACKUP_APP,
    schema: BACKUP_SCHEMA,
    exportedAt: now.toISOString(),
    appVersion,
    decks,
    settings,
    events,
  };
}

export class BackupError extends Error {}

export function validEvent(e: unknown): e is ReviewEvent {
  if (!e || typeof e !== 'object') return false;
  const x = e as Record<string, unknown>;
  if (typeof x.id !== 'string' || typeof x.cardId !== 'string' || typeof x.ts !== 'string') return false;
  if (Number.isNaN(Date.parse(x.ts))) return false;
  if (x.kind === 'reset') return true;
  return (
    x.kind === 'review' &&
    typeof x.correct === 'boolean' &&
    typeof x.latencyMs === 'number' &&
    typeof x.graded === 'boolean' &&
    [1, 2, 3, 4].includes(x.rating as number)
  );
}

/** Validate an untrusted backup file. */
export function parseBackup(raw: unknown): Backup {
  if (!raw || typeof raw !== 'object') throw new BackupError('Not a backup file.');
  const b = raw as Record<string, unknown>;
  if (b.app !== BACKUP_APP) throw new BackupError('This file is not a backup from this app.');
  if (typeof b.schema !== 'number' || b.schema > BACKUP_SCHEMA)
    throw new BackupError('This backup was made by a newer version of the app. Update the app first.');
  if (!Array.isArray(b.decks) || !Array.isArray(b.events)) throw new BackupError('Backup is missing decks or events.');
  const decks = b.decks.map((d) => validateDeck(d));
  const bad = b.events.findIndex((e) => !validEvent(e));
  if (bad >= 0) throw new BackupError(`Backup event #${bad + 1} is malformed.`);
  const settings: Settings = { ...defaultSettings(), ...(b.settings as Partial<Settings>) };
  return {
    app: BACKUP_APP,
    schema: b.schema,
    exportedAt: String(b.exportedAt ?? ''),
    appVersion: String(b.appVersion ?? ''),
    decks,
    settings,
    events: b.events as ReviewEvent[],
  };
}

/** Sync-ready merge: set union of events by id. */
export function mergeEvents(a: ReviewEvent[], b: ReviewEvent[]): ReviewEvent[] {
  const m = new Map<string, ReviewEvent>();
  for (const e of a) m.set(e.id, e);
  for (const e of b) if (!m.has(e.id)) m.set(e.id, e);
  return [...m.values()];
}
