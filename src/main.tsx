import { render } from 'preact';
import { Controller } from './app/controller';
import { BUILD_ID, ensurePersistence, localSessionStore, registerServiceWorker } from './app/platform';
import { SyncClient } from './app/sync';
import { IdbRepo } from './storage/idb';
import { App } from './ui/App';
import './ui/styles.css';

function uuid(): string {
  if (crypto.randomUUID) return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

async function main() {
  const root = document.getElementById('app')!;
  try {
    const repo = await IdbRepo.open();
    const c = new Controller(repo, { now: () => new Date(), uuid, appVersion: BUILD_ID, sessionStore: localSessionStore });
    await c.init();
    const s = new SyncClient(c, repo, { apiBase: import.meta.env.VITE_API_BASE ?? `${import.meta.env.BASE_URL}api/` });
    await s.load();
    s.attachBrowserTriggers();
    render(<App c={c} s={s} />, root);
    void s.syncNow();
    void ensurePersistence();
    void registerServiceWorker(() => !c.session);
    (window as unknown as { __app: Controller; __sync: SyncClient }).__app = c;
    (window as unknown as { __sync: SyncClient }).__sync = s; // handy for debugging in Web Inspector
  } catch (e) {
    root.textContent = `Could not start: ${(e as Error).message}`;
    throw e;
  }
}

void main();
