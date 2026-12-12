// Seed or reset a family in a preview (or local) server using `/api/sync`
// and `/api/family`, or emit D1 SQL with `--sql`.
//
// Examples:
//   node scripts/seed-preview.mjs --url https://mcp-staging-fast-fluency-trainer.avonaly.workers.dev
//   node scripts/seed-preview.mjs --preset struggling --key abcd-efgh-... --reset
//   node scripts/seed-preview.mjs --preset due-backlog --sql > seed.sql

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  PRESET_NAMES,
  familyId,
  formatFamilyKey,
  generatePreset,
  newFamilyKey,
  parseFamilyKey,
} from './preview-presets.mjs';

const ENV_PREVIEW_PATH = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../.env.preview');

function loadEnvPreview() {
  const vars = {};
  if (!fs.existsSync(ENV_PREVIEW_PATH)) return vars;
  for (const raw of fs.readFileSync(ENV_PREVIEW_PATH, 'utf8').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const k = line.slice(0, eq).trim();
    const v = line.slice(eq + 1).trim().replace(/^(['"])(.*)\1$/, '$2');
    vars[k] = v;
  }
  return vars;
}

const HELP = `Usage: node scripts/seed-preview.mjs [options]

Populate or reset a family in a preview or local Fast Fluency Trainer server.

Options:
  --preset <name>   Preset to generate: ${PRESET_NAMES.join(', ')} (default: steady)
  --url <origin>    Target server origin (or set PREVIEW_URL in .env.preview / env)
  --key <key>       Family key, grouped code, or #join= URL
                    (default: PREVIEW_FAMILY_KEY from .env.preview, or generate new)
  --new-key         Generate a fresh random family key even if .env.preview is present
  --reset           Delete the family on the server before seeding
  --delete          Only delete the family on the server (requires --key or .env.preview)
  --sql             Print SQL statements for D1 instead of calling HTTP
  --dry-run         Print summary only; make no HTTP requests
  --now <ISO>       Anchor timestamp for generated events (default: now)
  -h, --help        Show this help
`;

function parseArgs(argv, envPreview) {
  const defaultUrl = (process.env.PREVIEW_URL ?? envPreview.PREVIEW_URL ?? '').replace(/\/+$/, '') || null;
  const opts = {
    preset: 'steady',
    url: defaultUrl,
    key: null,
    newKey: false,
    reset: false,
    del: false,
    sql: false,
    dryRun: false,
    now: new Date(),
    help: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '-h' || a === '--help') opts.help = true;
    else if (a === '--new-key') opts.newKey = true;
    else if (a === '--reset') opts.reset = true;
    else if (a === '--delete') opts.del = true;
    else if (a === '--sql') opts.sql = true;
    else if (a === '--dry-run') opts.dryRun = true;
    else if (a === '--preset') opts.preset = argv[++i] ?? '';
    else if (a === '--url') opts.url = (argv[++i] ?? '').replace(/\/+$/, '');
    else if (a === '--key') opts.key = argv[++i] ?? '';
    else if (a === '--now') {
      const d = new Date(argv[++i] ?? '');
      if (Number.isNaN(d.getTime())) throw new Error('Invalid --now timestamp.');
      opts.now = d;
    } else {
      throw new Error(`Unknown option: ${a}`);
    }
  }
  return opts;
}

const sqlStr = (s) => `'${String(s).replace(/'/g, "''")}'`;

function toSql({ fid, createdAt, lastSeen, data, reset }) {
  const lines = [];
  if (reset) {
    lines.push(`DELETE FROM events WHERE family_id = ${sqlStr(fid)};`);
    lines.push(`DELETE FROM docs WHERE family_id = ${sqlStr(fid)};`);
    lines.push(`DELETE FROM families WHERE id = ${sqlStr(fid)};`);
  }
  lines.push(
    `INSERT OR IGNORE INTO families (id, created_at, last_seen) VALUES (${sqlStr(fid)}, ${sqlStr(createdAt)}, ${sqlStr(lastSeen)});`,
  );
  lines.push(
    `INSERT OR REPLACE INTO docs (family_id, kind, body) VALUES (${sqlStr(fid)}, 'settings', ${sqlStr(JSON.stringify({ settings: data.settings, clock: data.settingsClock }))});`,
  );
  for (const deck of data.decks) {
    lines.push(
      `INSERT OR REPLACE INTO docs (family_id, kind, body) VALUES (${sqlStr(fid)}, ${sqlStr(`deck:${deck.deckId}`)}, ${sqlStr(JSON.stringify(deck))});`,
    );
  }
  for (let i = 0; i < data.events.length; i += 25) {
    const chunk = data.events.slice(i, i + 25);
    const values = chunk.map((e) => `(${sqlStr(fid)}, ${sqlStr(e.id)}, ${sqlStr(JSON.stringify(e))})`).join(',\n  ');
    lines.push(`INSERT OR IGNORE INTO events (family_id, id, body) VALUES\n  ${values};`);
  }
  return lines.join('\n');
}

async function api(url, path, { method = 'GET', key, body } = {}) {
  const res = await fetch(`${url}${path}`, {
    method,
    headers: {
      authorization: `Bearer ${key}`,
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  let parsed = null;
  try {
    parsed = JSON.parse(text);
  } catch {
    /* non-json error */
  }
  if (!res.ok) {
    throw new Error(`${method} ${path} -> ${res.status}: ${parsed?.error ?? text}`);
  }
  return parsed;
}

async function main() {
  const envPreview = loadEnvPreview();
  const opts = parseArgs(process.argv.slice(2), envPreview);
  if (opts.help) {
    console.log(HELP);
    return;
  }
  if (!opts.url && !opts.sql) {
    throw new Error('Missing target URL. Pass --url <origin> or set PREVIEW_URL in .env.preview.');
  }

  const fallbackKey =
    process.env.PREVIEW_FAMILY_KEY ??
    process.env.PREVIEW_FAMILY_CODE ??
    envPreview.PREVIEW_FAMILY_KEY ??
    envPreview.PREVIEW_FAMILY_CODE ??
    null;

  let key;
  if (opts.key !== null) {
    key = parseFamilyKey(opts.key);
    if (!key) throw new Error('Invalid --key. Expected a 26-char base32 key, grouped code, or #join= URL.');
  } else if (!opts.newKey && fallbackKey) {
    key = parseFamilyKey(fallbackKey);
    if (!key) throw new Error('Invalid PREVIEW_FAMILY_KEY in .env.preview or environment.');
  } else {
    if (opts.del) throw new Error('--delete requires --key (or PREVIEW_FAMILY_KEY in .env.preview).');
    key = newFamilyKey();
  }

  const fid = await familyId(key);
  const formattedKey = formatFamilyKey(key);

  if (opts.del) {
    if (opts.sql) {
      console.log(`DELETE FROM events WHERE family_id = ${sqlStr(fid)};`);
      console.log(`DELETE FROM docs WHERE family_id = ${sqlStr(fid)};`);
      console.log(`DELETE FROM families WHERE id = ${sqlStr(fid)};`);
      return;
    }
    if (opts.dryRun) {
      console.log(`[dry-run] Would DELETE ${opts.url}/api/family for ${formattedKey} (${fid})`);
      return;
    }
    await api(opts.url, '/api/family', { method: 'DELETE', key });
    console.log(`Deleted family ${formattedKey} (${fid}) from ${opts.url}`);
    return;
  }

  const data = generatePreset(opts.preset, { now: opts.now });
  const lastSeen = data.events.length ? data.events[data.events.length - 1].ts : opts.now.toISOString();
  const createdAt = data.events.length ? data.events[0].ts : opts.now.toISOString();

  if (opts.sql) {
    console.log(`-- Family code: ${formattedKey} (id: ${fid})`);
    console.log(`-- Preset: ${data.preset} — ${data.description}`);
    console.log(toSql({ fid, createdAt, lastSeen, data, reset: opts.reset }));
    return;
  }

  if (opts.dryRun) {
    console.log(
      JSON.stringify(
        {
          preset: data.preset,
          description: data.description,
          server: opts.url,
          familyKey: formattedKey,
          familyId: fid,
          unlockedFamilies: data.settings.unlockedFamilies,
          introducedCards: data.introducedCards,
          events: data.events.length,
        },
        null,
        2,
      ),
    );
    return;
  }

  if (opts.reset) {
    await api(opts.url, '/api/family', { method: 'DELETE', key });
  }

  // Push in chunks of at most 2000 events (MAX_PUSH_EVENTS).
  const firstEvents = data.events.slice(0, 2000);
  await api(opts.url, '/api/sync', {
    method: 'POST',
    key,
    body: {
      cursor: 0,
      create: true,
      events: firstEvents,
      settings: data.settings,
      settingsClock: data.settingsClock,
      decks: data.decks,
    },
  });
  for (let i = 2000; i < data.events.length; i += 2000) {
    await api(opts.url, '/api/sync', {
      method: 'POST',
      key,
      body: { cursor: 0, events: data.events.slice(i, i + 2000) },
    });
  }

  console.log(`Seeded "${data.preset}" (${data.description})`);
  console.log(`  Server:      ${opts.url}`);
  console.log(`  Family code: ${formattedKey}`);
  console.log(`  Events:      ${data.events.length} across ${data.introducedCards} cards`);
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
