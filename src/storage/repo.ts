import type { DeckFile, ReviewEvent, Settings } from '../core/types';

/**
 * Storage interface. The app talks only to this, so a sync-capable
 * implementation (e.g. one that also pushes events to a tiny backend and
 * merges by event id) can replace it without touching anything else.
 */
export interface Repo {
  getDecks(): Promise<DeckFile[]>;
  putDeck(deck: DeckFile): Promise<void>;
  deleteDeck(deckId: string): Promise<void>;
  getEvents(): Promise<ReviewEvent[]>;
  /** Append-only. Events with an id already stored are ignored. */
  appendEvents(events: ReviewEvent[]): Promise<void>;
  getSettings(): Promise<Settings | undefined>;
  putSettings(s: Settings): Promise<void>;
  getMeta<T>(key: string): Promise<T | undefined>;
  putMeta(key: string, value: unknown): Promise<void>;
  /** Replace decks, settings and events in one transaction (backup restore). */
  replaceAll(decks: DeckFile[], settings: Settings, events: ReviewEvent[]): Promise<void>;
}
