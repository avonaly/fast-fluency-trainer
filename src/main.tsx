import { render } from 'preact';
import { Controller } from './app/controller';
import { APP_VERSION, ensurePersistence, registerServiceWorker } from './app/platform';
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
    const c = new Controller(repo, { now: () => new Date(), uuid, appVersion: APP_VERSION });
    await c.init();
    render(<App c={c} />, root);
    void ensurePersistence();
    void registerServiceWorker(() => !c.session);
    (window as unknown as { __app: Controller }).__app = c; // handy for debugging in Web Inspector
  } catch (e) {
    root.textContent = `Could not start: ${(e as Error).message}`;
    throw e;
  }
}

void main();
