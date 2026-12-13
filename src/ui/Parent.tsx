import type { ComponentChildren } from 'preact';
import { useEffect, useId, useMemo, useRef, useState } from 'preact/hooks';
import type { Controller } from '../app/controller';
import type { SyncClient } from '../app/sync';
import { APP_VERSION, BUILD_BRANCH, BUILD_COMMIT, BUILD_TIME, ensurePersistence, isIOS, isStandalone, sw, type PersistInfo } from '../app/platform';
import { dayKey, daysAgoStart } from '../core/day';
import { familyOrder } from '../core/deck';
import { dueCards } from '../core/plan';
import { cardStats, counts, learnState, recentCards, type CardStats, type LearnState, type RecentCard } from '../core/stats';
import { familyProgress } from '../core/unlock';
import {
  Again,
  DEFAULT_DECK_SETTINGS,
  defaultSettings,
  Easy,
  Good,
  Hard,
  type Card,
  type DeckFile,
  type DeckSettings,
  type Grade,
  type Settings,
} from '../core/types';
import { backupOverdue, useController } from './App';
import { SyncPanel, useSync } from './SyncPanel';

const fmtDate = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : 'never';
const fmtShortDate = (iso: string, now: Date) => {
  const d = new Date(iso);
  return d.toLocaleDateString(undefined, {
    day: 'numeric',
    month: 'short',
    ...(d.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }),
  });
};
const fmtDue = (iso: string, isDue: boolean, now: Date) => {
  if (!isDue) return `Next due ${fmtShortDate(iso, now)}`;
  const d = new Date(iso);
  const dueDay = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  return dueDay < today ? `Due today (since ${fmtShortDate(iso, now)})` : 'Due today';
};
const fmtSec = (ms: number | null) => (ms === null ? '–' : `${(ms / 1000).toFixed(1)} s`);
const pct = (x: number | null) => (x === null ? '–' : `${Math.round(x * 100)}%`);

const INITIAL_RECENT = 12;
const MAX_RECENT = 40;
type GradeName = 'Easy' | 'Good' | 'Hard' | 'Again';
const GRADE_NAME: Record<Grade, GradeName> = { [Again]: 'Again', [Hard]: 'Hard', [Good]: 'Good', [Easy]: 'Easy' };

function fmtRecentDay(day: string, now: Date, dayStartHour: number): string {
  if (day === dayKey(now, dayStartHour)) return 'Today';
  if (day === dayKey(daysAgoStart(now, 1, dayStartHour), dayStartHour)) return 'Yesterday';
  const [y, m, d] = day.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  return dt.toLocaleDateString(undefined, {
    day: 'numeric',
    month: 'short',
    ...(y === now.getFullYear() ? {} : { year: 'numeric' }),
  });
}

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

type Tab = 'going' | 'facts' | 'plan' | 'devices';
const TABS: [Tab, string][] = [
  ['going', 'How it’s going'],
  ['facts', 'Every fact'],
  ['plan', 'Plan'],
  ['devices', 'Devices'],
];

const STATE_LABEL: Record<LearnState, string> = {
  locked: 'not unlocked yet',
  new: 'not started',
  learning: 'practising',
  learned: 'knows it (7+ days)',
  mastered: 'knows it well (30+ days)',
  suspended: 'skipped for now',
};

function summaryLine(n: ReturnType<typeof counts>): string {
  if (n.reviewsThisWeek === 0) return 'No practice yet this week. A few minutes a day is plenty.';
  const today = n.reviewsToday === 0 ? 'No practice yet today' : n.reviewsToday === 1 ? '1 answer today' : `${n.reviewsToday} answers today`;
  return `${today}, ${n.reviewsThisWeek} this week. ${n.review === 1 ? '1 fact is' : `${n.review} facts are`} known for a week or more.`;
}

const SPEED_KEYS = ['fastMs', 'slowMs', 'lapseMs'] as const;
const speedsDiffer = (ds: DeckSettings | undefined) => !!ds && SPEED_KEYS.some((k) => ds[k] !== DEFAULT_DECK_SETTINGS[k]);

export function Parent({
  c,
  s,
  onClose,
  onStartPadPractice,
}: {
  c: Controller;
  s: SyncClient;
  onClose: () => void;
  onStartPadPractice: () => void;
}) {
  useController(c);
  useSync(s);
  const [persist, setPersist] = useState<PersistInfo | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const now = new Date();

  useEffect(() => {
    void ensurePersistence().then(setPersist);
  }, []);

  const stats = useMemo(() => cardStats(c.events), [c.events.length]);
  const recent = useMemo(
    () => recentCards(c.cards, c.events, c.settings, MAX_RECENT),
    [c.cards, c.events, c.events.length, c.settings.dayStartHour],
  );
  const n = counts(c.cards, c.states, c.events, c.settings, now);
  const due = new Set(dueCards(c.cards, c.states, c.settings, now).map((x) => x.id));
  const overdue = backupOverdue(c, s, now);
  const deckExtraValues = c.decks.map((d) => c.settings.decks[d.deckId]?.perExtraDigitMs ?? DEFAULT_DECK_SETTINGS.perExtraDigitMs);
  const decksShareExtra = deckExtraValues.length === 0 || deckExtraValues.every((v) => v === deckExtraValues[0]);
  const sharedExtraMs = decksShareExtra ? (deckExtraValues[0] ?? DEFAULT_DECK_SETTINGS.perExtraDigitMs) : null;
  const extraDiffers = deckExtraValues.some((v) => v !== DEFAULT_DECK_SETTINGS.perExtraDigitMs);

  const flash = (m: string) => {
    setMsg(m);
    window.setTimeout(() => setMsg(null), 4000);
  };
  const [tab, setTab] = useState<Tab>('going');
  const bodyRef = useRef<HTMLDivElement>(null);
  const go = (t: Tab) => {
    setTab(t);
    bodyRef.current?.scrollTo({ top: 0 });
  };
  const rec = (GENERAL.some((f) => f.get(c.settings) !== f.get(REC)) || extraDiffers || c.decks.some((d) => speedsDiffer(c.settings.decks[d.deckId]))) && (
    <p class="muted small rec-legend" data-testid="rec-legend">
      <i class="rec-dot" /> marks a setting that differs from the recommended value.
    </p>
  );
  const numField = (f: (typeof GENERAL)[number]) => (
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
  );

  return (
    <div class="parent" data-testid="parent">
      <header class="head">
        <div class="head-in">
          <h1>Grown-ups</h1>
          <button type="button" class={`btn ${s.role === 'parent' ? '' : 'primary'}`} onClick={onClose} data-testid="close-parent">
            {s.role === 'parent' ? 'Practise on this device' : 'Back to practice'}
          </button>
        </div>
        <nav class="tabs" role="tablist" aria-label="Sections">
          {TABS.map(([id, label]) => (
            <button key={id} type="button" role="tab" aria-selected={tab === id} data-testid={`tab-${id}`} onClick={() => go(id)}>
              {label}
            </button>
          ))}
        </nav>
      </header>
      {msg && (
        <div class="toast" role="status" data-testid="toast">
          {msg}
        </div>
      )}
      <div class="body" data-testid="parent-body" ref={bodyRef}>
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
              No backup for {c.settings.lastBackupAt ? 'over 14 days' : 'this device yet'}. iOS storage is best-effort: export a backup under Devices and keep it in
              Files or iCloud Drive.
            </div>
          )}
          {isIOS() && !isStandalone() && <div class="panel warn">You are in a Safari tab. Progress here is separate from the home-screen app.</div>}

          {tab === 'going' && (
            <div class="dash">
              <div class="col">
                <h2>Today</h2>
                <p class="summary-line">{summaryLine(n)}</p>
                <div class="stats">
                  <Stat n={n.dueToday} l="due today" />
                  <Stat n={n.reviewsToday} l="answers today" />
                  <Stat n={n.reviewsThisWeek} l="answers this week" />
                  <Stat n={n.new} l="not started" />
                  <Stat n={n.learning} l="practising" />
                  <Stat n={n.review} l="knows it (7+ days)" />
                </div>
                <RecentCardsPanel items={recent} now={now} dayStartHour={c.settings.dayStartHour} />
              </div>
              <div class="col">
                <h2>Constellations</h2>
                <p class="muted small">
                  Each times table or group of sums is a constellation in your child's sky. A star lights up once a fact is remembered for a week.
                </p>
                {c.decks.map((d) => (
                  <ConstellationList key={d.deckId} c={c} deck={d} />
                ))}
              </div>
            </div>
          )}

          {tab === 'facts' && (
            <>
              <h2>Every fact</h2>
              <div class="legend">
                {(['locked', 'new', 'learning', 'learned', 'mastered', 'suspended'] as LearnState[]).map((st) => (
                  <span key={st}>
                    <i class={`s-${st}`} />
                    {STATE_LABEL[st]}
                  </span>
                ))}
                <span>
                  <i class="s-new s-due" />
                  due today
                </span>
              </div>
              {c.decks.map((d) => (
                <DeckProgress key={d.deckId} c={c} deck={d} stats={stats} due={due} now={now} />
              ))}
            </>
          )}

          {tab === 'plan' && (
            <>
              <h2>Daily practice</h2>
              {rec}
              <div class="panel">{GENERAL.filter((f) => f.key !== 'requestRetention').map(numField)}</div>
              <h2>What to practise</h2>
              <p class="muted small">
                New steps unlock one at a time, once the current ones are known. You can skip a step for now, or unlock the next one early.
              </p>
              {c.decks.map((d) => (
                <FamiliesPanel key={d.deckId} c={c} deck={d} />
              ))}
              <details class="advanced" data-testid="advanced-plan">
                <summary>Advanced: memory target and answer speeds</summary>
                <div class="panel">{GENERAL.filter((f) => f.key === 'requestRetention').map(numField)}</div>
                <NumberPadPanel c={c} sharedExtraMs={sharedExtraMs} now={now} flash={flash} onStart={onStartPadPractice} />
                {c.decks.map((d, i) => (
                  <DeckSettingsPanel key={d.deckId} c={c} deck={d} first={i === 0} decksShareExtra={decksShareExtra} flash={flash} />
                ))}
              </details>
            </>
          )}

          {tab === 'devices' && (
            <>
              <h2>Sync between devices</h2>
              <SyncPanel s={s} flash={flash} />

      <h2>Backup and decks</h2>
      <div class="panel">
        <div class="field">
          <span>Last backed up</span>
          <b data-testid="last-backup">{fmtDate(c.settings.lastBackupAt)}</b>
        </div>
        <div class="btns pair" style={{ marginTop: '8px' }}>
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

      <details class="advanced" data-testid="advanced-devices">
      <summary>Advanced: this device and reset</summary>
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
      </details>
            </>
          )}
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

function RecentCardsPanel({ items, now, dayStartHour }: { items: RecentCard[]; now: Date; dayStartHour: number }) {
  const [expanded, setExpanded] = useState(false);
  const shown = expanded ? items : items.slice(0, INITIAL_RECENT);
  const today = dayKey(now, dayStartHour);
  const groups: { day: string; items: RecentCard[] }[] = [];
  for (const item of shown) {
    const prev = groups[groups.length - 1];
    if (prev && prev.day === item.day) prev.items.push(item);
    else groups.push({ day: item.day, items: [item] });
  }
  const showDayHeaders = groups.some((g) => g.day !== today);

  return (
    <div class="panel recent-panel" data-testid="recent-cards">
      <div class="recent-head">
        <b>Recently completed</b>
        {items.length > INITIAL_RECENT && (
          <button
            type="button"
            class="recent-toggle"
            data-testid="recent-toggle"
            onClick={() => setExpanded((x) => !x)}
          >
            {expanded ? 'Show fewer' : `Show more (${items.length - INITIAL_RECENT})`}
          </button>
        )}
      </div>
      {items.length === 0 ? (
        <p class="muted small recent-empty">No cards completed yet.</p>
      ) : (
        groups.map((g) => (
          <div class="recent-group" key={g.day} data-testid="recent-group">
            {showDayHeaders && (
              <div class="muted small recent-day" data-testid="recent-day">
                {fmtRecentDay(g.day, now, dayStartHour)}
              </div>
            )}
            <div class="recent-chips">
              {g.items.map((item) => (
                <div class="recent-chip" key={item.card.id} data-testid="recent-chip">
                  <div class="recent-fact">
                    {item.card.prompt} = {item.card.answer}
                  </div>
                  <div class="recent-meta">
                    <GradeBadge grade={GRADE_NAME[item.rating]} />
                    <span class="muted">{fmtSec(item.latencyMs)}</span>
                    {item.attempts > 1 && <span class="muted">{item.attempts} tries</span>}
                  </div>
                </div>
              ))}
            </div>
          </div>
        ))
      )}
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

function DeckProgress({
  c,
  deck,
  stats,
  due,
  now,
}: {
  c: Controller;
  deck: DeckFile;
  stats: Map<string, CardStats>;
  due: Set<string>;
  now: Date;
}) {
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
  return (
    <div class="panel">
      <h3 style={{ marginTop: 0 }}>{deck.name}</h3>
      {[...byOp.entries()].map(([op, list]) => {
        const map = new Map(list.map((x) => [`${ID_RE.exec(x.id)![2]}-${ID_RE.exec(x.id)![3]}`, x]));
        const rows = [...new Set(list.map((x) => Number(ID_RE.exec(x.id)![2])))].sort((a, b) => a - b);
        const cols = [...new Set(list.map((x) => Number(ID_RE.exec(x.id)![3])))].sort((a, b) => a - b);
        return (
          <div class="op-grid" key={op}>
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
            {selected && list.some((x) => x.id === selected.id) && (
              <CardDetail
                c={c}
                card={selected}
                st={stats.get(selected.id)}
                isDue={due.has(selected.id)}
                now={now}
                onClose={() => setSel(null)}
              />
            )}
          </div>
        );
      })}
      {other.length > 0 && (
        <div class="op-grid">
          <table class="grid">
            <tbody>
              <tr>{other.map((x) => cell(x))}</tr>
            </tbody>
          </table>
          {selected && other.some((x) => x.id === selected.id) && (
            <CardDetail
              c={c}
              card={selected}
              st={stats.get(selected.id)}
              isDue={due.has(selected.id)}
              now={now}
              onClose={() => setSel(null)}
            />
          )}
        </div>
      )}

    </div>
  );
}

/** Steps (fact families) of one deck: skip for now, bring back, unlock the next one. */
function FamiliesPanel({ c, deck }: { c: Controller; deck: DeckFile }) {
  const cards = c.cards.filter((x) => x.deckId === deck.deckId);
  const fams = familyOrder(cards);
  const next = fams.find((f) => !c.settings.unlockedFamilies.includes(f));
  const unlockedCount = fams.filter((f) => c.settings.unlockedFamilies.includes(f)).length;
  return (
    <div class="panel">
      <details class="families" open>
        <summary>
          <span>{deck.name}</span>
          <span class="muted small">
            {unlockedCount} of {fams.length} unlocked
          </span>
        </summary>
        <div class="families-body">
          {fams.map((f) => {
            const unlocked = c.settings.unlockedFamilies.includes(f);
            const susp = c.settings.suspendedFamilies.includes(f);
            const p = familyProgress(cards, f, c.states, c.settings);
            return (
              <div class="fam" key={f}>
                <div class="fam-info">
                  <span>{deck.familyNames?.[f] ?? f}</span>
                  {(susp || !unlocked) && <span class="muted small">{susp ? 'skipped for now' : 'not unlocked yet'}</span>}
                </div>
                {unlocked && (
                  <span class="bar" title={`${Math.round(p * 100)}% known`}>
                    <div style={{ width: `${p * 100}%` }} />
                  </span>
                )}
                <button type="button" class="btn small" onClick={() => void c.toggleSuspendFamily(f)}>
                  {susp ? 'Bring back' : 'Skip for now'}
                </button>
              </div>
            );
          })}
          {next && (
            <div class="btns" style={{ marginTop: '10px' }}>
              <button type="button" class="btn" onClick={() => void c.unlockNext(deck.deckId)}>
                Unlock next: {deck.familyNames?.[next] ?? next}
              </button>
            </div>
          )}
        </div>
      </details>
    </div>
  );
}

/** One line per unlocked constellation: how many of its stars are lit. */
function ConstellationList({ c, deck }: { c: Controller; deck: DeckFile }) {
  const cards = c.cards.filter((x) => x.deckId === deck.deckId);
  const fams = familyOrder(cards).filter((f) => c.settings.unlockedFamilies.includes(f));
  if (!fams.length) return null;
  return (
    <div class="panel con-list" data-testid={`constellations-${deck.deckId}`}>
      <h3 style={{ marginTop: 0 }}>{deck.name}</h3>
      {fams.map((f) => {
        const fc = cards.filter((x) => x.family === f);
        const lit = fc.filter((x) => {
          const st = learnState(x, c.states, c.settings);
          return st === 'learned' || st === 'mastered';
        }).length;
        const susp = c.settings.suspendedFamilies.includes(f);
        return (
          <div class="fam" key={f}>
            <div class="fam-info">
              <span>{deck.familyNames?.[f] ?? f}</span>
              <span class="muted small">{susp ? 'skipped for now' : lit === fc.length ? 'all known' : `${lit} of ${fc.length} known`}</span>
            </div>
            <span class="bar" title={`${lit} of ${fc.length} known`}>
              <div style={{ width: `${(lit / fc.length) * 100}%` }} />
            </span>
          </div>
        );
      })}
    </div>
  );
}

function CardDetail({
  c,
  card,
  st,
  isDue,
  now,
  onClose,
}: {
  c: Controller;
  card: Card;
  st: CardStats | undefined;
  isDue: boolean;
  now: Date;
  onClose: () => void;
}) {
  const s = c.states.get(card.id);
  const susp = c.settings.suspendedCards.includes(card.id);
  return (
    <div class="panel card-detail" data-testid="card-detail">
      <div class="card-detail-head">
        <b>
          {card.prompt} = {card.answer}
        </b>
        <button type="button" class="icon-close" aria-label="Close card details" onClick={onClose}>
          ×
        </button>
      </div>
      <div class="small">
        Accuracy (first try): {pct(st?.accuracy ?? null)} · Median time: {fmtSec(st?.medianMs ?? null)} · Answers: {st?.attempts ?? 0}
      </div>
      {s && (
        <div class="small muted">
          Stability: {s.stability.toFixed(1)} d · {fmtDue(s.due, isDue, now)} · Lapses: {s.lapses} · {s.consecutiveCorrect} in a row
        </div>
      )}
      <button type="button" class="btn small" style={{ marginTop: '8px' }} onClick={() => void c.toggleSuspendCard(card.id)}>
        {susp ? 'Resume card' : 'Suspend card'}
      </button>
    </div>
  );
}

/** Plain words for the FSRS grades: how the answer went, not a score. */
const GRADE_LABEL: Record<GradeName, string> = { Easy: 'Quick', Good: 'Steady', Hard: 'Slow', Again: 'Missed' };

function GradeBadge({ grade }: { grade: GradeName }) {
  return <span class={`grade g-${grade.toLowerCase()}`}>{GRADE_LABEL[grade]}</span>;
}

function NumberPadPanel({
  c,
  sharedExtraMs,
  now,
  flash,
  onStart,
}: {
  c: Controller;
  sharedExtraMs: number | null;
  now: Date;
  flash: (m: string) => void;
  onStart: () => void;
}) {
  const cal = c.padCalibration;
  const recSec = cal?.recommendedPerExtraDigitMs != null ? Math.round(cal.recommendedPerExtraDigitMs) / 1000 : null;
  return (
    <div class="panel" data-testid="pad-panel">
      <div class="field deck-head">
        <b>Number pad</b>
        {cal && <span class="muted small">{fmtShortDate(cal.completedAt, now)}</span>}
      </div>
      <NumField
        label="Extra time per digit (s)"
        value={sharedExtraMs === null ? null : Math.round(sharedExtraMs) / 1000}
        rec={DEFAULT_DECK_SETTINGS.perExtraDigitMs / 1000}
        unit=" s"
        placeholder="varies"
        min={0}
        max={5}
        step={0.05}
        testId="set-perExtraDigitMs"
        onUse={() => void c.setPerExtraDigitMs(DEFAULT_DECK_SETTINGS.perExtraDigitMs)}
        onSet={(v) => c.setPerExtraDigitMs(Math.round(v * 1000))}
      />
      {cal && (
        <div class="cal-box" data-testid="pad-calibration">
          {recSec !== null ? (
            <>
              <div class="cal-head">
                <span>
                  Measured: <b>+{recSec} s</b> per extra digit
                </span>
                {sharedExtraMs === cal.recommendedPerExtraDigitMs ? (
                  <span class="pill ok" data-testid="calibration-applied">
                    Applied ✓
                  </span>
                ) : (
                  <button
                    type="button"
                    class="btn primary small"
                    data-testid="apply-calibration"
                    onClick={async () => {
                      await c.setPerExtraDigitMs(cal.recommendedPerExtraDigitMs!);
                      flash(`Extra time per digit set to ${recSec} s.`);
                    }}
                  >
                    Apply {recSec} s
                  </button>
                )}
              </div>
              <div class="small muted">
                1-digit: {fmtSec(cal.medianByDigitsMs[1])} · 2-digit: {fmtSec(cal.medianByDigitsMs[2])} · 3-digit: {fmtSec(cal.medianByDigitsMs[3])} ·{' '}
                {cal.transitions} clean transitions
              </div>
            </>
          ) : (
            <div class="small muted">
              Last run had too few clean multi-digit entries ({cal.transitions}) to measure extra time per digit. Try another run once typing feels steady.
            </div>
          )}
        </div>
      )}
      <div class="btns" style={{ marginTop: '10px' }}>
        <button type="button" class="btn" data-testid="start-pad-practice" onClick={onStart}>
          Practise &amp; calibrate number pad
        </button>
      </div>
      <p class="muted small speed-note">
        Practise typing 1-, 2- and 3-digit numbers with no maths and measure how long extra digits take. Run on the device your child practises on. Does not affect progress.
      </p>
    </div>
  );
}

function DeckSettingsPanel({
  c,
  deck,
  first,
  decksShareExtra,
  flash,
}: {
  c: Controller;
  deck: DeckFile;
  first: boolean;
  decksShareExtra: boolean;
  flash: (m: string) => void;
}) {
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
    const { fastMs, slowMs, lapseMs } = DEFAULT_DECK_SETTINGS;
    void set({ fastMs, slowMs, lapseMs }).catch(() => {});
  };
  return (
    <div class="panel">
      <div class="field deck-head">
        <b>{deck.name}</b>
        <span class="btns">
          {!first && (
            <button
              type="button"
              class="btn small"
              onClick={() => c.updateSettings({ deckOrder: [deck.deckId, ...c.settings.deckOrder.filter((d) => d !== deck.deckId)] })}
            >
              Move to first
            </button>
          )}
          {first && <span class="pill">First for new facts</span>}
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
      {!decksShareExtra && ds.perExtraDigitMs !== DEFAULT_DECK_SETTINGS.perExtraDigitMs && (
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
        After 30 s without an answer, practice pauses automatically. Multi-digit answers get +{ds.perExtraDigitMs / 1000} s per extra digit.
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
