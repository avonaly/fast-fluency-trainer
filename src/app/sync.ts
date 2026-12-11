// Background sync with the family's server copy. IndexedDB stays the working
// copy; this pushes local changes and pulls everyone else's whenever it can.

import { MAX_PUSH_EVENTS, newFamilyKey, parseFamilyKey, type SyncRequest, type SyncResponse } from '../core/sync';
import type { Repo } from '../storage/repo';
import type { Controller } from './controller';

export type Role = 'child' | 'parent';

interface SyncConfig {
  key: string;
  cursor: number;
  lastSyncAt: string | null;
}

export interface SyncStatus {
  enabled: boolean;
  syncing: boolean;
  lastSyncAt: string | null;
  error: string | null;
  pending: number;
}

export interface AssistantConnection {
  client: string;
  scope: string[];
  createdAt: string;
}

export class SyncError extends Error {
  constructor(
    message: string,
    public status = 0,
  ) {
    super(message);
  }
}

export interface SyncOptions {
  /** Base URL of the API, e.g. "/api/" or "https://host/api/". */
  apiBase: string;
  fetch?: typeof fetch;
  now?: () => Date;
  /** Debounce after a local change (ms). */
  debounceMs?: number;
}

export class SyncClient {
  role: Role = 'child';
  private config: SyncConfig | null = null;
  private syncing = false;
  private again = false;
  private error: string | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private listeners = new Set<() => void>();
  private fetchFn: typeof fetch;
  /** Signature of the decks last sent, so unchanged decks are not re-sent. */
  private sentDecks = '';
  private now: () => Date;

  constructor(
    private c: Controller,
    private repo: Repo,
    private opts: SyncOptions,
  ) {
    this.fetchFn = opts.fetch ?? ((...a) => fetch(...a));
    this.now = opts.now ?? (() => new Date());
  }

  async load(): Promise<void> {
    this.config = (await this.repo.getMeta<SyncConfig>('sync')) ?? null;
    this.role = (await this.repo.getMeta<Role>('role')) ?? 'child';
    this.c.trackPending = !!this.config;
    this.c.onLocalChange = () => this.schedule();
  }

  /** Browser triggers: back online, app brought to the front. */
  attachBrowserTriggers(): void {
    window.addEventListener('online', () => void this.syncNow());
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') void this.syncNow();
      // iOS may suspend the app soon after it is hidden: push now.
      else if (this.c.pending.size) void this.syncNow();
    });
    // A parent's phone left open on the progress view refreshes itself.
    setInterval(() => {
      if (this.role === 'parent' && document.visibilityState === 'visible') void this.syncNow();
    }, 60_000);
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  private emit(): void {
    this.listeners.forEach((l) => l());
  }

  get status(): SyncStatus {
    return {
      enabled: !!this.config,
      syncing: this.syncing,
      lastSyncAt: this.config?.lastSyncAt ?? null,
      error: this.error,
      pending: this.c.pending.size,
    };
  }

  get key(): string | null {
    return this.config?.key ?? null;
  }

  joinLink(origin: string, base: string): string | null {
    return this.config ? `${origin}${base}#join=${this.config.key}` : null;
  }

  private async saveConfig(): Promise<void> {
    await this.repo.putMeta('sync', this.config);
  }

  async setRole(role: Role): Promise<void> {
    this.role = role;
    await this.repo.putMeta('role', role);
    this.emit();
  }

  /** First device: create a family and upload everything. */
  async enable(): Promise<void> {
    await this.start(newFamilyKey(), true);
  }

  /** Another device: join with a pasted link or code. Local data is merged in. */
  async join(input: string, role: Role): Promise<void> {
    const key = parseFamilyKey(input);
    if (!key) throw new SyncError('That doesn’t look like a family code. Paste the whole link or the 26-letter code.');
    await this.start(key, false);
    await this.setRole(role);
  }

  private async start(key: string, create: boolean): Promise<void> {
    const prev = this.config;
    if (create) await this.c.stampAllSettings();
    this.sentDecks = '';
    this.config = { key, cursor: 0, lastSyncAt: null };
    this.c.trackPending = true;
    await this.c.addPending(this.c.events.map((e) => e.id));
    try {
      await this.run(create, true);
      await this.saveConfig();
    } catch (e) {
      this.config = prev;
      this.c.trackPending = !!prev;
      if (!prev) await this.c.clearPending([...this.c.pending]);
      this.error = null;
      this.emit();
      throw e;
    }
    this.emit();
  }

  /** Stop syncing on this device (local data and the server copy stay). */
  async leave(): Promise<void> {
    this.config = null;
    this.c.trackPending = false;
    await this.c.clearPending([...this.c.pending]);
    await this.repo.putMeta('sync', null);
    await this.setRole('child');
    this.error = null;
    this.emit();
  }

  /** Erase the family's server copy, then stop syncing here. */
  async deleteRemote(): Promise<void> {
    if (!this.config) return;
    const r = await this.fetchFn(new URL('family', this.absBase()).href, {
      method: 'DELETE',
      headers: { authorization: `Bearer ${this.config.key}` },
    });
    if (!r.ok) throw new SyncError(`Server said ${r.status}`, r.status);
    await this.leave();
  }

  /** AI assistant (MCP connector) connections to this family's data on the server. */
  async assistantAccess(): Promise<AssistantConnection[]> {
    const body = (await this.familyCall('GET')) as { connections: AssistantConnection[] };
    return body.connections;
  }

  /** Revoke every assistant connection to this family. Returns how many were revoked. */
  async revokeAssistantAccess(): Promise<number> {
    const body = (await this.familyCall('DELETE')) as { revoked: number };
    return body.revoked;
  }

  private async familyCall(method: string): Promise<unknown> {
    if (!this.config) throw new SyncError('Sync is off.');
    let r: Response;
    try {
      r = await this.fetchFn(new URL('assistant-access', this.absBase()).href, {
        method,
        headers: { authorization: `Bearer ${this.config.key}` },
      });
    } catch {
      throw new SyncError('Offline: try again when the connection is back.');
    }
    const body = (await r.json().catch(() => ({}))) as { error?: string };
    if (!r.ok) throw new SyncError(body.error ?? `Server said ${r.status}`, r.status);
    return body;
  }

  /** After restoring a backup: push everything again and pull everything. */
  async afterRestore(): Promise<void> {
    if (!this.config) return;
    this.config.cursor = 0;
    this.sentDecks = '';
    await this.saveConfig();
    await this.syncNow();
  }

  schedule(ms = this.opts.debounceMs ?? 5000): void {
    if (!this.config) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.syncNow(), ms);
  }

  /** Sync now; errors are kept in status, not thrown. Coalesces concurrent calls. */
  async syncNow(): Promise<void> {
    if (!this.config) return;
    clearTimeout(this.timer);
    if (this.syncing) {
      this.again = true;
      return;
    }
    try {
      do {
        this.again = false;
        await this.run(false, false);
      } while (this.again);
    } catch {
      /* status.error is set */
    }
  }

  private absBase(): string {
    return new URL(this.opts.apiBase, typeof location !== 'undefined' ? location.href : 'http://localhost/').href;
  }

  private async run(create: boolean, throwErrors: boolean): Promise<void> {
    const cfg = this.config!;
    this.syncing = true;
    this.emit();
    try {
      for (;;) {
        const events = this.c.pendingEvents(MAX_PUSH_EVENTS);
        const sig = this.c.decks.map((d) => `${d.deckId}@${d.version}@${d.updatedAt ?? ''}`).sort().join('|');
        const req: SyncRequest = {
          cursor: cfg.cursor,
          events,
          settings: this.c.settings,
          settingsClock: this.c.settingsClock,
          decks: sig !== this.sentDecks ? this.c.decks : [],
          create: create || undefined,
        };
        let r: Response;
        try {
          r = await this.fetchFn(new URL('sync', this.absBase()).href, {
            method: 'POST',
            headers: { 'content-type': 'application/json', authorization: `Bearer ${cfg.key}` },
            body: JSON.stringify(req),
          });
        } catch {
          throw new SyncError('Offline: will sync when the connection is back.');
        }
        const body = (await r.json().catch(() => ({}))) as SyncResponse & { error?: string };
        if (!r.ok) throw new SyncError(body.error ?? `Server said ${r.status}`, r.status);
        await this.c.clearPending(events.map((e) => e.id));
        this.sentDecks = sig;
        await this.c.applyRemote(body);
        cfg.cursor = body.cursor;
        if (!body.hasMore && this.c.pending.size === 0) break;
        if (!body.hasMore && events.length === 0) break;
      }
      cfg.lastSyncAt = this.now().toISOString();
      this.error = null;
      if (this.config === cfg) await this.saveConfig();
    } catch (e) {
      this.error = (e as Error).message;
      if (throwErrors) throw e;
    } finally {
      this.syncing = false;
      this.emit();
    }
  }
}
