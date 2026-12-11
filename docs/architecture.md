# Architecture

## Overview

```
 iPhone / iPad / parent's phone                      Cloudflare
┌───────────────────────────────┐                ┌────────────────────────────┐
│ PWA (Preact, service worker)  │  POST /api/sync│ Worker "fast-fluency-      │
│  ui/ → app/controller ─ core/ │ ─────────────▶ │   trainer"                 │
│           │        └ sync.ts  │ ◀───────────── │  /api/* → worker/handler   │
│      storage/ (IndexedDB)     │                │  else   → static dist/     │
└───────────────────────────────┘                │  D1 "number-facts"         │
                                                 └────────────────────────────┘
```

Each device works on its own IndexedDB copy and runs fully offline. Sync is an optional background merge with the family's copy on the server.

## Code layout

| Path | What it holds |
| --- | --- |
| `src/core/` | Framework-free logic with an injectable clock. It covers the FSRS wrapper and log replay (`scheduler.ts`), rating from correctness and latency (`rating.ts`), session planning (`plan.ts`), the in-session queue (`session.ts`), unlocks, decks and the built-in decks, stats, the backup format, the 4 a.m. day maths, and the sync merge rules (`sync.ts`). There is no DOM or storage code here. |
| `src/storage/` | `Repo` interface and its IndexedDB implementation (via `idb`). |
| `src/app/` | `controller.ts` (glue between core and storage), `sync.ts` (sync client), `platform.ts` (iOS, persistence and service worker). |
| `src/ui/` | Preact components: study screen, number pad, hints, parent view, sync panel. |
| `worker/src/` | Sync API. `handler.ts` is a plain `Request → Response` function over a D1-shaped database. `index.ts` is the Worker entry. |
| `worker/migrations/` | D1 schema migrations, applied in order. |
| `worker/dev/` | Node stand-in for the Worker (`node:sqlite`), used by tests, `npm run serve` and the browser test. |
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
| Device-local meta | Device id, sync config (key, cursor), role (child or parent), the outbox of unsent events. None of this is synced. |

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

## Design decisions

These depart from, or fill gaps in, the original spec. Each is backed by tests in `tests/`.

1. **Parent gate is press-and-hold, not an arithmetic question.** A child practising arithmetic would soon answer the question.
2. **Only the first answer of the day updates FSRS.** In-session retries after a miss would otherwise inflate stability. The "3 correct in a row before speed counts" rule therefore means 3 days.
3. **Speed thresholds get 0.5 s per extra answer digit**, on top of the per-deck thresholds, because typing "56" takes longer than typing "8".
4. **The two built-in decks run in parallel.** New facts come from the times tables first, and from addition and subtraction while the next times-table family waits for its unlock threshold.
5. **A missed card is re-queued at most 3 times per session**, then waits until tomorrow, so a child can't get stuck on one fact.
6. **The review backlog comes first.** New facts are added only when due reviews leave room under the session cap.
7. **No cached card state.** Replay at launch is fast enough, and it removes a whole class of consistency bugs.
8. **Reset is an event**, so the log stays append-only and syncs naturally.
9. **One Worker serves both the app and the API.** One origin means no CORS, and the deploy unit is a single Worker.
10. **The sync API is Worker-agnostic.** The handler takes Web `Request` objects and a minimal D1 interface, so it is tested in Node against real SQLite.
11. **Lighthouse's PWA category no longer exists.** The browser test checks installability (manifest, icons, iOS tags, service worker, offline start) directly instead.

## Appearance and safe areas

- **Theme:** all colours are CSS variables in `src/ui/styles.css`. A `prefers-color-scheme: dark` block overrides them, so the app follows the system with no setting or stored state. SVG hints use the same variables. `index.html` carries light and dark `theme-color` metas. The web manifest can only hold one `theme_color`/`background_color` (light), so a cold-start splash on an installed app stays light.
- **Safe areas:** `viewport-fit=cover` with `apple-mobile-web-app-status-bar-style: default`. The study screen pads itself with `env(safe-area-inset-*)`. In the parent view the scroll container has no top padding: the sticky header sits at `top: 0`, is opaque and full-bleed, and holds the top inset in its own padding, so scrolled content never shows above or behind it.
- **Parent dashboard:** at `min-width: 900px` with a hover pointer it becomes two columns (`.dash` > `.col`). Phones and iPads without a pointer keep one column.
