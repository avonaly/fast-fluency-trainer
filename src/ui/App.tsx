import { useEffect, useState } from 'preact/hooks';
import type { Controller } from '../app/controller';
import { isIOS, isStandalone, sw } from '../app/platform';
import { HoldButton } from './HoldButton';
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

export function backupOverdue(c: Controller, now = new Date()): boolean {
  const reviews = c.events.length;
  if (!reviews) return false;
  const last = c.settings.lastBackupAt ? Date.parse(c.settings.lastBackupAt) : null;
  if (last === null) return c.events.some((e) => now.getTime() - Date.parse(e.ts) > BACKUP_REMINDER_DAYS * 86_400_000) || reviews > 200;
  return now.getTime() - last > BACKUP_REMINDER_DAYS * 86_400_000;
}

type View = 'home' | 'study' | 'done' | 'parent';

export function App({ c }: { c: Controller }) {
  useController(c);
  const [view, setView] = useState<View>('home');
  const [lastCount, setLastCount] = useState(0);
  const [installDismissed, setInstallDismissed] = useState(false);

  if (view === 'parent') return <Parent c={c} onClose={() => setView('home')} />;

  if (isIOS() && !isStandalone() && !installDismissed) return <InstallHint onContinue={() => setInstallDismissed(true)} />;

  if (view === 'study' && c.session)
    return (
      <Study
        c={c}
        onParent={() => {
          void c.endSession();
          setView('parent');
        }}
        onDone={() => {
          setLastCount(c.session?.attempts ?? 0);
          void c.endSession();
          setView('done');
        }}
      />
    );

  const gate = <HoldButton onHold={() => setView('parent')} dot={backupOverdue(c) || sw.updateAvailable} />;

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
      </div>
    </div>
  );
}

function InstallHint({ onContinue }: { onContinue: () => void }) {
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
