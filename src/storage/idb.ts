import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { DeckFile, ReviewEvent, Settings } from '../core/types';
import type { Repo } from './repo';

interface Schema extends DBSchema {
  decks: { key: string; value: DeckFile };
  events: { key: string; value: ReviewEvent; indexes: { ts: string } };
  kv: { key: string; value: unknown };
}

const SETTINGS_KEY = 'settings';

export class IdbRepo implements Repo {
  private constructor(private db: IDBPDatabase<Schema>) {}

  static async open(name = 'fluency'): Promise<IdbRepo> {
    const db = await openDB<Schema>(name, 1, {
      upgrade(db) {
        db.createObjectStore('decks', { keyPath: 'deckId' });
        const ev = db.createObjectStore('events', { keyPath: 'id' });
        ev.createIndex('ts', 'ts');
        db.createObjectStore('kv');
      },
    });
    return new IdbRepo(db);
  }

  close(): void {
    this.db.close();
  }

  getDecks(): Promise<DeckFile[]> {
    return this.db.getAll('decks');
  }
  async putDeck(deck: DeckFile): Promise<void> {
    await this.db.put('decks', deck);
  }
  async deleteDeck(deckId: string): Promise<void> {
    await this.db.delete('decks', deckId);
  }
  getEvents(): Promise<ReviewEvent[]> {
    return this.db.getAllFromIndex('events', 'ts');
  }
  async appendEvents(events: ReviewEvent[]): Promise<void> {
    const tx = this.db.transaction('events', 'readwrite');
    for (const e of events) {
      // add() rather than put(): an existing event is never overwritten.
      if (!(await tx.store.getKey(e.id))) await tx.store.add(e);
    }
    await tx.done;
  }
  async getSettings(): Promise<Settings | undefined> {
    return (await this.db.get('kv', SETTINGS_KEY)) as Settings | undefined;
  }
  async putSettings(s: Settings): Promise<void> {
    await this.db.put('kv', s, SETTINGS_KEY);
  }
  async getMeta<T>(key: string): Promise<T | undefined> {
    return (await this.db.get('kv', `meta:${key}`)) as T | undefined;
  }
  async putMeta(key: string, value: unknown): Promise<void> {
    await this.db.put('kv', value, `meta:${key}`);
  }
  async replaceAll(decks: DeckFile[], settings: Settings, events: ReviewEvent[]): Promise<void> {
    const tx = this.db.transaction(['decks', 'events', 'kv'], 'readwrite');
    await tx.objectStore('decks').clear();
    await tx.objectStore('events').clear();
    for (const d of decks) await tx.objectStore('decks').put(d);
    for (const e of events) await tx.objectStore('events').put(e);
    await tx.objectStore('kv').put(settings, SETTINGS_KEY);
    await tx.done;
  }
}
