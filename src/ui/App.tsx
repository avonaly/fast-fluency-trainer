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

  if (view === 'parent') return <Parent c={c} s={s} onClose={() => setView('home')} onStartPadPractice={() => setView('pad')} />;

  if (isIOS() && !isStandalone() && !installDismissed)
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
            <p>Paste the link or code from the device that already has sync turned on (Grown-ups → Sync between devices → Add a device).</p>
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
        <div class="topbar">
          <div style={{ flex: 1 }} />
          {gate}
        </div>
        <div class="center" data-testid="done">
          <div class="emoji">⭐</div>
          <h1 class="title">Well done!</h1>
          <p class="sub">{lastCount === 1 ? 'You practised 1 fact.' : `You practised ${lastCount} facts.`}</p>
          <p class="sub">That's all for now.</p>
          <button type="button" class="big-btn" style={{ fontSize: '24px', marginTop: '20px' }} onClick={() => setView('home')}>
            Finish
          </button>
        </div>
      </div>
    );

  const plan = c.plan();
  const n = plan.queue.length;
  return (
    <div class="screen">
      <div class="topbar">
        <div style={{ flex: 1 }} />
        {gate}
      </div>
      <div class="center" data-testid="home">
        {n > 0 ? (
          <>
            <div class="emoji">🌱</div>
            <h1 class="title">Ready to practise?</h1>
            <p class="sub">{n === 1 ? '1 card today' : `${n} cards today`}</p>
            <button
              type="button"
              class="big-btn"
              data-testid="start"
              onClick={() => {
                c.startSession();
                setView('study');
              }}
            >
              Start
            </button>
          </>
        ) : (
          <>
            <div class="emoji">🌙</div>
            <h1 class="title">All done for today</h1>
            <p class="sub">See you tomorrow!</p>
          </>
        )}
        {c.events.length === 0 && !s.status.enabled && (
          <button type="button" class="link-btn" onClick={() => setView('join')} data-testid="home-join">
            Already on another device? Join a family
          </button>
        )}
      </div>
    </div>
  );
}

function InstallHint({ joinKey, onContinue }: { joinKey: string | null; onContinue: () => void }) {
  const [copied, setCopied] = useState(false);
  if (joinKey)
    return (
      <div class="screen">
        <div class="install" data-testid="install-hint">
          <h1 class="title" style={{ fontSize: '26px', textAlign: 'center' }}>
            Join a family on this device
          </h1>
          <p>Safari and the home-screen app keep separate data, so join from inside the app:</p>
          <ol>
            <li>
              Copy the family code:
              <div class="code" data-testid="install-code">
                {formatFamilyKey(joinKey)}
              </div>
              <button
                type="button"
                class="btn"
                onClick={async () => {
                  await navigator.clipboard?.writeText(formatFamilyKey(joinKey)).then(() => setCopied(true), () => undefined);
                }}
              >
                {copied ? 'Copied ✓' : 'Copy code'}
              </button>
            </li>
            <li>
              Tap <b>Share</b> <span aria-hidden="true">(□↑)</span>, then <b>Add to Home Screen</b>.
            </li>
            <li>
              Open <b>Facts</b> from the home screen, tap <b>Join a family</b> and paste the code.
            </li>
          </ol>
          <p class="muted small">If the app is already installed, just open it and join there (Grown-ups → Sync between devices).</p>
        </div>
      </div>
    );
  return (
    <div class="screen">
      <div class="install" data-testid="install-hint">
        <div class="emoji" style={{ textAlign: 'center' }}>
          📲
        </div>
        <h1 class="title" style={{ fontSize: '26px', textAlign: 'center' }}>
          Add to Home Screen first
        </h1>
        <p>This app keeps its progress on this device. Install it before practising, because Safari and the home-screen app keep separate data, and Safari may clear data for sites not used for a week.</p>
        <ol>
          <li>
            Tap the <b>Share</b> button <span aria-hidden="true">(□↑)</span> in Safari.
          </li>
          <li>
            Choose <b>Add to Home Screen</b>, then <b>Add</b>.
          </li>
          <li>
            Open <b>Facts</b> from the home screen.
          </li>
        </ol>
        <button type="button" class="link-btn" onClick={onContinue}>
          Use in Safari anyway (progress here won't carry over)
        </button>
      </div>
    </div>
  );
}
