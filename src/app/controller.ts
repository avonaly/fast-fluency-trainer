import { makeBackup, parseBackup, type Backup } from '../core/backup';
import { dayStart } from '../core/day';
import { deckCards, settingsAfterImport, validateDeck } from '../core/deck';
import { builtInDecks } from '../core/defaultDecks';
import { DECK_NUMBERS, deckThresholdProblem } from '../core/edits';
import type { PadCalibration } from '../core/padPractice';
import { newCandidates, newRoomToday, planSession, type Plan } from '../core/plan';
import { applyEvent, makeAnswerEvent, makeScheduler, replay, type StateMap } from '../core/scheduler';
import { StudySession, type Attempt, type SessionConfig, type SessionSnapshot } from '../core/session';
import { mergeDecks, mergeSettings, stampAll, stampClock, type SettingsClock, type SyncResponse } from '../core/sync';
import { computeUnlocks, isSuspended, nextLockedFamily } from '../core/unlock';
import {
  Again,
  DEFAULT_DECK_SETTINGS,
  defaultSettings,
  Easy,
  type AnswerEvent,
  type Card,
  type DeckFile,
  type ReviewEvent,
  type Settings,
} from '../core/types';
import type { Repo } from '../storage/repo';

export interface SessionStore {
  load(): SessionSnapshot | null;
  save(snap: SessionSnapshot): void;
  clear(): void;
}

export interface Env {
  now: () => Date;
  uuid: () => string;
  rng?: () => number;
  appVersion: string;
  sessionStore?: SessionStore;
}

/** A parent's settings change that was refused; the message is shown to the parent. */
export class SettingsError extends Error {}

/**
 * Glue between the pure core and storage. Holds the in-memory copy of decks,
 * settings, the review log and derived card state.
 */
export class Controller {
  decks: DeckFile[] = [];
  cards: Card[] = [];
  settings: Settings = defaultSettings();
  /** When each settings field last changed (for sync merges). */
  settingsClock: SettingsClock = {};
  events: ReviewEvent[] = [];
  states: StateMap = new Map();
  deviceId = '';
  session: StudySession | null = null;
  /** True when the current session was restored from storage and should open paused. */
  sessionPaused = false;
  lastPlan: Plan | null = null;
  /** Latest device-local number-pad calibration measurement, if any. */
  padCalibration: PadCalibration | null = null;
  /** Ids of local events not yet pushed to the sync server. */
  pending = new Set<string>();
  /** Record pending events (on while sync is turned on). */
  trackPending = false;
  /** Called after any local change worth syncing. */
  onLocalChange: (() => void) | null = null;
  private listeners = new Set<() => void>();
  private eventIds = new Set<string>();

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
  private changed(): void {
    this.emit();
    this.onLocalChange?.();
  }

  async init(): Promise<void> {
    this.deviceId = (await this.repo.getMeta<string>('deviceId')) ?? '';
    if (!this.deviceId) {
      this.deviceId = this.env.uuid();
      await this.repo.putMeta('deviceId', this.deviceId);
    }
    const stored = await this.repo.getSettings();
    this.settings = { ...defaultSettings(), ...stored };
    this.settingsClock = (await this.repo.getMeta<SettingsClock>('settingsClock')) ?? {};
    this.pending = new Set((await this.repo.getMeta<string[]>('pending')) ?? []);
    this.padCalibration = (await this.repo.getMeta<PadCalibration>('padCalibration')) ?? null;
    this.decks = await this.repo.getDecks();
    // Seed or upgrade the built-in decks. Not stamped: a device joining a
    // family must take the family's settings, not its own defaults.
    for (const d of builtInDecks()) {
      const have = this.decks.find((x) => x.deckId === d.deckId);
      if (!have || have.version < d.version) await this.saveDeck(d, false);
    }
    if (!stored) await this.repo.putSettings(this.settings);
    this.events = await this.repo.getEvents();
    this.eventIds = new Set(this.events.map((e) => e.id));
    this.rebuild();
    await this.refreshUnlocks();
    this.restoreSavedSession();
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

  private async saveSettings(next: Settings, stamp = true): Promise<void> {
    if (stamp) {
      this.settingsClock = stampClock(this.settingsClock, this.settings, next, this.env.now().toISOString());
      await this.repo.putMeta('settingsClock', this.settingsClock);
    }
    this.settings = next;
    await this.repo.putSettings(next);
  }

  private async saveDeck(deck: DeckFile, stamp = true): Promise<void> {
    await this.repo.putDeck(deck);
    this.decks = [...this.decks.filter((d) => d.deckId !== deck.deckId), deck];
    await this.saveSettings(settingsAfterImport(this.settings, deck), stamp);
  }

  private async refreshUnlocks(): Promise<boolean> {
    const u = computeUnlocks(this.cards, this.states, this.settings);
    if (u.length === this.settings.unlockedFamilies.length) return false;
    await this.saveSettings({ ...this.settings, unlockedFamilies: u });
    return true;
  }

  private async appendLocal(evs: ReviewEvent[]): Promise<void> {
    await this.repo.appendEvents(evs);
    for (const e of evs) {
      this.events.push(e);
      this.eventIds.add(e.id);
    }
    if (this.trackPending) await this.addPending(evs.map((e) => e.id));
  }

  // ---- Sync support -------------------------------------------------

  /** Make this device's settings authoritative (when it creates the family). */
  async stampAllSettings(): Promise<void> {
    this.settingsClock = stampAll(this.settings, this.env.now().toISOString());
    await this.repo.putMeta('settingsClock', this.settingsClock);
  }

  async addPending(ids: string[]): Promise<void> {
    ids.forEach((id) => this.pending.add(id));
    await this.repo.putMeta('pending', [...this.pending]);
  }
  async clearPending(ids: string[]): Promise<void> {
    ids.forEach((id) => this.pending.delete(id));
    await this.repo.putMeta('pending', [...this.pending]);
  }
  pendingEvents(limit: number): ReviewEvent[] {
    const out: ReviewEvent[] = [];
    for (const e of this.events) {
      if (out.length >= limit) break;
      if (this.pending.has(e.id)) out.push(e);
    }
    return out;
  }

  /** Merge what the sync server sent. Events are only added, never removed. */
  async applyRemote(r: Pick<SyncResponse, 'events' | 'settings' | 'settingsClock' | 'decks'>): Promise<void> {
    let dirty = false;
    const fresh = r.events.filter((e) => !this.eventIds.has(e.id));
    if (fresh.length) {
      await this.repo.appendEvents(fresh);
      for (const e of fresh) {
        this.events.push(e);
        this.eventIds.add(e.id);
      }
      dirty = true;
    }
    for (const d of mergeDecks(this.decks, r.decks)) {
      const have = this.decks.find((x) => x.deckId === d.deckId);
      if (have !== d) {
        await this.repo.putDeck(d);
        this.decks = [...this.decks.filter((x) => x.deckId !== d.deckId), d];
        dirty = true;
      }
    }
    if (r.settings) {
      const remote = { ...defaultSettings(), ...r.settings };
      const m = mergeSettings(this.settings, this.settingsClock, remote, r.settingsClock);
      if (JSON.stringify(m.settings) !== JSON.stringify(this.settings) || JSON.stringify(m.clock) !== JSON.stringify(this.settingsClock)) {
        this.settingsClock = m.clock;
        await this.repo.putMeta('settingsClock', m.clock);
        await this.saveSettings(m.settings, false);
        dirty = true;
      }
    }
    // A deck that arrived without its settings entry gets the defaults (not stamped).
    for (const d of this.decks)
      if (!this.settings.decks[d.deckId]) await this.saveSettings(settingsAfterImport(this.settings, d), false);
    if (!dirty) return;
    this.rebuild();
    const unlocked = await this.refreshUnlocks();
    this.emit();
    if (unlocked) this.onLocalChange?.();
  }

  // ---- Study ---------------------------------------------------------

  private sessionConfig(): SessionConfig {
    return {
      maxAttempts: this.settings.maxReviewsPerSession,
      maxActiveMs: this.settings.maxMinutesPerSession * 60_000,
      maxMissesPerCard: this.settings.maxMissesPerCardPerSession,
      requeueMin: 3,
      requeueMax: 5,
    };
  }

  private persistSession(): void {
    const store = this.env.sessionStore;
    if (!store) return;
    if (this.session && !this.session.finished) store.save(this.session.snapshot());
    else store.clear();
  }

  private restoreSavedSession(): void {
    const store = this.env.sessionStore;
    if (!store) return;
    const snap = store.load();
    if (!snap) return;
    const sameDay =
      dayStart(new Date(snap.startedAt), this.settings.dayStartHour).getTime() ===
      dayStart(this.env.now(), this.settings.dayStartHour).getTime();
    if (!sameDay) {
      store.clear();
      return;
    }
    const activeCards = this.cards.filter(
      (c) => !isSuspended(c, this.settings) && (this.settings.decks[c.deckId]?.enabled ?? true),
    );
    const restored = StudySession.fromSnapshot(
      snap,
      activeCards,
      this.sessionConfig(),
      () => this.env.now().getTime(),
      this.env.rng,
    );
    if (!restored) {
      store.clear();
      return;
    }
    this.session = restored;
    this.sessionPaused = true;
    this.persistSession();
  }

  plan(): Plan {
    return planSession(this.cards, this.states, this.settings, this.env.now());
  }

  startSession(clock: () => number = () => this.env.now().getTime()): StudySession {
    const plan = this.plan();
    this.lastPlan = plan;
    this.sessionPaused = false;
    this.session = new StudySession(plan.queue, this.sessionConfig(), clock, this.env.rng);
    this.persistSession();
    this.emit();
    return this.session;
  }

  /** Advance the active session to the next card and persist its state. */
  nextCard(): Card | null {
    if (!this.session) return null;
    this.sessionPaused = false;
    const card = this.session.next();
    this.persistSession();
    return card;
  }

  /** Pause the active session (deferring any showing card) and persist its state. */
  pauseSession(): void {
    if (!this.session) return;
    this.session.pause();
    this.sessionPaused = true;
    this.persistSession();
  }

  /** Grade the current card, log the event, update state. */
  async answer(given: number): Promise<{ attempt: Attempt; event: AnswerEvent }> {
    const s = this.session;
    if (!s || !s.current) throw new Error('No card showing');
    const wasNew = !this.states.has(s.current.id);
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
      interrupted: attempt.interrupted,
    });
    // A slow correct answer rated Again silently re-queues in the same session.
    if (attempt.correct && event.rating === Again) {
      attempt.requeued = s.requeue(attempt.card);
    }
    await this.appendLocal([event]);
    applyEvent(this.states, event, makeScheduler(this.settings), this.settings.dayStartHour);
    // An Easy new card doesn't consume the daily new-card budget: unlock if ready and pull in a replacement.
    if (wasNew && event.rating === Easy) {
      await this.refreshUnlocks();
      const rem = s.remaining();
      const room = newRoomToday(this.states, this.settings, this.env.now());
      const queuedNew = rem.filter((c) => !this.states.has(c.id)).length;
      if (
        queuedNew < room &&
        s.attempts + rem.length < this.settings.maxReviewsPerSession &&
        s.activeMs < this.settings.maxMinutesPerSession * 60_000
      ) {
        const queuedIds = new Set(rem.map((c) => c.id));
        const replacement = newCandidates(this.cards, this.states, this.settings).find((c) => !queuedIds.has(c.id));
        if (replacement) s.enqueue(replacement);
      }
    }
    this.persistSession();
    this.changed();
    return { attempt, event };
  }

  /** True when the active session started on an earlier scheduling day. */
  isSessionStale(): boolean {
    if (!this.session) return false;
    return (
      dayStart(new Date(this.session.startedAt), this.settings.dayStartHour).getTime() !==
      dayStart(this.env.now(), this.settings.dayStartHour).getTime()
    );
  }

  async endSession(): Promise<void> {
    this.session = null;
    this.sessionPaused = false;
    this.env.sessionStore?.clear();
    await this.refreshUnlocks();
    this.changed();
  }

  // ---- Parent controls ---------------------------------------------

  /** Throws SettingsError (and saves nothing) if a changed deck's speed thresholds don't rise. */
  async updateSettings(patch: Partial<Settings>): Promise<void> {
    const old = this.settings;
    for (const [deckId, ds] of Object.entries(patch.decks ?? {})) {
      const was = old.decks[deckId];
      if (was && ds.fastMs === was.fastMs && ds.slowMs === was.slowMs && ds.lapseMs === was.lapseMs) continue;
      const problem = deckThresholdProblem(ds);
      if (problem === 'fast-slow') throw new SettingsError('“Quick” must be faster than “Steady”.');
      if (problem === 'slow-lapse') throw new SettingsError('“Steady” must be faster than “Slow”.');
    }
    await this.saveSettings({ ...old, ...patch });
    if (old.requestRetention !== this.settings.requestRetention || old.maximumInterval !== this.settings.maximumInterval || old.dayStartHour !== this.settings.dayStartHour)
      this.states = replay(this.events, this.settings);
    if (patch.deckOrder) this.rebuild();
    this.changed();
  }

  /** Store the latest device-local number-pad calibration without syncing or touching events. */
  async savePadCalibration(cal: PadCalibration): Promise<void> {
    this.padCalibration = cal;
    await this.repo.putMeta('padCalibration', cal);
    this.emit();
  }

  /** Apply a per-extra-digit allowance across every deck so it stamps and syncs. */
  async setPerExtraDigitMs(ms: number): Promise<void> {
    if (!Number.isFinite(ms)) throw new SettingsError('Extra time per digit must be a number.');
    const clamped = Math.min(
      DECK_NUMBERS.perExtraDigitMs.max,
      Math.max(DECK_NUMBERS.perExtraDigitMs.min, Math.round(ms)),
    );
    const decks: Settings['decks'] = {};
    for (const [id, ds] of Object.entries(this.settings.decks)) {
      decks[id] = { ...ds, perExtraDigitMs: clamped };
    }
    for (const d of this.decks) {
      if (!decks[d.deckId]) decks[d.deckId] = { ...DEFAULT_DECK_SETTINGS, perExtraDigitMs: clamped };
    }
    await this.updateSettings({ decks });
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
    await this.appendLocal(evs);
    this.states = replay(this.events, this.settings);
    if (relock) {
      await this.saveSettings({ ...this.settings, unlockedFamilies: [] });
      await this.refreshUnlocks();
    }
    this.changed();
  }

  async resetAll(): Promise<void> {
    await this.resetCards(
      this.cards.map((c) => c.id),
      true,
    );
  }

  // ---- Decks and backup ----------------------------------------------

  async importDeck(raw: unknown): Promise<DeckFile> {
    const deck = { ...validateDeck(raw), updatedAt: this.env.now().toISOString() };
    await this.saveDeck(deck);
    this.rebuild();
    await this.refreshUnlocks();
    this.changed();
    return deck;
  }

  backup(): Backup {
    return makeBackup(this.decks, this.settings, this.events, this.env.now(), this.env.appVersion);
  }

  async markBackedUp(): Promise<void> {
    await this.updateSettings({ lastBackupAt: this.env.now().toISOString() });
  }

  /**
   * Restore a backup. Without sync this replaces everything. With sync on,
   * the restored data is merged into the family's on the next sync (events
   * are a union; the backup's settings win because they are stamped now).
   */
  async restore(raw: unknown): Promise<void> {
    const b = parseBackup(raw);
    await this.repo.replaceAll(b.decks, b.settings, b.events);
    this.settings = b.settings;
    this.settingsClock = stampAll(b.settings, this.env.now().toISOString());
    await this.repo.putMeta('settingsClock', this.settingsClock);
    this.decks = b.decks;
    this.events = await this.repo.getEvents();
    this.eventIds = new Set(this.events.map((e) => e.id));
    if (this.trackPending) await this.addPending(this.events.map((e) => e.id));
    this.session = null;
    this.sessionPaused = false;
    this.env.sessionStore?.clear();
    this.rebuild();
    this.changed();
  }
}
