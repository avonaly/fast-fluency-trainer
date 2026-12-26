import qrcode from 'qrcode-generator';
import { useEffect, useState } from 'preact/hooks';
import type { AssistantConnection, Role, SyncClient } from '../app/sync';
import { formatFamilyKey } from '../core/sync';

export function useSync(s: SyncClient): void {
  const [, setV] = useState(0);
  useEffect(() => s.subscribe(() => setV((x) => x + 1)), [s]);
}

function ago(iso: string | null): string {
  if (!iso) return 'never';
  const s = Math.round((Date.now() - Date.parse(iso)) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return new Date(iso).toLocaleDateString();
}

export function joinLinkFor(s: SyncClient): string | null {
  return s.joinLink(location.origin, import.meta.env.BASE_URL);
}

function Qr({ text }: { text: string }) {
  const qr = qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  return <div class="qr" dangerouslySetInnerHTML={{ __html: qr.createSvgTag({ cellSize: 4, margin: 2, scalable: true }) }} />;
}

async function copy(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

export function JoinForm({ s, initial = '', onDone, onCancel }: { s: SyncClient; initial?: string; onDone: (role: Role) => void; onCancel?: () => void }) {
  const [code, setCode] = useState(initial);
  const [role, setRole] = useState<Role>('child');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  return (
    <form
      class="join"
      data-testid="join-form"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setErr(null);
        try {
          await s.join(code, role);
          onDone(role);
        } catch (x) {
          setErr((x as Error).message);
        } finally {
          setBusy(false);
        }
      }}
    >
      <label>
        Family link or code
        <input
          type="text"
          autocomplete="off"
          autocapitalize="off"
          spellcheck={false}
          placeholder="abcd-efgh-… or the link"
          value={code}
          onInput={(e) => setCode((e.target as HTMLInputElement).value)}
          data-testid="join-code"
        />
      </label>
      <fieldset class="choices">
        <legend>This device is…</legend>
        <label>
          <input type="radio" name="role" checked={role === 'child'} onChange={() => setRole('child')} /> the child’s (for practising)
        </label>
        <label>
          <input type="radio" name="role" checked={role === 'parent'} onChange={() => setRole('parent')} data-testid="role-parent" /> a parent’s (opens on progress)
        </label>
      </fieldset>
      {err && <div class="panel warn">{err}</div>}
      <div class="btns pair">
        <button type="submit" class="btn primary" disabled={busy || !code.trim()} data-testid="join-submit">
          {busy ? 'Joining…' : 'Join'}
        </button>
        {onCancel && (
          <button type="button" class="btn" onClick={onCancel}>
            Cancel
          </button>
        )}
      </div>
      <p class="muted small">Anything already practised on this device is added to the family’s progress.</p>
    </form>
  );
}

function CopyButton({
  text,
  flash,
  label = 'Copy link',
  copiedMsg = 'Link copied.',
  testId = 'copy-link',
  inline = false,
}: {
  text: string;
  flash: (m: string) => void;
  label?: string;
  copiedMsg?: string;
  testId?: string;
  inline?: boolean;
}) {
  const [state, setState] = useState<'idle' | 'ok' | 'fail'>('idle');
  return (
    <button
      type="button"
      class={`${inline ? 'copy-inline' : 'btn'} ${state === 'ok' ? 'ok' : ''}`.trim()}
      data-testid={testId}
      onClick={async () => {
        const ok = await copy(text);
        setState(ok ? 'ok' : 'fail');
        flash(ok ? copiedMsg : 'Copy failed: select the text instead.');
        window.setTimeout(() => setState('idle'), 2500);
      }}
    >
      {state === 'ok' ? 'Copied ✓' : state === 'fail' ? 'Copy failed' : label}
    </button>
  );
}

export function SyncPanel({ s, flash }: { s: SyncClient; flash: (m: string) => void }) {
  useSync(s);
  const [joining, setJoining] = useState(false);
  const [showLink, setShowLink] = useState(false);
  const [busy, setBusy] = useState(false);
  const st = s.status;

  if (!st.enabled)
    return (
      <div class="panel" data-testid="sync-panel">
        <p style={{ marginTop: 0 }}>
          Keep a copy of progress on the sync server so other devices (another iPad, a parent’s phone) see and update the same progress. Practice still works offline.
        </p>
        {joining ? (
          <JoinForm s={s} onDone={() => { setJoining(false); flash('Joined. This device now syncs with the family.'); }} onCancel={() => setJoining(false)} />
        ) : (
          <div class="btns pair">
            <button
              type="button"
              class="btn primary"
              disabled={busy}
              data-testid="sync-enable"
              onClick={async () => {
                setBusy(true);
                try {
                  await s.enable();
                  setShowLink(true);
                  flash('Sync is on. Add other devices with the link below.');
                } catch (e) {
                  flash(`Could not turn on sync: ${(e as Error).message}`);
                } finally {
                  setBusy(false);
                }
              }}
            >
              {busy ? 'Turning on…' : 'Turn on sync'}
            </button>
            <button type="button" class="btn" onClick={() => setJoining(true)} data-testid="sync-join">
              Join a family…
            </button>
          </div>
        )}
      </div>
    );

  const link = joinLinkFor(s)!;
  return (
    <div class="panel" data-testid="sync-panel">
      <div class="field info">
        <span>Status</span>
        <b data-testid="sync-status">
          <i class={`status-dot ${st.error ? 'bad' : st.syncing || st.pending > 0 ? 'busy' : 'ok'}`} aria-hidden="true" />
          {st.syncing ? 'syncing…' : st.error ? st.error : `synced ${ago(st.lastSyncAt)}`}
          {st.pending > 0 && !st.syncing ? ` (${st.pending} waiting)` : ''}
        </b>
      </div>
      <label class="field">
        <span>This device</span>
        <select value={s.role} onChange={(e) => void s.setRole((e.target as HTMLSelectElement).value as Role)} data-testid="role-select">
          <option value="child">child’s device</option>
          <option value="parent">parent’s device</option>
        </select>
      </label>
      <div class="btns pair" style={{ marginTop: '8px' }}>
        <button type="button" class="btn" disabled={st.syncing} onClick={() => void s.syncNow()} data-testid="sync-now">
          {st.syncing ? 'Syncing…' : 'Sync now'}
        </button>
        <button type="button" class="btn" onClick={() => setShowLink(!showLink)} data-testid="sync-show-link">
          {showLink ? 'Hide link' : 'Add a device…'}
        </button>
      </div>
      {showLink && (
        <div class="addlink">
          <p class="small">
            On the other device, install this app (Safari → Share → Add to Home Screen), open it, choose <b>Join a family</b> and paste this link or type the code. Scanning the QR code opens the link in Safari, which shows the same steps.
          </p>
          <Qr text={link} />
          <div class="code" data-testid="family-code">
            {formatFamilyKey(s.key!)}
          </div>
          <div class="btns">
            <CopyButton text={link} flash={flash} />
            {'share' in navigator && (
              <button type="button" class="btn" onClick={() => void navigator.share({ url: link, title: 'Fast Fluency family link' }).catch(() => undefined)}>
                Share link…
              </button>
            )}
          </div>
          <p class="muted small">Anyone with this link can see and change the progress. Share it only with your own devices.</p>
        </div>
      )}
      <AssistantAccess s={s} flash={flash} />
      <h3>Stop syncing</h3>
      <div class="btns pair">
        <button
          type="button"
          class="btn"
          onClick={async () => {
            if (!confirm('Stop syncing on this device? Its progress stays here and on the server.')) return;
            await s.leave();
            flash('Sync is off on this device.');
          }}
        >
          Stop on this device
        </button>
        <button
          type="button"
          class="btn danger"
          onClick={async () => {
            if (!confirm('Delete the family’s data from the server? Every device stops syncing. Progress stays on each device.')) return;
            try {
              await s.deleteRemote();
              flash('Server copy deleted.');
            } catch (e) {
              flash(`Delete failed: ${(e as Error).message}`);
            }
          }}
        >
          Delete server copy
        </button>
      </div>
    </div>
  );
}

/** AI assistant connector (MCP): its URL, the connections it has, and "Revoke all". */
function AssistantAccess({ s, flash }: { s: SyncClient; flash: (m: string) => void }) {
  const [list, setList] = useState<AssistantConnection[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const load = () =>
    s.assistantAccess().then(
      (l) => {
        setList(l);
        setErr(null);
      },
      (e: Error) => setErr(e.message),
    );
  useEffect(() => void load(), [s]);
  const url = `${location.origin}/mcp`;
  return (
    <div data-testid="assistant-access">
      <h3>AI assistant access</h3>
      <p class="small">
        An AI assistant can read progress and change settings when you add this MCP connector URL. It asks for the family code once and can never record answers or change practice history.
      </p>
      <div class="mcp-url">
        <code>{url}</code>
        <CopyButton text={url} label="Copy" copiedMsg="MCP URL copied." testId="copy-mcp-url" inline flash={flash} />
      </div>
      <p class="small" data-testid="assistant-connections">
        {err
          ? `Couldn’t check: ${err}`
          : list === null
            ? 'Checking…'
            : list.length === 0
              ? 'No assistant connections.'
              : `${list.length} connection${list.length > 1 ? 's' : ''}: ${list
                  .map((c) => `${c.client} (${c.scope.includes('progress:write') ? 'read and change' : 'read only'}, since ${new Date(c.createdAt).toLocaleDateString()})`)
                  .join('; ')}`}
      </p>
      {((list && list.length > 0) || err) && (
        <div class="btns">
          <button
            type="button"
            class="btn danger"
            disabled={busy}
            data-testid="assistant-revoke"
            onClick={async () => {
              if (!confirm('Revoke all assistant access to this family? An assistant will need the family code again to reconnect.')) return;
              setBusy(true);
              try {
                const n = await s.revokeAssistantAccess();
                flash(n ? `Revoked ${n} assistant connection${n > 1 ? 's' : ''}.` : 'No assistant connections to revoke.');
                await load();
              } catch (e) {
                flash(`Revoke failed: ${(e as Error).message}`);
              } finally {
                setBusy(false);
              }
            }}
          >
            Revoke all assistant access
          </button>
        </div>
      )}
    </div>
  );
}
