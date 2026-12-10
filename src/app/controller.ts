import { makeBackup, parseBackup, type Backup } from '../core/backup';
import { deckCards, settingsAfterImport, validateDeck } from '../core/deck';
import { builtInDecks } from '../core/defaultDecks';
import { planSession, type Plan } from '../core/plan';
import { applyEvent, makeAnswerEvent, makeScheduler, replay, type StateMap } from '../core/scheduler';
import { StudySession, type Attempt } from '../core/session';
import { computeUnlocks, nextLockedFamily } from '../core/unlock';
import {
  DEFAULT_DECK_SETTINGS,
  defaultSettings,
  type AnswerEvent,
  type Card,
  type DeckFile,
  type ReviewEvent,
  type Settings,
} from '../core/types';
import type { Repo } from '../storage/repo';

export interface Env {
  now: () => Date;
  uuid: () => string;
  rng?: () => number;
  appVersion: string;
}

/**
 * Glue between the pure core and storage. Holds the in-memory copy of decks,
 * settings, the review log and derived card state.
 */
export class Controller {
  decks: DeckFile[] = [];
  cards: Card[] = [];
  settings: Settings = defaultSettings();
  events: ReviewEvent[] = [];
  states: StateMap = new Map();
  deviceId = '';
  session: StudySession | null = null;
  lastPlan: Plan | null = null;
  private listeners = new Set<() => void>();

  constructor(
    private repo: Repo,
    private env: Env,
  ) {}

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  private emit(): void {
    for (const fn of this.listeners) fn();
  }

  async init(): Promise<void> {
    this.deviceId = (await this.repo.getMeta<string>('deviceId')) ?? '';
    if (!this.deviceId) {
      this.deviceId = this.env.uuid();
      await this.repo.putMeta('deviceId', this.deviceId);
    }
    const stored = await this.repo.getSettings();
    this.settings = { ...defaultSettings(), ...stored };
    this.decks = await this.repo.getDecks();
    // Seed or upgrade the built-in decks.
    for (const d of builtInDecks()) {
      const have = this.decks.find((x) => x.deckId === d.deckId);
      if (!have || have.version < d.version) await this.saveDeck(d, false);
    }
    if (!stored) await this.repo.putSettings(this.settings);
    this.events = await this.repo.getEvents();
    this.rebuild();
    await this.refreshUnlocks();
    this.emit();
  }

  /** Re-derive cards and card state from decks and the review log. */
  private rebuild(): void {
    this.decks.sort((a, b) => {
      const o = this.settings.deckOrder;
      return (o.indexOf(a.deckId) + 1 || 999) - (o.indexOf(b.deckId) + 1 || 999);
    });
    this.cards = this.decks.flatMap(deckCards);
    this.states = replay(this.events, this.settings);
  }

  private async saveDeck(deck: DeckFile, emit = true): Promise<void> {
    await this.repo.putDeck(deck);
    this.decks = [...this.decks.filter((d) => d.deckId !== deck.deckId), deck];
    this.settings = settingsAfterImport(this.settings, deck);
    await this.repo.putSettings(this.settings);
    if (emit) {
      this.rebuild();
      this.emit();
    }
  }

  private async refreshUnlocks(): Promise<void> {
    const u = computeUnlocks(this.cards, this.states, this.settings);
    if (u.length !== this.settings.unlockedFamilies.length) {
      this.settings = { ...this.settings, unlockedFamilies: u };
      await this.repo.putSettings(this.settings);
    }
  }

  // ---- Study ---------------------------------------------------------

  plan(): Plan {
    return planSession(this.cards, this.states, this.settings, this.env.now());
  }

  startSession(clock: () => number = () => this.env.now().getTime()): StudySession {
    const plan = this.plan();
    this.lastPlan = plan;
    this.session = new StudySession(
      plan.queue,
      {
        maxAttempts: this.settings.maxReviewsPerSession,
        maxActiveMs: this.settings.maxMinutesPerSession * 60_000,
        maxMissesPerCard: this.settings.maxMissesPerCardPerSession,
        requeueMin: 3,
        requeueMax: 5,
      },
      clock,
      this.env.rng,
    );
    this.emit();
    return this.session;
  }

  /** Grade the current card, log the event, update state. */
  async answer(given: number): Promise<{ attempt: Attempt; event: AnswerEvent }> {
    const s = this.session;
    if (!s || !s.current) throw new Error('No card showing');
    const attempt = s.answer(given);
    const event = makeAnswerEvent({
      card: attempt.card,
      state: this.states.get(attempt.card.id),
      given,
      latencyMs: attempt.latencyMs,
      now: this.env.now(),
      settings: this.settings,
      deckSettings: this.settings.decks[attempt.card.deckId] ?? DEFAULT_DECK_SETTINGS,
      deviceId: this.deviceId,
      id: this.env.uuid(),
    });
    await this.repo.appendEvents([event]);
    this.events.push(event);
    applyEvent(this.states, event, makeScheduler(this.settings));
    this.emit();
    return { attempt, event };
  }

  async endSession(): Promise<void> {
    this.session = null;
    await this.refreshUnlocks();
    this.emit();
  }

  // ---- Parent controls ---------------------------------------------

  async updateSettings(patch: Partial<Settings>): Promise<void> {
    const old = this.settings;
    this.settings = { ...old, ...patch };
    await this.repo.putSettings(this.settings);
    if (old.requestRetention !== this.settings.requestRetention || old.maximumInterval !== this.settings.maximumInterval)
      this.states = replay(this.events, this.settings);
    if (patch.deckOrder) this.rebuild();
    this.emit();
  }

  async toggleSuspendCard(cardId: string): Promise<void> {
    const s = new Set(this.settings.suspendedCards);
    if (s.has(cardId)) s.delete(cardId);
    else s.add(cardId);
    await this.updateSettings({ suspendedCards: [...s] });
  }

  async toggleSuspendFamily(family: string): Promise<void> {
    const s = new Set(this.settings.suspendedFamilies);
    if (s.has(family)) s.delete(family);
    else s.add(family);
    await this.updateSettings({ suspendedFamilies: [...s] });
  }

  async unlockNext(deckId: string): Promise<string | null> {
    const f = nextLockedFamily(this.cards, deckId, this.settings);
    if (f) await this.updateSettings({ unlockedFamilies: [...this.settings.unlockedFamilies, f] });
    return f;
  }

  /** Reset progress: append reset events (the log stays append-only). */
  async resetCards(cardIds: string[], relock = false): Promise<void> {
    const ts = this.env.now().toISOString();
    const evs: ReviewEvent[] = cardIds
      .filter((id) => this.states.has(id))
      .map((cardId) => ({ kind: 'reset', id: this.env.uuid(), cardId, ts, deviceId: this.deviceId }));
    await this.repo.appendEvents(evs);
    this.events.push(...evs);
    this.states = replay(this.events, this.settings);
    if (relock) {
      this.settings = { ...this.settings, unlockedFamilies: [] };
      await this.refreshUnlocks();
      await this.repo.putSettings(this.settings);
    }
    this.emit();
  }

  async resetAll(): Promise<void> {
    await this.resetCards(
      this.cards.map((c) => c.id),
      true,
    );
  }

  // ---- Decks and backup ----------------------------------------------

  async importDeck(raw: unknown): Promise<DeckFile> {
    const deck = validateDeck(raw);
    await this.saveDeck(deck);
    await this.refreshUnlocks();
    this.emit();
    return deck;
  }

  backup(): Backup {
    return makeBackup(this.decks, this.settings, this.events, this.env.now(), this.env.appVersion);
  }

  async markBackedUp(): Promise<void> {
    await this.updateSettings({ lastBackupAt: this.env.now().toISOString() });
  }

  async restore(raw: unknown): Promise<void> {
    const b = parseBackup(raw);
    await this.repo.replaceAll(b.decks, b.settings, b.events);
    this.settings = b.settings;
    this.decks = b.decks;
    this.events = await this.repo.getEvents();
    this.session = null;
    this.rebuild();
    this.emit();
  }
}
