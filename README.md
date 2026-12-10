# Number Facts: a fact-fluency trainer

A small, local-first PWA that drills a child on arithmetic facts (times tables 2–12, addition and subtraction to 20) with spaced repetition (FSRS), typed answers on a big number pad and a parent view. It works offline. An optional sync server (a Cloudflare Worker) keeps a copy so several devices, such as the child's iPad and a parent's phone, share the same progress. There are no accounts.

## Using it on an iPhone or iPad

1. Open the site in **Safari**.
2. Tap **Share** (the square with an arrow), then **Add to Home Screen**, then **Add**.
3. Open **Facts** from the home screen and practise **only from there**. Safari and the home-screen app keep separate storage, so progress made in a Safari tab does not carry over. The app shows a reminder when it is opened in a Safari tab.

**Parent view:** press and hold the faint gear in the top-right corner for 2 seconds. A tap does nothing, so a child won't open it by accident. A small orange dot on the gear means a backup is due or an app update is waiting.

**Backups:** in the parent view, tap *Export backup* and choose *Save to Files* (or AirDrop it to a laptop). iOS storage for home-screen apps is durable in practice but still best-effort, so the parent view reminds you after 14 days without a backup. *Import backup or deck…* restores a backup (it replaces everything) or adds or updates a deck.

**Updates:** a new version downloads in the background. If it arrives within a few seconds of launch it applies straight away. Otherwise the parent view shows *Update available* with an *Update now* button. The version and build time are shown under *This device*.

**Sync between devices (optional):** in the parent view, open *Sync between devices* and tap *Turn on sync*. Then tap *Add a device…* to see a link, a QR code and a code. On the other device, install the app first, open it, choose *Join a family* (on the home screen of a fresh install, or in the parent view) and paste the link or type the code. You can choose whether the device is the child's (for practising) or a parent's, which opens straight on the progress view. A QR code or link opens in Safari, whose storage is separate from the home-screen app, so Safari shows the code to copy and the install steps instead of joining there.

- Each device keeps working offline. Answers queue up and are sent when the device is back online, and devices also sync at launch, when the app comes to the front, after each session and a few seconds after each answer. A parent's phone also refreshes every minute while it is open.
- If two devices change different settings, both changes are kept. If they change the same setting, the later change wins. If the child practises the same fact on two devices on the same day, only the earlier answer counts for scheduling.
- Anyone with the family link can see and change the progress, so share it only between your own devices. *Delete server copy* erases the family's data from the server, and each device keeps its own copy.
- With sync on and working, the 14-day backup reminder is not shown. Exporting a backup is still possible.

**Reminders:** the app sends no notifications. Use an iOS Reminder or alarm for the daily session.

## How practice works

- A session ends at **40 cards or 10 minutes** of active time, whichever comes first (each card counts for at most 30 s). Whatever is still due carries over.
- **New facts:** 3 per day (adjustable), from the earliest unlocked family. New facts are only added when the review backlog leaves room in the session, so after a missed week she catches up first.
- **Unlocking:** each deck's families unlock in order. The next family opens when 80% of the current one has reached an FSRS stability of 7 days or more. The parent can also unlock the next family by hand.
  - Times tables: 2, 10, 5, 3, 4, 8, 6, 9, 11, 7, 12. Within each table the easy and already-known multipliers come first (×1, ×2, ×10, ×5, …), so later tables start with facts whose turnaround she already knows.
  - Adding and subtracting to 20, grouped by strategy, with each addition family followed by its inverse subtraction family: +1/+2, doubles/halves, make ten, +10, near doubles, other sums within 10, +9, bridging ten.
  - Both decks run in parallel. New facts come from the times tables first, and from addition and subtraction when the times-table family is waiting on its unlock threshold. The order can be changed in the parent view.
- **Grading** is automatic. A wrong answer is rated `Again`. A correct answer is rated `Good` until the fact has been answered correctly 3 times in a row on separate days. After that, speed counts: under 3 s is `Easy`, 3–8 s is `Good`, over 8 s is `Hard`, with 0.5 s extra for each answer digit after the first. Thresholds are per deck. An answer that takes over 30 s counts as an interruption and is rated `Good`.
- **A miss** shows the correct answer, with an optional *Show me* picture (a dot array for ×, ten-frames for + and −). The card comes back 3–5 cards later in the same session, up to 3 tries. FSRS schedules it for the next day.
- **Day boundary:** 4 a.m. local time.

## Deck file format

```json
{
  "deckId": "squares",
  "name": "Square numbers",
  "version": 1,
  "familyNames": { "sq-small": "Squares to 25" },
  "cards": [
    { "id": "sq-2", "prompt": "2 × 2", "answer": 4, "family": "sq-small", "order": 2, "partner": "sq-x" }
  ]
}
```

- `id` must be stable. Progress is keyed on it, so re-importing an edited deck keeps progress on unchanged ids.
- `answer` is a non-negative integer. `order` sets the introduction order, and a family's position is the lowest `order` among its cards.
- `familyNames` (display names) and `partner` (a related card that should not be shown straight after this one) are optional extensions to the spec's format.
- Prompts written as `a × b`, `a + b` or `a − b` get a *Show me* picture. See `docs/example-deck.json`.

## Development

```sh
npm install
npm run dev         # local dev server (no service worker)
npm test            # unit tests (Vitest, fake clock, fake IndexedDB, run in a DST time zone)
npm run build       # type-check + production build into dist/
npm run e2e         # Playwright browser test against the built app (mobile viewport), incl. two-device sync
npm run serve       # dist/ + the sync API on http://localhost:8787 (Node + SQLite stand-in for the Worker)
```

For the dev server to sync, run `npm run serve` alongside `npm run dev`. Vite proxies `/api` to it.

Layout:

- `src/core/`: framework-free logic, including the FSRS wrapper and log replay (`scheduler.ts`), rating (`rating.ts`), session planning (`plan.ts`), the in-session queue (`session.ts`), unlocks, decks, stats, backup format and the 4 a.m. day maths. It has no DOM or storage code, and the clock is injected.
- `src/storage/`: the `Repo` interface and its IndexedDB implementation (`idb`).
- `src/app/`: the controller (glue between core and storage), the sync client (`sync.ts`), and the iOS and service-worker specifics.
- `worker/`: the sync server (its Wrangler config is `wrangler.toml` at the repo root). `src/handler.ts` is the API as a plain `Request → Response` function over a D1-shaped database, so the same code runs in the Worker (`src/index.ts`), in the tests and in the local server (`dev/`, Node's built-in SQLite). The schema is in `migrations/`.
- `src/ui/`: Preact components.

**Data model:** the review log is append-only and is the source of truth. Card state is rebuilt by replaying it through FSRS at every launch (about 0.2 s for a heavy year of use). Only the first answer to a card in a scheduling day updates FSRS. Same-day re-tries after a miss are logged (`graded: false`) for statistics but don't touch the schedule. *Reset progress* appends `reset` events instead of deleting anything.

**Sync:** the merge rules are in `src/core/sync.ts` and are shared by the app and the server.
- Events are a set union by `id`.
- Settings are last-writer-wins per field, using per-field timestamps.
- Decks are last-writer-wins per deck, by version and then `updatedAt`.

The server stores events with an increasing `seq` that clients use as a pull cursor, and it never stores the family key, only its SHA-256.

API: `POST /api/sync` with `Authorization: Bearer <family key>` and body `{cursor, events, settings, settingsClock, decks, create?}` returns `{events (after cursor, paged), cursor, hasMore, settings, settingsClock, decks}`. `DELETE /api/family` erases the family's data.

## Deploying

**With sync (Cloudflare Workers + D1):** one Worker serves both the app and `/api`, so they share an origin. The free plan is plenty for one family. `wrangler.toml` at the repo root holds the Worker name (`fast-fluency-trainer`) and the D1 binding (database `number-facts`).

*Automatic deploys from GitHub (Workers Builds).* Set this up once in the Cloudflare dashboard:

1. Workers & Pages → *Create application* → *Import a repository* (GitHub), and pick this repository. If the Worker already exists, use *Settings → Builds → Connect* instead.
2. Settings:
   - **Worker / project name:** `fast-fluency-trainer`. It must match `name` in `wrangler.toml`, or the build fails.
   - **Production branch:** `main`.
   - **Build command:** `npm run build:ci`. This runs the unit tests, so a failing test stops the deploy, and then builds the app.
   - **Deploy command:** `npx wrangler deploy` (the default).
   - **Root directory:** leave it empty (the repository root).
3. Save and deploy. After that, every push to `main` builds and deploys. Node is pinned to 22 by `.node-version`.

*Database migrations are run by hand*, because the token Workers Builds creates can't edit D1. Run this once now, and again whenever a file is added to `worker/migrations/`:

```sh
npx wrangler login
npm run db:migrate      # wrangler d1 migrations apply number-facts --remote
```

*Manual deploy* (without GitHub): `npm run build && npm run db:migrate && npm run deploy`.

The app is then at `https://fast-fluency-trainer.<your-subdomain>.workers.dev`. A custom domain can be added under the Worker's *Settings → Domains & Routes*. To test locally in the real Workers runtime, run `npx wrangler d1 migrations apply number-facts --local && npx wrangler dev`.

**Without sync:** the build is a static site in `dist/`, served over HTTPS. *Turn on sync* then reports that the server can't be reached, and everything else works.

- **Cloudflare Pages:** set the build command to `npm run build` and the output directory to `dist`.
- **GitHub Pages (project site):** build with `BASE_PATH=/<repo-name>/ npm run build` and publish `dist/`. GitHub Pages for a private repository needs a paid plan.
- Icons are generated from `scripts/icon.svg` with `node scripts/make-icons.mjs`.
