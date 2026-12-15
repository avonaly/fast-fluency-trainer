import { useEffect, useState } from 'preact/hooks';
import type { Controller } from '../app/controller';
import { isIOS, isStandalone, sw } from '../app/platform';
import type { SyncClient } from '../app/sync';
import { formatFamilyKey, parseFamilyKey } from '../core/sync';
import { JoinForm, useSync } from './SyncPanel';
import { HoldButton } from './HoldButton';
import { PadPractice } from './PadPractice';
import { Parent } from './Parent';
import { Study } from './Study';
import { Glim, StarDust, StarShape } from './Sky';
import { SkyMapHome } from './SkyHome';

export const BACKUP_REMINDER_DAYS = 14;

export function useController(c: Controller): number {
  const [v, setV] = useState(0);
  useEffect(() => {
    const a = c.subscribe(() => setV((x) => x + 1));
    const l = () => setV((x) => x + 1);
    sw.listeners.add(l);
    return () => {
      a();
      sw.listeners.delete(l);
    };
  }, [c]);
  return v;
}

export function backupOverdue(c: Controller, s: SyncClient, now = new Date()): boolean {
  const reviews = c.events.length;
  if (!reviews) return false;
  // A recent successful sync means the server holds a copy.
  const synced = s.status.lastSyncAt ? Date.parse(s.status.lastSyncAt) : null;
  if (s.status.enabled && synced !== null && now.getTime() - synced < BACKUP_REMINDER_DAYS * 86_400_000) return false;
  const last = c.settings.lastBackupAt ? Date.parse(c.settings.lastBackupAt) : null;
  if (last === null) return c.events.some((e) => now.getTime() - Date.parse(e.ts) > BACKUP_REMINDER_DAYS * 86_400_000) || reviews > 200;
  return now.getTime() - last > BACKUP_REMINDER_DAYS * 86_400_000;
}

type View = 'home' | 'study' | 'done' | 'parent' | 'join' | 'pad';

const THEME_COLOR = { sky: '#1d2142', paper: '#f7f5ef', paperDark: '#15141a' };

/** Child screens are the night sky; grown-up screens are paper. */
export function setTheme(theme: 'sky' | 'paper') {
  const root = document.documentElement;
  if (root.dataset.theme === theme) return;
  root.dataset.theme = theme;
  for (const m of document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')) {
    const dark = m.media.includes('dark');
    m.content = theme === 'sky' ? THEME_COLOR.sky : dark ? THEME_COLOR.paperDark : THEME_COLOR.paper;
  }
}

/** A family key passed in the URL (#join=…), if any. */
function joinKeyFromUrl(): string | null {
  return location.hash.includes('join=') ? parseFamilyKey(location.hash) : null;
}

export function App({ c, s }: { c: Controller; s: SyncClient }) {
  useController(c);
  useSync(s);
  const urlKey = joinKeyFromUrl();
  const [view, setView] = useState<View>(() =>
    urlKey && !s.status.enabled && (isStandalone() || !isIOS())
      ? 'join'
      : s.role === 'parent'
        ? 'parent'
        : c.session
          ? 'study'
          : 'home',
  );
  const [lastCount, setLastCount] = useState(0);
  const [installDismissed, setInstallDismissed] = useState(false);
  const showInstall = isIOS() && !isStandalone() && !installDismissed;
  setTheme(view === 'parent' || (view === 'join' && !showInstall) ? 'paper' : 'sky');

  if (view === 'parent') return <Parent c={c} s={s} onClose={() => setView('home')} onStartPadPractice={() => setView('pad')} />;

  if (showInstall)
    return <InstallHint joinKey={urlKey} onContinue={() => setInstallDismissed(true)} />;

  if (view === 'join')
    return (
      <div class="parent" data-testid="join-screen">
        <header class="head">
          <div class="head-in">
            <h1>Join a family</h1>
          </div>
        </header>
        <div class="body">
          <div class="body-in">
            <p>Paste the link or code from the device that already has sync turned on (Grown-ups → Devices → Sync between devices → Add a device).</p>
            <div class="panel">
              <JoinForm
                s={s}
                initial={urlKey ?? ''}
                onDone={(role) => {
                  history.replaceState(null, '', location.pathname);
                  setView(role === 'parent' ? 'parent' : 'home');
                }}
                onCancel={() => {
                  history.replaceState(null, '', location.pathname);
                  setView('home');
                }}
              />
            </div>
          </div>
        </div>
      </div>
    );

  if (view === 'pad')
    return (
      <PadPractice
        onComplete={(cal) => void c.savePadCalibration(cal)}
        onDone={() => setView('home')}
        onParent={() => setView('parent')}
      />
    );

  if (view === 'study' && c.session)
    return (
      <Study
        c={c}
        initialPaused={c.sessionPaused}
        onParent={() => {
          void c.endSession();
          setView('parent');
        }}
        onStale={() => {
          void c.endSession();
          setView('home');
        }}
        onDone={() => {
          setLastCount(c.session?.attempts ?? 0);
          void c.endSession();
          setView('done');
        }}
      />
    );

  const gate = <HoldButton onHold={() => setView('parent')} dot={backupOverdue(c, s) || sw.updateAvailable} />;

  if (view === 'done')
    return (
      <div class="screen">
        <StarDust seed="done" />
        <div class="topbar">
          <div style={{ flex: 1 }} />
          {gate}
        </div>
        <div class="center" data-testid="done">
          <svg width="120" height="110" viewBox="0 0 120 110" aria-hidden="true">
            <circle cx="60" cy="56" r="46" fill="var(--sky-tile)" stroke="var(--sky-deep)" stroke-width="3" />
            <StarShape x={60} y={56} r={40} sw={3} />
            <StarShape x={18} y={22} r={9} />
            <StarShape x={104} y={30} r={7} />
          </svg>
          <h1 class="title">{lastCount === 1 ? 'You lit 1 star' : `You lit ${lastCount} stars`}</h1>
          <p class="sub">Your sky is a little brighter tonight.</p>
          <button type="button" class="big-btn" style={{ marginTop: '12px' }} onClick={() => setView('home')}>
            Back to my sky
          </button>
        </div>
      </div>
    );

  const plan = c.plan();
  const n = plan.queue.length;
  const firstNight = c.events.length === 0;
  const lastSeen = c.cards.find((x) => x.id === c.events[c.events.length - 1]?.cardId)?.family;
  const tonight = plan.queue[0]?.family ?? lastSeen ?? c.settings.unlockedFamilies[0] ?? null;
  const start = () => {
    c.startSession();
    setView('study');
  };
  return (
    <div class="screen map-screen">
      <SkyMapHome c={c} tonight={tonight} />
      {n === 0 && <div class="dawn" aria-hidden="true" />}
      <div class="topbar">
        <div style={{ flex: 1 }} />
        {gate}
      </div>
      <div class="sky-home" data-testid="home">
        <div class="sky-foot">
          <div class="sky-card">
            {firstNight && n > 0 ? (
              <>
                <div class="glim-row">
                  <Glim size={64} />
                  <p>Hi, I'm Glim! Every fact you know becomes a star. Let's light your first ones.</p>
                </div>
                <button type="button" class="big-btn" data-testid="start" onClick={start}>
                  {n === 1 ? 'Light 1 star' : `Light ${n} stars`}
                </button>
              </>
            ) : n > 0 ? (
              <>
                <h1 class="title">{n === 1 ? '1 star to light tonight' : `${n} stars to light tonight`}</h1>
                <button type="button" class="big-btn" data-testid="start" onClick={start}>
                  Light them
                </button>
              </>
            ) : (
              <>
                <div class="glim-row">
                  <Glim size={56} />
                  <div>
                    <h1 class="title">Your stars are resting</h1>
                    <p class="sub">All done for today. Come back tomorrow!</p>
                  </div>
                </div>
              </>
            )}
            {firstNight && !s.status.enabled && (
              <button type="button" class="link-btn" onClick={() => setView('join')} data-testid="home-join">
                Already on another device? Join a family
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

const ICON = `${import.meta.env.BASE_URL}apple-touch-icon.png`;

function ShareIcon() {
  return (
    <svg width="26" height="26" viewBox="0 0 26 26" aria-hidden="true">
      <path d="M9 10H7a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-9a2 2 0 0 0-2-2h-2" fill="none" stroke="#2f7cf6" stroke-width="2" stroke-linecap="round" />
      <path d="M13 16V3M9 7l4-4 4 4" fill="none" stroke="#2f7cf6" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />
    </svg>
  );
}
function AddIcon() {
  return (
    <svg width="26" height="26" viewBox="0 0 26 26" aria-hidden="true">
      <rect x="3" y="3" width="20" height="20" rx="5" fill="none" stroke="currentColor" stroke-width="2" />
      <path d="M13 8v10M8 13h10" stroke="currentColor" stroke-width="2" stroke-linecap="round" />
    </svg>
  );
}

function InstallSteps({ last }: { last: string }) {
  return (
    <ol class="install-steps">
      <li>
        <span class="n">1</span>
        <div>
          <b>Tap Share</b>
          <small>At the bottom of Safari</small>
        </div>
        <span class="pic">
          <ShareIcon />
        </span>
      </li>
      <li>
        <span class="n">2</span>
        <div>
          <b>Add to Home Screen</b>
          <small>Scroll down a little to find it, then tap Add</small>
        </div>
        <span class="pic">
          <AddIcon />
        </span>
      </li>
      <li>
        <span class="n">3</span>
        <div>
          <b>Open Facts</b>
          <small>{last}</small>
        </div>
        <span class="pic app">
          <img src={ICON} alt="" width="34" height="34" />
          <span>Facts</span>
        </span>
      </li>
    </ol>
  );
}

function InstallHint({ joinKey, onContinue }: { joinKey: string | null; onContinue: () => void }) {
  const [copied, setCopied] = useState(false);
  const code = joinKey ? formatFamilyKey(joinKey) : '';
  return (
    <div class="screen">
      <StarDust seed="install" />
      <div class="install" data-testid="install-hint">
        <div class="install-brand">
          <img src={ICON} alt="" width="36" height="36" />
          <span>Fast Fluency</span>
        </div>
        {joinKey ? (
          <>
            <h1 class="title">Join your family on this phone</h1>
            <p class="lede">Copy your family code, then add the app and join from inside it.</p>
            <div class="install-code">
              <div class="code" data-testid="install-code">
                {code}
              </div>
              <button
                type="button"
                class="btn"
                onClick={async () => {
                  await navigator.clipboard?.writeText(code).then(() => setCopied(true), () => undefined);
                }}
              >
                {copied ? 'Copied ✓' : 'Copy code'}
              </button>
            </div>
            <InstallSteps last="Then tap Join a family and paste the code" />
            <p class="muted small">Already installed? Just open it and join there (Grown-ups, then Devices, then Sync between devices).</p>
          </>
        ) : (
          <>
            <h1 class="title">Keep your stars on this phone</h1>
            <p class="lede">Add it to your Home Screen so progress stays on this phone. It works with no internet, too.</p>
            <InstallSteps last="It’s on your Home Screen now" />
            <button type="button" class="link-btn" onClick={onContinue}>
              Not now: practise in Safari (progress here won't carry over)
            </button>
          </>
        )}
      </div>
      <div class="share-pointer" aria-hidden="true">
        <span>Share is down here</span>
        <svg width="22" height="26" viewBox="0 0 22 26">
          <path d="M11 2v20M3 15l8 8 8-8" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" />
        </svg>
      </div>
    </div>
  );
}
