# AGENTS.md

Guidance for coding agents (and humans) working in this repository. For the background, read `README.md`, `docs/architecture.md` and `docs/deployment.md`.

## Project

This is a local-first PWA that drills a 7-year-old on arithmetic facts, using FSRS spaced repetition, typed answers and a parent view. It is built with TypeScript, Preact and Vite. Data is stored in IndexedDB. Optional sync goes through a Cloudflare Worker with D1, and the same Worker serves the app.

The live app deploys automatically from `main` via Cloudflare Workers Builds. **Anything merged into `main` goes live for a child within minutes.**

## Commands

| Command | Use |
| --- | --- |
| `npm ci` | install dependencies (Node 22, see `.node-version`) |
| `npm test` | unit and integration tests (Vitest; `vitest.config.ts` sets `TZ=America/New_York` to exercise DST) |
| `npm run build` | type-check (`tsc --noEmit`) and production build into `dist/` |
| `npm run e2e` | Playwright browser test against `dist/` (run `npm run build` first) |
| `npm run serve` | `dist/` and the sync API on http://localhost:8787 (Node + SQLite) |
| `npm run dev` | Vite dev server (no service worker); `/api` is proxied to `npm run serve` |

Run `npm test`, `npm run build` and `npm run e2e` before proposing a merge to `main`. All three must pass.

## Rules

- **Keep `src/core/` pure.** It must have no DOM, no IndexedDB and no `Date.now()`, and the clock is always injected. New scheduling or merge logic goes here, with unit tests.
- **The review log is append-only and is the source of truth.** Never edit or delete events. Express changes as new events (see `reset`). Card state is derived by `replay()` and must not be persisted.
- **Replay must stay deterministic.** If you change `applyEvent`, `rateAnswer` or the FSRS parameters, the "replay equals live state" and two-device convergence tests must still pass.
- **Merge rules in `src/core/sync.ts` are shared by the app and the server.** Change both sides together and keep merges symmetric: `merge(a, b)` must equal `merge(b, a)`.
- **Card ids are stable.** Never rename ids in the built-in decks (`src/core/defaultDecks.ts`), because progress is keyed on them. Bump the deck `version` when a deck's content changes.
- **D1 migrations go in a new numbered file** in `worker/migrations/` and must be backwards compatible with the running Worker. They are applied by hand, to the preview database (`npm run db:migrate:preview`) and then production (`npm run db:migrate`), before the code that needs them is merged (see `docs/deployment.md`). Never edit an applied migration.
- **The Worker name in `wrangler.toml` (`fast-fluency-trainer`) must match the Cloudflare dashboard.** Don't change it, or either D1 `database_id`, without the owner. Every new binding needs a preview-safe entry under `[previews]`, or preview builds fail.
- **Child-facing UI:**
  - Use calm feedback: no timers, streaks, points or punishing sounds.
  - Use large touch targets (keys ≥ 56 px) and no accidental zoom or scroll.
  - Keep the parent view behind the press-and-hold gate.
- **Secrets and privacy:**
  - Never commit API tokens, family sync keys, `.env` files or local `.sqlite` files.
  - The repository is public.
  - Don't add analytics or third-party requests.
- **Offline first:** practice must work with no network. Sync failures are shown in the parent view and never block the child.

## Workflow

- Work on a feature branch. `main` is production. Every pushed branch gets a preview deployment, which uses the shared preview database and OAuth namespace (not production's), so you can check a change on a device before merging. The long-lived scratch branch `mcp-staging` (never merged to `main`) gives a stable preview URL (see `docs/deployment.md`).
- Record user-visible changes in `CHANGELOG.md` under *Unreleased*. There is no version to bump. The app is identified by its **build number**: the number of commits in the built branch, computed by `scripts/build-info.mjs` at build time and shown in the parent view. When a release reaches `main`, retitle *Unreleased* as `Build <n> - <date>`, where `<n>` is `git rev-list --count HEAD` of the release commit, and start a new empty *Unreleased*.
- Keep `main`'s history linear (fast-forward merges or rebase, never force-push), so build numbers keep going up.
- Update `docs/architecture.md` when you change the data model, the sync API or a design decision. Update `docs/deployment.md` when you change hosting, the build or migrations.
- Keep a test with each bug fix that would have caught it.
