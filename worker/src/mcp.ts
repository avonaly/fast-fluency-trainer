// MCP server (Streamable HTTP, stateless, JSON responses) for one family.
// The OAuth layer (worker/src/app.ts) has already checked the bearer token
// and tells us which family it is bound to and which scopes it carries.
//
// Read tools derive progress from the review log the same way the app does.
// Edit tools change settings and custom decks through the sync merge rules.
// No tool records answers or touches the review log.

import {
  BUILT_IN_DECK_IDS,
  EDITABLE_NUMBERS,
  EditError,
  putCustomDeck,
  setSuspended,
  unlockFamilies,
  updateSettings,
  type EditResult,
  type SettingsPatch,
} from '../../src/core/edits';
import { DeckError } from '../../src/core/deck';
import { dueReport, factReports, familyReports, loadFamily, overview, sessionHistory } from '../../src/core/report';
import type { LearnState } from '../../src/core/stats';
import type { Settings } from '../../src/core/types';
import { deckWrite, editSettings, familyExists, loadDecks, loadDoc, loadEvents, NoFamilyData } from './familyStore';
import type { Db } from './handler';

export const SCOPE_READ = 'progress:read';
export const SCOPE_WRITE = 'progress:write';

export const PROTOCOL_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
export const SERVER_INFO = { name: 'fast-fluency', title: 'Fast Fluency', version: '1' };

// Same 12-dot mark as public/favicon.svg, inlined so MCP clients can render it
// without a separate fetch (and even on local http:// origins).
const ICON_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">' +
  '<rect width="512" height="512" fill="#4a7fd4"/>' +
  '<g fill="#fff">' +
  '<circle cx="146" cy="166" r="38"/><circle cx="219" cy="166" r="38"/><circle cx="293" cy="166" r="38"/><circle cx="366" cy="166" r="38"/>' +
  '<circle cx="146" cy="256" r="38"/><circle cx="219" cy="256" r="38"/><circle cx="293" cy="256" r="38"/><circle cx="366" cy="256" r="38"/>' +
  '</g>' +
  '<g fill="#ffd27a">' +
  '<circle cx="146" cy="346" r="38"/><circle cx="219" cy="346" r="38"/><circle cx="293" cy="346" r="38"/><circle cx="366" cy="346" r="38"/>' +
  '</g>' +
  '</svg>';
const ICON_DATA_URI = `data:image/svg+xml;base64,${btoa(ICON_SVG)}`;

export function serverInfo(origin: string) {
  const https = origin.startsWith('https://');
  return {
    ...SERVER_INFO,
    ...(https ? { websiteUrl: origin } : {}),
    icons: [
      ...(https
        ? [
            { src: `${origin}/icon-192.png`, mimeType: 'image/png', sizes: ['192x192'] },
            { src: `${origin}/icon-512.png`, mimeType: 'image/png', sizes: ['512x512'] },
          ]
        : []),
      { src: ICON_DATA_URI, mimeType: 'image/svg+xml', sizes: ['any'] },
    ],
  };
}

const INSTRUCTIONS = `Fast Fluency is a spaced-repetition app in which a young child practises arithmetic facts (times tables, adding and subtracting to 20) by typing answers. This server reads one family's synced progress and can change its settings and custom decks.
- Facts ("cards") have stable ids such as "mul-7-8" (7 × 8) or "add-3-5". Facts are grouped into families (e.g. "mul-7", the 7 times table) that unlock one at a time per deck.
- Scheduling is FSRS: stability is the number of days after which recall is expected to be 90%; a fact counts as learned at stability ≥ unlockStabilityDays (default 7) and mastered at 30.
- Accuracy is first-try-of-the-day accuracy; latency is the median time of correct first tries.
- Progress comes from devices that sync: practice done offline appears after that device syncs. Edits reach devices at their next sync.
- Nothing here can record answers or change the review history. Keep feedback calm: the app deliberately has no streaks, points or timers.`;

const STATUSES: LearnState[] = ['locked', 'new', 'learning', 'learned', 'mastered', 'suspended'];
const SYNC_NOTE = 'Saved on the sync server. Each device picks this up at its next sync: when the app opens or comes to the front, or within a minute on a parent’s device left open.';

// ---- Input checks -------------------------------------------------------

class InputError extends Error {}

type Args = Record<string, unknown>;
function strList(a: Args, k: string, max = 500): string[] | undefined {
  const v = a[k];
  if (v === undefined) return undefined;
  if (!Array.isArray(v) || v.some((x) => typeof x !== 'string') || v.length > max) throw new InputError(`${k} must be a list of at most ${max} strings.`);
  return v as string[];
}
function str(a: Args, k: string): string | undefined {
  const v = a[k];
  if (v === undefined) return undefined;
  if (typeof v !== 'string') throw new InputError(`${k} must be a string.`);
  return v;
}
function int(a: Args, k: string, min: number, max: number, dflt: number): number {
  const v = a[k];
  if (v === undefined) return dflt;
  if (typeof v !== 'number' || !Number.isInteger(v) || v < min || v > max) throw new InputError(`${k} must be a whole number from ${min} to ${max}.`);
  return v;
}
function only(a: Args, keys: string[]): void {
  const extra = Object.keys(a).filter((k) => !keys.includes(k));
  if (extra.length) throw new InputError(`Unknown argument: ${extra.join(', ')}.`);
}

// ---- Tools ---------------------------------------------------------------

interface Ctx {
  db: Db;
  familyId: string;
  now: Date;
}

interface Tool {
  name: string;
  title: string;
  description: string;
  inputSchema: Record<string, unknown>;
  write: boolean;
  run(args: Args, ctx: Ctx): Promise<unknown>;
}

const obj = (properties: Record<string, unknown> = {}, required: string[] = []) => ({
  type: 'object',
  properties,
  ...(required.length ? { required } : {}),
  additionalProperties: false,
});
const ids = (description: string) => ({ type: 'array', items: { type: 'string' }, maxItems: 500, description });

async function family(ctx: Ctx) {
  const [doc, decks, events] = await Promise.all([loadDoc(ctx.db, ctx.familyId), loadDecks(ctx.db, ctx.familyId), loadEvents(ctx.db, ctx.familyId)]);
  return { doc, f: loadFamily(decks, doc.settings, events) };
}

function editReply(r: EditResult, requested: Settings, extra: Record<string, unknown> = {}) {
  // A field can lose the merge if a device stamped it later (e.g. a device clock ahead).
  const notApplied = r.changed.filter((k) => JSON.stringify(r.settings[k]) !== JSON.stringify(requested[k]));
  return {
    changed: r.changed.filter((k) => !notApplied.includes(k)),
    ...(notApplied.length ? { notApplied, notAppliedReason: 'A device changed these fields more recently; its values were kept.' } : {}),
    ...extra,
    note: r.changed.length ? SYNC_NOTE : 'Nothing changed.',
  };
}

function editableSettings(s: Settings) {
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(EDITABLE_NUMBERS)) out[k] = s[k as keyof Settings];
  return out;
}

export const TOOLS: Tool[] = [
  {
    name: 'get_overview',
    title: 'Progress overview',
    description:
      'Summary of the family’s progress: facts by status (locked, new, learning, learned, mastered, suspended), reviews today and over the last 7 days, facts due today, last practice time, and each deck with its unlocked families. "Today" uses the server’s UTC day starting at dayStartHour.',
    inputSchema: obj(),
    write: false,
    async run(a, ctx) {
      only(a, []);
      return overview((await family(ctx)).f, ctx.now);
    },
  },
  {
    name: 'get_family_progress',
    title: 'Progress per fact family',
    description:
      'Per fact family (e.g. the 7 times table): unlocked and suspended flags, facts by status, the learned fraction that drives the next unlock (unlockFraction), mean first-try accuracy, median answer time and mean FSRS stability.',
    inputSchema: obj({ deckId: { type: 'string', description: 'Only this deck (e.g. "mul" or "addsub").' } }),
    write: false,
    async run(a, ctx) {
      only(a, ['deckId']);
      const { f } = await family(ctx);
      return { families: familyReports(f, str(a, 'deckId')), unlockFraction: f.settings.unlockFraction, unlockStabilityDays: f.settings.unlockStabilityDays };
    },
  },
  {
    name: 'get_fact_progress',
    title: 'Progress per fact',
    description:
      'Per fact: prompt and answer, status, FSRS stability (days), difficulty, due date, reps, lapses, consecutive correct first tries, attempts, first-try accuracy and median time of correct answers (seconds). Filter by card ids, family, deck or status.',
    inputSchema: obj({
      cardIds: ids('Card ids, e.g. ["mul-7-8"].'),
      family: { type: 'string', description: 'Family id, e.g. "mul-7".' },
      deckId: { type: 'string' },
      status: { type: 'string', enum: STATUSES },
      limit: { type: 'integer', minimum: 1, maximum: 500, description: 'Most facts to return (default 200).' },
    }),
    write: false,
    async run(a, ctx) {
      only(a, ['cardIds', 'family', 'deckId', 'status', 'limit']);
      const status = str(a, 'status') as LearnState | undefined;
      if (status && !STATUSES.includes(status)) throw new InputError(`status must be one of ${STATUSES.join(', ')}.`);
      const limit = int(a, 'limit', 1, 500, 200);
      const rows = factReports((await family(ctx)).f, { cardIds: strList(a, 'cardIds'), family: str(a, 'family'), deckId: str(a, 'deckId'), status });
      return { total: rows.length, facts: rows.slice(0, limit), truncated: rows.length > limit };
    },
  },
  {
    name: 'get_session_history',
    title: 'Practice sessions',
    description:
      'Practice sessions over the last N days, newest first. A session is a run of answers on one device less than 20 minutes apart. Each has start and end times, answers, first tries, first-try accuracy, median answer time, new facts introduced and the facts missed (with the answer typed).',
    inputSchema: obj({ days: { type: 'integer', minimum: 1, maximum: 365, description: 'How far back (default 14).' } }),
    write: false,
    async run(a, ctx) {
      only(a, ['days']);
      const days = int(a, 'days', 1, 365, 14);
      const sessions = sessionHistory((await family(ctx)).f, ctx.now, days);
      return { days, sessions };
    },
  },
  {
    name: 'get_due',
    title: 'What is due',
    description:
      'Facts due for review now or within the next N hours (default 24), most overdue first, and what the next session would contain if it started now (reviews and new facts, within newPerDay and the session cap).',
    inputSchema: obj({ hours: { type: 'integer', minimum: 1, maximum: 720 } }),
    write: false,
    async run(a, ctx) {
      only(a, ['hours']);
      return dueReport((await family(ctx)).f, ctx.now, int(a, 'hours', 1, 720, 24));
    },
  },
  {
    name: 'get_settings',
    title: 'Current settings',
    description:
      'The family’s current settings: new facts per day, session caps, unlock rule, deck order and per-deck settings (enabled, speed thresholds), unlocked and suspended families and facts, and when each setting last changed.',
    inputSchema: obj(),
    write: false,
    async run(a, ctx) {
      only(a, []);
      const doc = await loadDoc(ctx.db, ctx.familyId);
      const s = doc.settings;
      return {
        editable: editableSettings(s),
        deckOrder: s.deckOrder,
        decks: s.decks,
        unlockedFamilies: s.unlockedFamilies,
        suspendedFamilies: s.suspendedFamilies,
        suspendedCards: s.suspendedCards,
        readOnly: { requestRetention: s.requestRetention, maximumInterval: s.maximumInterval, dayStartHour: s.dayStartHour, lastBackupAt: s.lastBackupAt },
        lastChanged: doc.clock,
      };
    },
  },
  {
    name: 'get_decks',
    title: 'Decks',
    description:
      'The decks (built-in and custom) with their families in unlock order and family names. With deckId and includeCards, also lists that deck’s cards (id, prompt, answer, family, order, partner) — the format put_custom_deck takes.',
    inputSchema: obj({ deckId: { type: 'string' }, includeCards: { type: 'boolean' } }),
    write: false,
    async run(a, ctx) {
      only(a, ['deckId', 'includeCards']);
      const deckId = str(a, 'deckId');
      if (a.includeCards !== undefined && typeof a.includeCards !== 'boolean') throw new InputError('includeCards must be true or false.');
      const { f } = await family(ctx);
      const decks = f.decks.filter((d) => !deckId || d.deckId === deckId);
      if (deckId && !decks.length) throw new InputError(`Unknown deck: ${deckId}.`);
      const fams = familyReports(f);
      return {
        decks: decks.map((d) => ({
          deckId: d.deckId,
          name: d.name,
          version: d.version,
          builtIn: BUILT_IN_DECK_IDS.includes(d.deckId),
          updatedAt: d.updatedAt ?? null,
          enabled: f.settings.decks[d.deckId]?.enabled ?? true,
          facts: d.cards.length,
          families: fams.filter((x) => x.deckId === d.deckId).map((x) => ({ family: x.family, name: x.name, facts: x.facts, unlocked: x.unlocked })),
          ...(deckId && a.includeCards ? { cards: d.cards, familyNames: d.familyNames ?? {} } : {}),
        })),
      };
    },
  },
  {
    name: 'update_settings',
    title: 'Change settings',
    description:
      'Change settings: new facts per day (0–20), session caps (maxReviewsPerSession 5–200, maxMinutesPerSession 1–60), maxMissesPerCardPerSession (1–10), the unlock rule (unlockFraction 0.5–1, unlockStabilityDays 1–60), the order new facts are drawn from decks (deckOrder), and per-deck settings (enabled, fastMs, slowMs, lapseMs, perExtraDigitMs). Only the fields given change.',
    inputSchema: obj({
      newPerDay: { type: 'integer', minimum: 0, maximum: 20 },
      maxReviewsPerSession: { type: 'integer', minimum: 5, maximum: 200 },
      maxMinutesPerSession: { type: 'integer', minimum: 1, maximum: 60 },
      maxMissesPerCardPerSession: { type: 'integer', minimum: 1, maximum: 10 },
      unlockFraction: { type: 'number', minimum: 0.5, maximum: 1 },
      unlockStabilityDays: { type: 'integer', minimum: 1, maximum: 60 },
      deckOrder: { type: 'array', items: { type: 'string' }, description: 'Deck ids, highest priority first. Decks not named keep their order after these.' },
      decks: {
        type: 'object',
        description: 'Per deck id, e.g. {"addsub": {"enabled": false}}.',
        additionalProperties: obj({
          enabled: { type: 'boolean' },
          fastMs: { type: 'integer', minimum: 500, maximum: 30000, description: 'Correct answers faster than this rate Easy.' },
          slowMs: { type: 'integer', minimum: 1000, maximum: 60000, description: 'Correct answers up to this rate Good; slower (up to lapseMs) rate Hard.' },
          lapseMs: { type: 'integer', minimum: 1500, maximum: 60000, description: 'Correct answers slower than this (up to 30 s) rate Again.' },
          perExtraDigitMs: { type: 'integer', minimum: 0, maximum: 5000 },
        }),
      },
    }),
    write: true,
    async run(a, ctx) {
      const numbers = Object.keys(EDITABLE_NUMBERS);
      only(a, [...numbers, 'deckOrder', 'decks']);
      const patch: SettingsPatch = { numbers: {} };
      for (const k of numbers) if (a[k] !== undefined) patch.numbers![k as keyof typeof EDITABLE_NUMBERS] = a[k] as number;
      patch.deckOrder = strList(a, 'deckOrder', 50);
      if (a.decks !== undefined) {
        if (!a.decks || typeof a.decks !== 'object' || Array.isArray(a.decks)) throw new InputError('decks must be an object keyed by deck id.');
        patch.decks = a.decks as SettingsPatch['decks'];
      }
      let requested!: Settings;
      const r = await editSettings(ctx.db, ctx.familyId, (doc, decks) => {
        const e = updateSettings(doc, decks, patch, ctx.now);
        requested = e.settings;
        return e;
      });
      return editReply(r, requested, { settings: { ...editableSettings(r.settings), deckOrder: r.settings.deckOrder, decks: r.settings.decks } });
    },
  },
  {
    name: 'unlock_families',
    title: 'Unlock fact families',
    description:
      'Unlock fact families now, without waiting for the previous family to reach the unlock threshold. New facts from an unlocked family are introduced at the daily new-fact rate.',
    inputSchema: obj({ families: ids('Family ids, e.g. ["mul-3"]. See get_decks.') }, ['families']),
    write: true,
    async run(a, ctx) {
      only(a, ['families']);
      const families = strList(a, 'families');
      if (!families?.length) throw new InputError('families is required.');
      let requested!: Settings;
      const r = await editSettings(ctx.db, ctx.familyId, (doc, decks) => {
        const e = unlockFamilies(doc, decks, families, ctx.now);
        requested = e.settings;
        return e;
      });
      return editReply(r, requested, { unlockedFamilies: r.settings.unlockedFamilies });
    },
  },
  {
    name: 'set_suspended',
    title: 'Suspend or unsuspend',
    description:
      'Suspend facts or whole families (they are left out of practice; their history is kept), or unsuspend them with suspended: false.',
    inputSchema: obj(
      { cards: ids('Card ids.'), families: ids('Family ids.'), suspended: { type: 'boolean' } },
      ['suspended'],
    ),
    write: true,
    async run(a, ctx) {
      only(a, ['cards', 'families', 'suspended']);
      if (typeof a.suspended !== 'boolean') throw new InputError('suspended must be true or false.');
      const target = { cards: strList(a, 'cards'), families: strList(a, 'families') };
      if (!target.cards?.length && !target.families?.length) throw new InputError('Give cards, families or both.');
      let requested!: Settings;
      const r = await editSettings(ctx.db, ctx.familyId, (doc, decks) => {
        const e = setSuspended(doc, decks, target, a.suspended as boolean, ctx.now);
        requested = e.settings;
        return e;
      });
      return editReply(r, requested, { suspendedCards: r.settings.suspendedCards, suspendedFamilies: r.settings.suspendedFamilies });
    },
  },
  {
    name: 'put_custom_deck',
    title: 'Add or update a custom deck',
    description:
      'Add a custom deck, or replace one with the same deckId (its version is bumped so every device takes it). Format: {deckId, name, version, cards: [{id, prompt, answer, family, order, partner?}], familyNames?}. Answers are whole numbers 0–99999. Keep card ids stable when updating: progress is keyed on them. Built-in decks ("mul", "addsub") can’t be changed. A new deck’s first family is unlocked.',
    inputSchema: obj(
      {
        deck: {
          type: 'object',
          required: ['deckId', 'name', 'version', 'cards'],
          properties: {
            deckId: { type: 'string', pattern: '^[A-Za-z0-9_-]+$' },
            name: { type: 'string' },
            version: { type: 'number' },
            familyNames: { type: 'object', additionalProperties: { type: 'string' } },
            cards: {
              type: 'array',
              minItems: 1,
              maxItems: 2000,
              items: {
                type: 'object',
                required: ['id', 'prompt', 'answer', 'family', 'order'],
                properties: {
                  id: { type: 'string' },
                  prompt: { type: 'string' },
                  answer: { type: 'integer', minimum: 0, maximum: 99999 },
                  family: { type: 'string' },
                  order: { type: 'number' },
                  partner: { type: 'string' },
                },
              },
            },
          },
        },
      },
      ['deck'],
    ),
    write: true,
    async run(a, ctx) {
      only(a, ['deck']);
      const raw = a.deck as Record<string, unknown> | undefined;
      if (!raw || typeof raw !== 'object') throw new InputError('deck is required.');
      if (Array.isArray(raw.cards) && raw.cards.length > 2000) throw new InputError('A deck can have at most 2000 cards.');
      if (JSON.stringify(raw).length > 512 * 1024) throw new InputError('The deck is too large.');
      let requested!: Settings;
      const r = await editSettings(
        ctx.db,
        ctx.familyId,
        (doc, decks) => {
          const e = putCustomDeck(doc, decks, raw, ctx.now);
          requested = e.settings;
          return e;
        },
        (e) => deckWrite(ctx.db, ctx.familyId, e.deck),
      );
      return {
        ...editReply(r, requested),
        note: SYNC_NOTE,
        deck: { deckId: r.deck.deckId, name: r.deck.name, version: r.deck.version, facts: r.deck.cards.length, created: r.created },
        ...(r.removedCardIds.length ? { removedCardIds: r.removedCardIds, warning: 'These cards are no longer in the deck. Their history is kept, but they are no longer practised.' } : {}),
      };
    },
  },
];

// ---- JSON-RPC over Streamable HTTP ---------------------------------------

interface RpcRequest {
  jsonrpc: '2.0';
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

const reply = (body: unknown, status = 200) =>
  new Response(body === null ? null : JSON.stringify(body), {
    status,
    headers: body === null ? { 'cache-control': 'no-store' } : { 'content-type': 'application/json', 'cache-control': 'no-store' },
  });
const rpcError = (id: RpcRequest['id'], code: number, message: string, status = 200) => reply({ jsonrpc: '2.0', id: id ?? null, error: { code, message } }, status);

export interface McpAuth {
  familyId: string;
  scopes: string[];
  /** The 403 step-up challenge for a missing scope. */
  insufficientScope: (scopes: string[]) => Response;
}

export async function handleMcp(req: Request, db: Db, auth: McpAuth, now: () => Date = () => new Date()): Promise<Response> {
  if (req.method !== 'POST') return new Response('Use POST. This server does not offer an SSE stream.', { status: 405, headers: { allow: 'POST' } });
  let msg: RpcRequest;
  try {
    msg = JSON.parse(await req.text());
  } catch {
    return rpcError(null, -32700, 'Parse error', 400);
  }
  if (!msg || typeof msg !== 'object' || Array.isArray(msg) || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string')
    return rpcError(null, -32600, 'Invalid request (batches are not supported).', 400);
  // Notifications and responses get 202 with no body.
  if (msg.id === undefined) return reply(null, 202);
  const ok = (result: unknown) => reply({ jsonrpc: '2.0', id: msg.id, result });

  switch (msg.method) {
    case 'initialize': {
      const asked = String(msg.params?.protocolVersion ?? '');
      return ok({
        protocolVersion: PROTOCOL_VERSIONS.includes(asked) ? asked : PROTOCOL_VERSIONS[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: serverInfo(new URL(req.url).origin),
        instructions: INSTRUCTIONS,
      });
    }
    case 'ping':
      return ok({});
    case 'tools/list':
      return ok({
        tools: TOOLS.map((t) => ({
          name: t.name,
          title: t.title,
          description: t.description + (t.write ? ' Needs the "change settings" permission.' : ''),
          inputSchema: t.inputSchema,
          annotations: { title: t.title, readOnlyHint: !t.write, destructiveHint: false, idempotentHint: t.name !== 'put_custom_deck', openWorldHint: false },
        })),
      });
    case 'tools/call': {
      const name = msg.params?.name;
      const tool = TOOLS.find((t) => t.name === name);
      if (!tool) return rpcError(msg.id, -32602, `Unknown tool: ${String(name)}`);
      const need = tool.write ? [SCOPE_READ, SCOPE_WRITE] : [SCOPE_READ];
      if (!need.every((s) => auth.scopes.includes(s))) return auth.insufficientScope(need);
      const args = (msg.params?.arguments ?? {}) as Args;
      if (!args || typeof args !== 'object' || Array.isArray(args)) return rpcError(msg.id, -32602, 'arguments must be an object.');
      try {
        // The family may have been deleted since the token was issued.
        if (!(await familyExists(db, auth.familyId))) throw new NoFamilyData('This family no longer exists on the sync server.');
        const result = await tool.run(args, { db, familyId: auth.familyId, now: now() });
        return ok({ content: [{ type: 'text', text: JSON.stringify(result, null, 1) }], structuredContent: result });
      } catch (e) {
        if (e instanceof InputError || e instanceof EditError || e instanceof DeckError || e instanceof NoFamilyData)
          return ok({ content: [{ type: 'text', text: e.message }], isError: true });
        throw e;
      }
    }
    default:
      return rpcError(msg.id, -32601, `Method not found: ${msg.method}`);
  }
}
