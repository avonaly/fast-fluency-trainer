import type { ComponentChildren } from 'preact';
import { useEffect, useId, useMemo, useRef, useState } from 'preact/hooks';
import type { Controller } from '../app/controller';
import type { SyncClient } from '../app/sync';
import { APP_VERSION, BUILD_BRANCH, BUILD_COMMIT, BUILD_TIME, ensurePersistence, isIOS, isStandalone, sw, type PersistInfo } from '../app/platform';
import { familyOrder } from '../core/deck';
import { dueCards } from '../core/plan';
import { cardStats, counts, learnState, type CardStats, type LearnState } from '../core/stats';
import { familyProgress } from '../core/unlock';
import { DEFAULT_DECK_SETTINGS, defaultSettings, type Card, type DeckFile, type DeckSettings, type Settings } from '../core/types';
import { backupOverdue, useController } from './App';
import { SyncPanel, useSync } from './SyncPanel';

const fmtDate = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : 'never';
const fmtSec = (ms: number | null) => (ms === null ? '–' : `${(ms / 1000).toFixed(1)} s`);
const pct = (x: number | null) => (x === null ? '–' : `${Math.round(x * 100)}%`);

/** Recommended values: the defaults a new install starts with. */
const REC = defaultSettings();

/** General settings shown in the parent view, in display units. */
const GENERAL: { key: string; label: string; unit?: string; min: number; max: number; get: (s: Settings) => number; patch: (v: number) => Partial<Settings> }[] = [
  { key: 'newPerDay', label: 'New facts per day', min: 0, max: 20, get: (s) => s.newPerDay, patch: (v) => ({ newPerDay: v }) },
  { key: 'maxReviewsPerSession', label: 'Max cards per session', min: 5, max: 200, get: (s) => s.maxReviewsPerSession, patch: (v) => ({ maxReviewsPerSession: v }) },
  { key: 'maxMinutesPerSession', label: 'Max minutes per session', min: 1, max: 60, get: (s) => s.maxMinutesPerSession, patch: (v) => ({ maxMinutesPerSession: v }) },
  {
    key: 'requestRetention',
    label: 'Target retention (%)',
    unit: '%',
    min: 70,
    max: 97,
    get: (s) => Math.round(s.requestRetention * 100),
    patch: (v) => ({ requestRetention: v / 100 }),
  },
];

const SPEED_KEYS = ['fastMs', 'slowMs', 'lapseMs', 'perExtraDigitMs'] as const;
const speedsDiffer = (ds: DeckSettings | undefined) => !!ds && SPEED_KEYS.some((k) => ds[k] !== DEFAULT_DECK_SETTINGS[k]);

export function Parent({ c, s, onClose }: { c: Controller; s: SyncClient; onClose: () => void }) {
  useController(c);
  useSync(s);
  const [persist, setPersist] = useState<PersistInfo | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const now = new Date();

  useEffect(() => {
    void ensurePersistence().then(setPersist);
  }, []);

  const stats = useMemo(() => cardStats(c.events), [c.events.length]);
  const n = counts(c.cards, c.states, c.events, c.settings, now);
  const due = new Set(dueCards(c.cards, c.states, c.settings, now).map((x) => x.id));
  const overdue = backupOverdue(c, s, now);

  const flash = (m: string) => {
    setMsg(m);
    window.setTimeout(() => setMsg(null), 4000);
  };

  return (
    <div class="parent" data-testid="parent">
      <header class="head">
        <div class="head-in">
          <h1>Grown-ups</h1>
          <button type="button" class={`btn ${s.role === 'parent' ? '' : 'primary'}`} onClick={onClose} data-testid="close-parent">
            {s.role === 'parent' ? 'Practise on this device' : 'Back to practice'}
          </button>
        </div>
      </header>
      {msg && (
        <div class="toast" role="status" data-testid="toast">
          {msg}
        </div>
      )}
      <div class="body" data-testid="parent-body">
      <div class="body-in">
      {sw.updateAvailable && (
        <div class="panel warn">
          A new version of the app is available.{' '}
          <button type="button" class="btn primary" onClick={() => void sw.apply()}>
            Update now
          </button>
        </div>
      )}
      {overdue && (
        <div class="panel warn" data-testid="backup-reminder">
          No backup for {c.settings.lastBackupAt ? 'over 14 days' : 'this device yet'}. iOS storage is best-effort: export a backup below and keep it in Files or iCloud Drive.
        </div>
      )}
      {isIOS() && !isStandalone() && (
        <div class="panel warn">You are in a Safari tab. Progress here is separate from the home-screen app.</div>
      )}

      <div class="dash">
        <div class="col">
      <h2>Today</h2>
      <div class="stats">
        <Stat n={n.dueToday} l="due today" />
        <Stat n={n.reviewsToday} l="answers today" />
        <Stat n={n.reviewsThisWeek} l="answers, last 7 days" />
        <Stat n={n.new} l="new (not seen)" />
        <Stat n={n.learning} l="learning (< 7 days)" />
        <Stat n={n.review} l="learned (≥ 7 days)" />
      </div>

      <h2>Progress</h2>
      <div class="legend">
        {(['locked', 'new', 'learning', 'learned', 'mastered', 'suspended'] as LearnState[]).map((s) => (
          <span key={s}>
            <i class={`s-${s}`} />
            {s === 'learning' ? 'learning (<7 d)' : s === 'learned' ? 'learned (≥7 d)' : s === 'mastered' ? 'mastered (≥30 d)' : s}
          </span>
        ))}
        <span>
          <i class="s-new s-due" />
          due today
        </span>
      </div>
      {c.decks.map((d) => (
        <DeckProgress key={d.deckId} c={c} deck={d} stats={stats} due={due} />
      ))}

        </div>
        <div class="col">
      <h2>Settings</h2>
      {(GENERAL.some((f) => f.get(c.settings) !== f.get(REC)) || c.decks.some((d) => speedsDiffer(c.settings.decks[d.deckId]))) && (
        <p class="muted small rec-legend" data-testid="rec-legend">
          <i class="rec-dot" /> marks a setting that differs from the recommended value.
        </p>
      )}
      <div class="panel">
        {GENERAL.map((f) => (
          <NumField
            key={f.key}
            label={f.label}
            value={f.get(c.settings)}
            rec={f.get(REC)}
            unit={f.unit}
            min={f.min}
            max={f.max}
            testId={`set-${f.key}`}
            onUse={() => void c.updateSettings(f.patch(f.get(REC)))}
            onSet={(v) => c.updateSettings(f.patch(v))}
          />
        ))}
      </div>
      {c.decks.map((d, i) => (
        <DeckSettingsPanel key={d.deckId} c={c} deck={d} first={i === 0} flash={flash} />
      ))}

      <h2>Sync between devices</h2>
      <SyncPanel s={s} flash={flash} />

      <h2>Backup and decks</h2>
      <div class="panel">
        <div class="field">
          <span>Last backed up</span>
          <b data-testid="last-backup">{fmtDate(c.settings.lastBackupAt)}</b>
        </div>
        <div class="btns" style={{ marginTop: '8px' }}>
          <button type="button" class="btn primary" data-testid="export" onClick={() => void exportBackup(c, flash)}>
            Export backup
          </button>
          <label class="btn">
            Import backup or deck…
            <input
              type="file"
              accept="application/json,.json"
              style={{ display: 'none' }}
              data-testid="import"
              onChange={(e) => {
                const f = (e.target as HTMLInputElement).files?.[0];
                (e.target as HTMLInputElement).value = '';
                if (f) void importFile(c, s, f, flash);
              }}
            />
          </label>
        </div>
        <p class="muted small">
          A backup holds decks, settings and every answer. On iPhone, Export opens the share sheet: choose “Save to Files”. Importing a deck file adds it or updates it in place, keeping progress on unchanged card ids.
        </p>
      </div>

      <h2>This device</h2>
      <div class="panel">
        <div class="field">
          <span>Persistent storage</span>
          <b data-testid="persist">
            {!persist ? '…' : !persist.supported ? 'not supported' : persist.persisted ? 'granted' : 'not granted (best-effort)'}
          </b>
        </div>
        {persist?.usage !== undefined && (
          <div class="field">
            <span>Storage used</span>
            <span>{(persist.usage / 1024).toFixed(0)} KB</span>
          </div>
        )}
        <div class="field">
          <span>Running as</span>
          <span>{isStandalone() ? 'home-screen app' : 'browser tab'}</span>
        </div>
        <div class="field">
          <span>App build</span>
          <span data-testid="version">
            {APP_VERSION}{' '}
            <span class="muted small">
              ({BUILD_COMMIT}, {fmtDate(BUILD_TIME)}
              {BUILD_BRANCH && BUILD_BRANCH !== 'main' ? `, preview of ${BUILD_BRANCH}` : ''})
            </span>
          </span>
        </div>
        <div class="field">
          <span>Offline</span>
          <span>{sw.registered ? (sw.offlineReady || navigator.serviceWorker?.controller ? 'ready' : 'installing…') : 'not available'}</span>
        </div>
        <SafeAreaInfo />
        <div class="field">
          <span>Answers logged</span>
          <span>{c.events.filter((e) => e.kind === 'review').length}</span>
        </div>
      </div>

      <h2>Reset</h2>
      <div class="panel">
        <p class="muted small">Puts every fact back to new and re-locks the later families. The answer history is kept (reset is recorded, not deleted). Export a backup first.</p>
        <button
          type="button"
          class="btn danger"
          onClick={async () => {
            if (!confirm('Reset all progress? Every fact goes back to new.')) return;
            if (!confirm('Are you sure? This cannot be undone from the app (only by importing a backup).')) return;
            await c.resetAll();
            flash('Progress reset.');
          }}
        >
          Reset all progress
        </button>
      </div>
        </div>
      </div>
      </div>
      </div>
    </div>
  );
}

/** Shows what the device reports for the top safe area, to diagnose iOS status-bar overlap. */
function SafeAreaInfo() {
  const probe = useRef<HTMLDivElement>(null);
  const [txt, setTxt] = useState('…');
  useEffect(() => {
    const el = probe.current;
    if (!el) return;
    const cs = getComputedStyle(el);
    const vv = window.visualViewport;
    setTxt(`top ${cs.paddingTop}, bottom ${cs.paddingBottom} · viewport ${innerWidth}×${innerHeight}${vv ? ` (offset ${Math.round(vv.offsetTop)})` : ''}`);
  }, []);
  return (
    <div class="field">
      <span>Safe area</span>
      <span class="small muted" data-testid="safe-area">
        <span ref={probe} style={{ position: 'absolute', visibility: 'hidden', paddingTop: 'env(safe-area-inset-top)', paddingBottom: 'env(safe-area-inset-bottom)' }} />
        {txt}
      </span>
    </div>
  );
}

function Stat({ n, l }: { n: number; l: string }) {
  return (
    <div class="stat">
      <div class="n">{n}</div>
      <div class="l">{l}</div>
    </div>
  );
}

/**
 * A number setting. `value` null means "off" (shown empty). With `rec`, a value
 * that differs from the recommended one is marked, with a "Use" link if `onUse` is given.
 * If `onSet` rejects, the input goes back to the saved value.
 */
function NumField({
  label,
  value,
  min,
  max,
  step = 1,
  rec,
  unit = '',
  placeholder,
  testId,
  onUse,
  onSet,
}: {
  label: ComponentChildren;
  value: number | null;
  min: number;
  max: number;
  step?: number;
  rec?: number;
  unit?: string;
  placeholder?: string;
  testId?: string;
  onUse?: () => void;
  onSet: (v: number) => void | Promise<unknown>;
}) {
  const id = useId();
  const changed = rec !== undefined && value !== rec;
  const shown = value === null ? '' : String(value);
  return (
    <div class={`field${changed ? ' changed' : ''}`} data-testid={testId}>
      <div class="field-label">
        <label for={id}>{label}</label>
        {changed && (
          <span class="rec" data-testid={testId && `${testId}-rec`}>
            Recommended: {rec}
            {unit}
            {onUse && (
              <button type="button" class="link-btn" onClick={onUse}>
                Use
              </button>
            )}
          </span>
        )}
      </div>
      <input
        id={id}
        type="number"
        inputMode="decimal"
        value={shown}
        placeholder={value === null ? (placeholder ?? 'off') : undefined}
        min={min}
        max={max}
        step={step}
        onChange={(e) => {
          const el = e.target as HTMLInputElement;
          const v = Number(el.value);
          if (el.value === '' || !Number.isFinite(v)) {
            el.value = shown;
            return;
          }
          void Promise.resolve(onSet(Math.min(max, Math.max(min, v)))).catch(() => {
            el.value = shown;
          });
        }}
      />
    </div>
  );
}

const ID_RE = /^(mul|add|sub)-(\d+)-(\d+)$/;
const OP_TITLE: Record<string, string> = { mul: 'Multiplication (row × column)', add: 'Addition (row + column)', sub: 'Subtraction (row − column)' };

function DeckProgress({ c, deck, stats, due }: { c: Controller; deck: DeckFile; stats: Map<string, CardStats>; due: Set<string> }) {
  const [sel, setSel] = useState<string | null>(null);
  const cards = c.cards.filter((x) => x.deckId === deck.deckId);
  const byOp = new Map<string, Card[]>();
  const other: Card[] = [];
  for (const card of cards) {
    const m = ID_RE.exec(card.id);
    if (!m) other.push(card);
    else {
      if (!byOp.has(m[1])) byOp.set(m[1], []);
      byOp.get(m[1])!.push(card);
    }
  }
  const selected = sel ? cards.find((x) => x.id === sel) : null;
  const cell = (card: Card | undefined) => {
    if (!card) return <td class="s-none" />;
    const ls = learnState(card, c.states, c.settings);
    return (
      <td
        key={card.id}
        class={`cell s-${ls} ${due.has(card.id) ? 's-due' : ''} ${sel === card.id ? 'sel' : ''}`}
        title={card.prompt}
        onClick={() => setSel(sel === card.id ? null : card.id)}
      />
    );
  };
  const fams = familyOrder(cards);
  const next = fams.find((f) => !c.settings.unlockedFamilies.includes(f));
  return (
    <div class="panel">
      <h3 style={{ marginTop: 0 }}>{deck.name}</h3>
      {[...byOp.entries()].map(([op, list]) => {
        const map = new Map(list.map((x) => [`${ID_RE.exec(x.id)![2]}-${ID_RE.exec(x.id)![3]}`, x]));
        const rows = [...new Set(list.map((x) => Number(ID_RE.exec(x.id)![2])))].sort((a, b) => a - b);
        const cols = [...new Set(list.map((x) => Number(ID_RE.exec(x.id)![3])))].sort((a, b) => a - b);
        return (
          <div key={op}>
            <div class="muted small">{OP_TITLE[op]}</div>
            <div class="grid-wrap">
              <table class="grid" data-testid={`grid-${op}`}>
                <thead>
                  <tr>
                    <th />
                    {cols.map((y) => (
                      <th key={y}>{y}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((x) => (
                    <tr key={x}>
                      <th>{x}</th>
                      {cols.map((y) => cell(map.get(`${x}-${y}`)))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        );
      })}
      {other.length > 0 && (
        <table class="grid">
          <tbody>
            <tr>{other.map((x) => cell(x))}</tr>
          </tbody>
        </table>
      )}
      {selected && <CardDetail c={c} card={selected} st={stats.get(selected.id)} />}

      <h3>Families</h3>
      {fams.map((f) => {
        const unlocked = c.settings.unlockedFamilies.includes(f);
        const susp = c.settings.suspendedFamilies.includes(f);
        const p = familyProgress(cards, f, c.states, c.settings);
        return (
          <div class="fam" key={f}>
            <span style={{ flex: 1 }}>
              {deck.familyNames?.[f] ?? f} <span class="muted small">{susp ? 'suspended' : unlocked ? '' : 'locked'}</span>
            </span>
            {unlocked && (
              <span class="bar" title={`${Math.round(p * 100)}% learned`}>
                <div style={{ width: `${p * 100}%` }} />
              </span>
            )}
            <button type="button" class="btn small" onClick={() => void c.toggleSuspendFamily(f)}>
              {susp ? 'Resume' : 'Suspend'}
            </button>
          </div>
        );
      })}
      {next && (
        <div class="btns" style={{ marginTop: '10px' }}>
          <button type="button" class="btn" onClick={() => void c.unlockNext(deck.deckId)}>
            Unlock next family now ({deck.familyNames?.[next] ?? next})
          </button>
        </div>
      )}
    </div>
  );
}

function CardDetail({ c, card, st }: { c: Controller; card: Card; st: CardStats | undefined }) {
  const s = c.states.get(card.id);
  const susp = c.settings.suspendedCards.includes(card.id);
  return (
    <div class="panel" style={{ background: 'var(--bg)' }}>
      <b>
        {card.prompt} = {card.answer}
      </b>
      <div class="small">
        Accuracy (first try each day): {pct(st?.accuracy ?? null)} · median time: {fmtSec(st?.medianMs ?? null)} · answers: {st?.attempts ?? 0}
      </div>
      {s && (
        <div class="small muted">
          Stability {s.stability.toFixed(1)} d · next due {fmtDate(s.due)} · lapses {s.lapses} · {s.consecutiveCorrect} correct in a row
        </div>
      )}
      <button type="button" class="btn small" style={{ marginTop: '6px' }} onClick={() => void c.toggleSuspendCard(card.id)}>
        {susp ? 'Resume card' : 'Suspend card'}
      </button>
    </div>
  );
}

function GradeBadge({ grade }: { grade: 'Easy' | 'Good' | 'Hard' | 'Again' }) {
  return <span class={`grade g-${grade.toLowerCase()}`}>{grade}</span>;
}

function DeckSettingsPanel({ c, deck, first, flash }: { c: Controller; deck: DeckFile; first: boolean; flash: (m: string) => void }) {
  const ds: DeckSettings = c.settings.decks[deck.deckId];
  if (!ds) return null;
  const set = (patch: Partial<DeckSettings>) =>
    c.updateSettings({ decks: { ...c.settings.decks, [deck.deckId]: { ...ds, ...patch } } }).catch((e: unknown) => {
      flash(e instanceof Error ? e.message : String(e));
      throw e;
    });
  const sec = (ms: number | undefined) => (ms === undefined ? null : ms / 1000);
  const recSec = (k: 'fastMs' | 'slowMs' | 'lapseMs') => DEFAULT_DECK_SETTINGS[k]! / 1000;
  const useRecommended = () => {
    const { fastMs, slowMs, lapseMs, perExtraDigitMs } = DEFAULT_DECK_SETTINGS;
    void set({ fastMs, slowMs, lapseMs, perExtraDigitMs }).catch(() => {});
  };
  return (
    <div class="panel">
      <div class="field">
        <b>{deck.name}</b>
        <span class="btns">
          {!first && (
            <button
              type="button"
              class="btn small"
              onClick={() => c.updateSettings({ deckOrder: [deck.deckId, ...c.settings.deckOrder.filter((d) => d !== deck.deckId)] })}
            >
              New facts from here first
            </button>
          )}
          {first && <span class="muted small">new facts come from here first</span>}
        </span>
      </div>
      <label class="field">
        <span>Include in practice</span>
        <input type="checkbox" checked={ds.enabled} onChange={(e) => set({ enabled: (e.target as HTMLInputElement).checked })} />
      </label>
      <NumField
        label={
          <>
            <GradeBadge grade="Easy" /> up to (s)
          </>
        }
        value={sec(ds.fastMs)}
        rec={recSec('fastMs')}
        unit=" s"
        testId={`${deck.deckId}-fast`}
        min={0.5}
        max={20}
        step={0.25}
        onSet={(v) => set({ fastMs: Math.round(v * 1000) })}
      />
      <NumField
        label={
          <>
            <GradeBadge grade="Good" /> up to (s)
          </>
        }
        value={sec(ds.slowMs)}
        rec={recSec('slowMs')}
        unit=" s"
        testId={`${deck.deckId}-slow`}
        min={1}
        max={30}
        step={0.25}
        onSet={(v) => set({ slowMs: Math.round(v * 1000) })}
      />
      <NumField
        label={
          <>
            <GradeBadge grade="Hard" /> up to (s)
          </>
        }
        value={sec(ds.lapseMs)}
        rec={recSec('lapseMs')}
        unit=" s"
        placeholder="no limit"
        testId={`${deck.deckId}-lapse`}
        min={1.5}
        max={30}
        step={0.25}
        onSet={(v) => set({ lapseMs: Math.round(v * 1000) })}
      />
      {ds.perExtraDigitMs !== DEFAULT_DECK_SETTINGS.perExtraDigitMs && (
        <div class="field changed">
          <div class="field-label">
            <span>Extra time per answer digit</span>
            <span class="rec">Recommended: {DEFAULT_DECK_SETTINGS.perExtraDigitMs / 1000} s</span>
          </div>
          <b>{ds.perExtraDigitMs / 1000} s</b>
        </div>
      )}
      {speedsDiffer(ds) && (
        <div class="btns" style={{ marginTop: '8px' }}>
          <button type="button" class="btn small" data-testid={`${deck.deckId}-use-recommended`} onClick={useRecommended}>
            Use recommended speeds
          </button>
        </div>
      )}
      <p class="muted small speed-note">
        {ds.lapseMs === undefined ? (
          <>
            Correct answers slower than <GradeBadge grade="Good" /> are rated <GradeBadge grade="Hard" /> (no <GradeBadge grade="Again" /> cutoff).{' '}
          </>
        ) : (
          <>
            Correct answers slower than <GradeBadge grade="Hard" /> (up to 30 s) are rated <GradeBadge grade="Again" /> and quietly shown again later in the session.{' '}
          </>
        )}
        Over 30 s counts as interrupted (<GradeBadge grade="Good" />). Multi-digit answers get +{ds.perExtraDigitMs / 1000} s per extra digit.
      </p>
    </div>
  );
}

async function exportBackup(c: Controller, flash: (m: string) => void) {
  const b = c.backup();
  const json = JSON.stringify(b);
  const name = `fast-fluency-backup-${b.exportedAt.slice(0, 10)}.json`;
  const file = new File([json], name, { type: 'application/json' });
  const nav = navigator as Navigator & { canShare?: (d: ShareData) => boolean };
  try {
    if (nav.canShare?.({ files: [file] }) && nav.share) {
      await nav.share({ files: [file], title: name });
    } else {
      const url = URL.createObjectURL(file);
      const a = document.createElement('a');
      a.href = url;
      a.download = name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
    }
    await c.markBackedUp();
    flash(`Backup saved (${name}).`);
  } catch (e) {
    if ((e as Error).name !== 'AbortError') flash(`Backup failed: ${(e as Error).message}`);
  }
}

async function importFile(c: Controller, s: SyncClient, f: File, flash: (m: string) => void) {
  try {
    const data = JSON.parse(await f.text());
    if (data && data.app) {
      const msg = s.status.enabled
        ? 'Restore this backup? Its answers are merged into the family’s progress and its settings replace the current ones.'
        : 'Restore this backup? It replaces all decks, settings and progress on this device.';
      if (!confirm(msg)) return;
      await c.restore(data);
      await s.afterRestore();
      flash('Backup restored.');
    } else {
      const d = await c.importDeck(data);
      flash(`Deck “${d.name}” imported (${d.cards.length} cards).`);
    }
  } catch (e) {
    flash(`Import failed: ${(e as Error).message}`);
  }
}
