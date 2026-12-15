# Architecture

## Overview

```
 iPhone / iPad / parent's phone                      Cloudflare
┌───────────────────────────────┐                ┌────────────────────────────┐
│ PWA (Preact, service worker)  │  POST /api/sync│ Worker "fast-fluency-      │
│  ui/ → app/controller ─ core/ │ ─────────────▶ │   trainer" (worker/app.ts) │
│           │        └ sync.ts  │ ◀───────────── │  /api/* → worker/handler   │
│      storage/ (IndexedDB)     │                │  /mcp, /oauth/*,           │
└───────────────────────────────┘                │  /.well-known/oauth-*      │
                                                 │        → OAuth + MCP       │
 AI assistant (MCP client)   OAuth 2.1 + MCP     │  else   → static dist/     │
 ─────────────────────────────────────────────▶  │  D1 "number-facts"         │
                                                 └────────────────────────────┘
```

Each device works on its own IndexedDB copy and runs fully offline. Sync is an optional background merge with the family's copy on the server.

## Code layout

| Path | What it holds |
| --- | --- |
| `src/core/` | Framework-free logic with an injectable clock. It covers the FSRS wrapper and log replay (`scheduler.ts`), rating from correctness and latency (`rating.ts`), session planning (`plan.ts`), the in-session queue (`session.ts`), number-pad practice and per-digit speed calibration (`padPractice.ts`), unlocks, decks and the built-in decks, stats, the backup format, the 4 a.m. day maths, the sync merge rules (`sync.ts`), and for the MCP server the progress reports (`report.ts`) and remote edits (`edits.ts`). There is no DOM or storage code here. |
| `src/storage/` | `Repo` interface and its IndexedDB implementation (via `idb`). |
| `src/app/` | `controller.ts` (glue between core and storage), `sync.ts` (sync client), `platform.ts` (iOS, persistence and service worker). |
| `src/ui/` | Preact components: the star-map home (`SkyHome.tsx`; geometry in `starMap.ts`, canvas drawing and camera in `StarMap.tsx`; small SVG pieces in `Sky.tsx`), study screen, number pad, number-pad practice (`PadPractice.tsx`), hints, parent view, sync panel. |
| `worker/src/` | `app.ts` routes the whole Worker and holds the OAuth setup and consent page. `handler.ts` is the sync API, a plain `Request → Response` function over a D1-shaped database. `mcp.ts` is the MCP server and its tools, `familyStore.ts` reads and edits a family's data for them, the OAuth library keeps its records in Workers KV (`OAUTH_KV`). `index.ts` is the Worker entry. |
| `worker/migrations/` | D1 schema migrations, applied in order. |
| `worker/dev/` | Node stand-in for the Worker (`node:sqlite`), used by tests, `npm run serve` and the browser test, and a stand-in for the runtime-only `cloudflare:workers` module. |
| `wrangler.toml` | Cloudflare config: Worker name, static assets, D1 binding. |
| `tests/` | Vitest unit and integration tests (fake clock, fake IndexedDB, real SQLite for the server). |
| `e2e/run.mjs` | Playwright browser test (mobile viewport, offline, two-device sync). |

## Data model

| Entity | Notes |
| --- | --- |
| Deck / Card | From deck JSON files (see the README). Card ids are stable, so progress survives deck updates. |
| ReviewEvent | `review` (an answer) or `reset`. **Append-only. This is the source of truth.** |
| CardState | FSRS state per card. It is **derived**, rebuilt by replaying the log at every launch (about 0.2 s for a heavy year), and never stored. |
| Settings | One object, with a per-field timestamp (`settingsClock`) for sync. |
| Device-local meta | Device id, sync config (key, cursor), role (child or parent), the outbox of unsent events, latest number-pad calibration (`padCalibration`). None of this is synced. |

**Scheduling rules** (`src/core/`):
- Only the **first answer to a card in a scheduling day** updates FSRS (`graded: true`). Same-day retries after a miss are logged for statistics only.
- Replay also ignores a second graded answer on the same day, which can happen when two devices practise the same fact.
- FSRS short-term steps are off: a miss is due the next day and is re-queued 3–5 cards later in the current session instead.

## Sync

The merge rules are in `src/core/sync.ts`, shared by client and server:

| Data | Rule |
| --- | --- |
| Review events | Set union by `id`. |
| Settings | Last-writer-wins **per field** (per-field ISO timestamps). Ties go to the larger JSON value, so the result is deterministic. |
| Decks | Last-writer-wins per `deckId`: higher `version`, then later `updatedAt`. |

The first device to turn on sync stamps all its settings, so its values become the family's baseline and a joining device's defaults never override them.

**Client** (`src/app/sync.ts`):
- It pushes the outbox and pulls by cursor, repeating until both are drained.
- It syncs at launch, when the device comes back online, when the app comes to the front, after a session, and 5 s after a local change. Parent devices also sync every 60 s while the app is visible.
- Errors are shown in the parent view and never block practice.

**Server** (`worker/src/handler.ts`):

| Endpoint | Request | Response |
| --- | --- | --- |
| `POST /api/sync` | Header `Authorization: Bearer <family key>`. Body `{cursor, events[], settings, settingsClock, decks[], create?}`. | `{events, cursor, hasMore, settings, settingsClock, decks}`. `events` holds the events after `cursor`, at most 5000. |
| `DELETE /api/family` | Header `Authorization: Bearer <family key>`. | Erases the family's data. |
| `GET /api/health` | No authentication. | `{"ok": true}` |
| `GET /api/assistant-access` | Header `Authorization: Bearer <family key>`. | `{connections: [{client, scope, createdAt}]}`: the family's assistant (OAuth) grants. |
| `DELETE /api/assistant-access` | Header `Authorization: Bearer <family key>`. | `{revoked: n}`: revokes them all. `DELETE /api/family` also revokes them. |

Status codes:
- `401`: the family key is missing or malformed.
- `404`: the family is unknown and `create` was not set. This makes a mistyped join code fail clearly.
- `400`: invalid input.
- `413`: the request is too large (over 2 MB, or more than 2000 events).

Storage (D1, `worker/migrations/0001_init.sql`):
- `families(id = SHA-256 of the key)`: the raw key is never stored.
- `events(seq, family_id, id, body)`: `seq` is the pull cursor. `(family_id, id)` is unique, so pushes are idempotent.
- `docs(family_id, kind, body)`: `kind` is `settings` or `deck:<id>`.


**Security model:** the family key is 130 random bits, shared by link, QR code or code. Whoever has it can read and write that family's data. There are no accounts. The data holds no names, only card ids, answers, timings and settings.

## MCP server (AI assistant connector)

The Worker serves a remote MCP server at `/mcp` so an AI assistant (any MCP client with OAuth support, such as Claude), added as a custom connector, can read one family's progress and change its settings.

**Transport:** Streamable HTTP, stateless. Each JSON-RPC request is a `POST` answered with a JSON body (no SSE stream, no session id). `GET` is `405`. Supported protocol versions: 2025-11-25, 2025-06-18, 2025-03-26 and 2024-11-05. The JSON-RPC layer is ours (`worker/src/mcp.ts`), about a hundred lines, rather than the MCP SDK: the server needs only `initialize`, `ping`, `tools/list` and `tools/call`, and the SDK's default JSON-Schema validator compiles code at runtime, which Workers forbid.

**Authorization** follows the MCP authorization spec with [`@cloudflare/workers-oauth-provider`](https://github.com/cloudflare/workers-oauth-provider) (`OAuthProvider`, one Worker as both authorization server and resource):

| Path | Owner | What |
| --- | --- | --- |
| `/.well-known/oauth-protected-resource/mcp` | library | RFC 9728 metadata: resource `<origin>/mcp`, authorization server `<origin>`, scope `progress:read` |
| `/.well-known/oauth-authorization-server` | library | RFC 8414 metadata: endpoints, `S256` PKCE only, scopes, registration |
| `/oauth/register` | library | RFC 7591 dynamic client registration (clients expire after 90 days unused) |
| `/oauth/token` | library | Code exchange (PKCE required for public clients), refresh (rotating), RFC 7009 revocation |
| `/oauth/authorize` | `app.ts` | Our consent page |
| `/mcp` | library, then `mcp.ts` | `401` with a challenge naming the metadata without a valid token; `403 insufficient_scope` step-up for edit tools on a read-only token |

Client ID Metadata Documents are also accepted (the `global_fetch_strictly_public` compatibility flag in `wrangler.toml` makes those fetches safe).

The provider is built per origin, because a resource URL must be absolute and production and every preview have their own origin. A token issued on a preview is only valid there.

**Consent page:** shows the client's name (and verified domain for a CIMD client), where the tokens go (with a warning for a local app), and the scopes: `progress:read` always, `progress:write` ticked by default. It asks for the family link or code once. The key is checked before the consent is used up: an unknown key starts the page again with an error. On *Allow*, the grant is stored with `userId` = the family id (the SHA-256 hash, never the key) and props `{ familyId }`. The page sends `no-store`, a strict CSP and `frame-ancestors 'none'`; the library binds the form to the browser with a `__Host-` cookie.

**Storage:** the library keeps its records in a Workers KV namespace bound as `OAUTH_KV` (production and previews have separate namespaces, see `wrangler.toml` and `docs/deployment.md`). Tests and `npm run serve` use `worker/dev/memoryKv.ts`, an in-memory stand-in with the same get, put (expiry, metadata), delete and list-by-prefix behaviour. KV is eventually consistent: a record written or deleted at one Cloudflare location can take up to about 60 seconds to show at others. What the library stores, per its documentation:
- Client records (`client:<id>`), grants (`grant:<familyId>:<grantId>`, with key metadata for listing), access and refresh tokens (`token:<familyId>:<grantId>:<tokenId>`), and consent and CIMD bookkeeping, each with a TTL.
- Access tokens, refresh tokens, authorization codes and client secrets only as hashes.
- Grant `props` encrypted with AES-GCM, under a key wrapped by the token itself, so they can't be read from storage alone.
- Grant `userId` and `metadata` in clear, to list and revoke grants. Here `userId` is the family id hash and `metadata` is empty.

Lifetimes: access tokens last 1 hour. A grant ends 60 days after its last refresh (`refreshTokenTTL` and `refreshTokenIdleTTL`), so it lasts while the assistant uses it.

**Revoking:** revocation takes effect at once where it is made, but a revoked token may keep working for up to about 60 seconds at other Cloudflare locations (KV caching). `GET /api/assistant-access` (family key as bearer) lists the family's grants with the client name and scope, and `DELETE` revokes them all through the library's `listUserGrants` and `revokeGrant`. The parent view shows the list and a *Revoke all assistant access* button. `DELETE /api/family` revokes them too. A tool call also checks that the family still exists.

**Tools** (`worker/src/mcp.ts`). Read tools need `progress:read`; edit tools need `progress:read` and `progress:write`.

| Tool | Kind | What |
| --- | --- | --- |
| `get_overview` | read | Facts by status, reviews today and last 7 days, due today, last practice, decks and unlocked families |
| `get_family_progress` | read | Per family: unlocked, suspended, facts by status, learned fraction (drives unlocks), accuracy, median time, mean stability |
| `get_fact_progress` | read | Per fact: status, FSRS stability, difficulty, due, reps, lapses, attempts, first-try accuracy, median time |
| `get_session_history` | read | Sessions (answers on one device less than 20 min apart): accuracy, time, new facts, misses |
| `get_due` | read | Facts due within N hours, and what the next session would hold |
| `get_settings`, `get_decks` | read | Settings with their last-change times; decks, families and cards |
| `update_settings` | edit | New facts per day, session caps, unlock rule, deck order, per-deck enabled and speed thresholds, within bounds |
| `unlock_families` | edit | Unlock families now |
| `set_suspended` | edit | Suspend or unsuspend facts and families |
| `put_custom_deck` | edit | Add or replace a custom deck (built-in decks refused, version bumped, removed card ids reported) |

Reads replay the review log on the server with the same `replay()`, `cardStats()` and `planSession()` as the app (`src/core/report.ts`).

Edits (`src/core/edits.ts`, `worker/src/familyStore.ts`) are pure functions that return new settings stamped with `stampClock`, exactly as a change on a device is. The server merges them into the stored settings with `mergeSettings` and writes them with a compare-and-swap on the stored document, retrying if a device synced in between. Decks are written only if they win `newerDeck`. Devices then pick the change up through the normal sync merge. A field a device changed more recently (by its clock) keeps the device's value, and the tool says so. No tool writes to the `events` table: answers and resets are only ever recorded on a device.

**Limits:**
- Day boundaries ("today", the same-day grading rule in replay) use the Worker's time zone, UTC, not the family's. Due times are exact. Near the 4 a.m. rollover, a server report can count a day differently from the device, and in the rare case that two devices graded the same fact either side of that boundary, server-side card state can differ slightly from the device's.
- Each tool call reads and replays the family's whole log. That is fast for a year of practice, but it uses Worker CPU time.

## Design decisions

These depart from, or fill gaps in, the original spec. Each is backed by tests in `tests/`.

1. **Parent gate is press-and-hold, not an arithmetic question.** A child practising arithmetic would soon answer the question.
2. **Only the first answer of the day updates FSRS.** In-session retries after a miss or slow lapse would otherwise inflate stability. Speed is rated from the first review (defaults: 1.75 s Easy / 2.5 s Good / 4 s Hard / > 4 s Again with silent in-session re-queue, and 95% target retention). New defaults are never migrated into saved settings: a family keeps its values, `lapseMs` unset means no `Again` band, and the parent view marks every setting that differs from the defaults (the "recommended" values) with a one-tap way back. Pausing, backgrounding the app, or leaving a card unanswered for 30 s defers the interrupted card back into the queue so away-time never skews latency.
3. **Speed thresholds get 0.5 s per extra answer digit by default**, on top of the per-deck thresholds, because typing "56" takes longer than typing "8". Grown-ups can launch a calm 18-number copy-typing run from **Grown-ups → Plan → Advanced → Number pad** (`PadPractice`) that measures median inter-digit keystroke intervals (rounded to 50 ms) without arithmetic or review-log side effects; the child always lands on a calm finish screen, and a grown-up reviews and applies the measured `perExtraDigitMs` across all decks from behind the gate. Latest calibration results are kept in device-local metadata (`padCalibration`) because typing speed depends on the physical device.
4. **The two built-in decks run in parallel.** New facts come from the times tables first, and from addition and subtraction while the next times-table family waits for its unlock threshold.
5. **A missed card is re-queued at most 3 times per session**, then waits until tomorrow, so a child can't get stuck on one fact.
6. **The review backlog comes first, and `Easy` new facts are replaced in-session.** New facts are added only when due reviews leave room under the session cap. A brand-new fact answered `Easy` doesn't consume the `newPerDay` budget—unlocks are checked immediately and a replacement new fact is appended to the session, up to `4 × newPerDay` per day.
7. **No cached card state.** Replay at launch is fast enough, and it removes a whole class of consistency bugs.
8. **Reset is an event**, so the log stays append-only and syncs naturally.
9. **One Worker serves both the app and the API.** One origin means no CORS, and the deploy unit is a single Worker.
10. **The sync API is Worker-agnostic.** The handler takes Web `Request` objects and a minimal D1 interface, so it is tested in Node against real SQLite.
11. **Lighthouse's PWA category no longer exists.** The browser test checks installability (manifest, icons, iOS tags, service worker, offline start) directly instead.
12. **The MCP server lives in the same Worker and database.** One deploy, one origin for the app, the API, OAuth and MCP, and previews get the whole stack, using the shared preview database and OAuth namespace rather than production's.
13. **OAuth storage is Workers KV.** It is the library's supported storage. The cost is eventual consistency: a revoked token can keep working for up to about a minute at other locations, which is acceptable for read and edit access to practice settings. Previews use their own namespace so test grants never mix with production.
14. **An assistant is bound to a family by its key, checked once.** There are no accounts, so the family key is the identity. Only its hash is stored, in the grant.
15. **Remote edits are settings changes, never events.** They go through the same per-field clock and merge as a device's change, so they can't rewrite history and every device converges.

## Appearance and safe areas

- **Design system ("Night sky"):** one system, loud for the child and quiet for grown-ups. The child's screens (home, practice, pause, done, number-pad practice) are a dark sky: navy `#1D2142`, gold `#FFC94A`, cream text, chunky tiles with 3 px ink outlines and hard offset shadows, display type in Bricolage Grotesque and body text in Nunito. The grown-ups' screens are paper (`#F7F5EF`) in the same navy and gold, with soft card shadows. Each fact family is a constellation and each fact a star; a star is lit once the fact is *learned* (FSRS stability ≥ 7 days), so the sky shows the same progress as the parent grids.
- **Star map (home):** a canvas, not SVG, so hundreds of stars pan and pinch-zoom smoothly. `starMap.ts` is pure geometry: every family of the enabled decks, interleaved across decks by rank (locked ones too), is placed along a golden-angle spiral (`SPACING·√i`), so positions depend only on that order and nothing moves when a family unlocks. Each family gets a picture figure (families of up to 5 facts get one of 4 small pictures, larger ones one of 24) and its facts are spread along the figure's lines, corners first. Brightness comes from `learnState`: locked hidden, new a speck, learning/suspended soft, learned bright, mastered gold with a slow twinkle. Lines are drawn only when every non-suspended fact in a family is learned or mastered. Star size scales with √zoom, clamped, so stars stay readable far out without turning into blobs close in. The first time a family completes on a device, the camera flies to it and the lines draw in; families already celebrated are listed in `localStorage` (`ff-sky-complete`), and the first run records everything already complete without celebrating. Motion (twinkle, fly-to, sparkles) is off with `prefers-reduced-motion`.
- **Theme switching:** `App` sets `<html data-theme="sky|paper">` before render (and the `theme-color` metas to match), and `html[data-theme='sky']` overrides the paper variables. The sky ignores `prefers-color-scheme`; the paper palette has a dark-mode block. `index.html` starts as `sky` and the manifest colours are navy, so the cold-start splash matches the child's home.
- **Fonts:** self-hosted latin-subset variable WOFF2 files in `src/ui/fonts/` (SIL OFL, licences alongside), precached by the service worker. No third-party font requests.
- **Grown-ups view:** four tabs (*How it's going*, *Every fact*, *Plan*, *Devices*). Settings a family rarely needs (target retention, speed bands, number-pad calibration, device details, reset) sit in *Advanced* folds. Answer grades are shown as Quick / Steady / Slow / Missed (FSRS Easy / Good / Hard / Again).
- **Safe areas:** `viewport-fit=cover` with `apple-mobile-web-app-status-bar-style: default`. The study screen pads itself with `env(safe-area-inset-*)`. In the parent view the document does not scroll: `.parent` is a flex column with a fixed opaque `.head` (holding the top inset in its padding) and a `.body` that scrolls, so content never passes under the status bar. *This device → Safe area* shows what the device reports.
- **Parent dashboard:** at `min-width: 900px` with a hover pointer the *How it's going* tab becomes two columns (`.dash` > `.col`). Phones and iPads without a pointer keep one column.
