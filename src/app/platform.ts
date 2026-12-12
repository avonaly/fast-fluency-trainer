// Browser/iOS specifics kept out of the core and the components.

import type { SessionSnapshot } from '../core/session';
import type { SessionStore } from './controller';

const SESSION_KEY = 'fluency:session';

/** Synchronous localStorage-backed session store so state survives quits. */
export const localSessionStore: SessionStore = {
  load() {
    try {
      const raw = localStorage.getItem(SESSION_KEY);
      if (!raw) return null;
      const p = JSON.parse(raw) as Partial<SessionSnapshot>;
      if (p && p.v === 1 && typeof p.startedAt === 'number' && Array.isArray(p.queueIds)) {
        return p as SessionSnapshot;
      }
      return null;
    } catch {
      return null;
    }
  },
  save(snap) {
    try {
      localStorage.setItem(SESSION_KEY, JSON.stringify(snap));
    } catch {
      /* ignore quota / private-mode errors */
    }
  },
  clear() {
    try {
      localStorage.removeItem(SESSION_KEY);
    } catch {
      /* ignore */
    }
  },
};

export function isIOS(): boolean {
  const ua = navigator.userAgent;
  // iPadOS 13+ reports itself as a Mac with touch.
  return /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
}

export function isStandalone(): boolean {
  return (
    window.matchMedia?.('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

export interface PersistInfo {
  supported: boolean;
  persisted: boolean | null;
  requestedAt: string | null;
  usage?: number;
  quota?: number;
}

/**
 * Ask for persistent storage. On iOS this matters only for the installed
 * app (Safari tabs and the home-screen app have separate storage), so we
 * only ask when running standalone, or on non-iOS browsers.
 */
export async function ensurePersistence(): Promise<PersistInfo> {
  const s = navigator.storage;
  if (!s?.persisted) return { supported: false, persisted: null, requestedAt: null };
  let persisted = await s.persisted();
  let requestedAt: string | null = null;
  if (!persisted && s.persist && (isStandalone() || !isIOS())) {
    requestedAt = new Date().toISOString();
    try {
      persisted = await s.persist();
    } catch {
      /* ignore */
    }
  }
  const est = s.estimate ? await s.estimate().catch(() => undefined) : undefined;
  return { supported: true, persisted, requestedAt, usage: est?.usage, quota: est?.quota };
}

/** "Build 12": the number of commits in the built branch. */
export const APP_VERSION = __APP_VERSION__;
export const BUILD_COMMIT = __BUILD_COMMIT__;
export const BUILD_BRANCH = __BUILD_BRANCH__;
export const BUILD_TIME = __BUILD_TIME__;
/** Full identity, e.g. for backups: "Build 12 (8624486)". */
export const BUILD_ID = `${APP_VERSION} (${BUILD_COMMIT})`;

// ---- Service worker updates ------------------------------------------

type Listener = () => void;
export const sw = {
  updateAvailable: false,
  offlineReady: false,
  registered: false,
  apply: (): Promise<void> => Promise.resolve(),
  listeners: new Set<Listener>(),
  emit() {
    this.listeners.forEach((l) => l());
  },
};

/**
 * Register the service worker. A new version waits until the next launch;
 * if one is found within a few seconds of launch (before practice starts)
 * it is applied straight away, otherwise the parent view shows
 * "Update available" with a button.
 */
export async function registerServiceWorker(canAutoApply: () => boolean): Promise<void> {
  if (!('serviceWorker' in navigator) || import.meta.env.DEV) return;
  const launchedAt = Date.now();
  const { registerSW } = await import('virtual:pwa-register');
  const update = registerSW({
    immediate: true,
    onNeedRefresh() {
      sw.updateAvailable = true;
      sw.emit();
      if (Date.now() - launchedAt < 8000 && canAutoApply()) void update(true);
    },
    onOfflineReady() {
      sw.offlineReady = true;
      sw.emit();
    },
    onRegisteredSW(_url, reg) {
      sw.registered = true;
      sw.emit();
      if (!reg) return;
      // iOS rarely relaunches a home-screen app; check when it is brought back.
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') void reg.update().catch(() => undefined);
      });
    },
  });
  sw.apply = () => update(true);
}
