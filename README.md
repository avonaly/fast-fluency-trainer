# Number Facts: a fact-fluency trainer

A small, local-first PWA that drills a child on arithmetic facts (times tables 2–12, addition and subtraction to 20) with spaced repetition (FSRS), typed answers on a big number pad and a parent view. It has no accounts and no server, and it works offline.

## Using it on an iPhone or iPad

1. Open the site in **Safari**.
2. Tap **Share** (the square with an arrow), then **Add to Home Screen**, then **Add**.
3. Open **Facts** from the home screen and practise **only from there**. Safari and the home-screen app keep separate storage, so progress made in a Safari tab does not carry over. The app shows a reminder when it is opened in a Safari tab.

**Parent view:** press and hold the faint gear in the top-right corner for 2 seconds. A tap does nothing, so a child won't open it by accident. A small orange dot on the gear means a backup is due or an app update is waiting.

**Backups:** in the parent view, tap *Export backup* and choose *Save to Files* (or AirDrop it to a laptop). iOS storage for home-screen apps is durable in practice but still best-effort, so the parent view reminds you after 14 days without a backup. *Import backup or deck…* restores a backup (it replaces everything) or adds or updates a deck.

**Updates:** a new version downloads in the background. If it arrives within a few seconds of launch it applies straight away. Otherwise the parent view shows *Update available* with an *Update now* button. The version and build time are shown under *This device*.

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
npm run e2e         # Playwright browser test against the built app (mobile viewport)
```

Layout:

- `src/core/`: framework-free logic, including the FSRS wrapper and log replay (`scheduler.ts`), rating (`rating.ts`), session planning (`plan.ts`), the in-session queue (`session.ts`), unlocks, decks, stats, backup format and the 4 a.m. day maths. It has no DOM or storage code, and the clock is injected.
- `src/storage/`: the `Repo` interface and its IndexedDB implementation (`idb`).
- `src/app/`: the controller (glue between core and storage) and the iOS and service-worker specifics.
- `src/ui/`: Preact components.

**Data model:** the review log is append-only and is the source of truth. Card state is rebuilt by replaying it through FSRS at every launch (about 0.2 s for a heavy year of use). Only the first answer to a card in a scheduling day updates FSRS. Same-day re-tries after a miss are logged (`graded: false`) for statistics but don't touch the schedule. *Reset progress* appends `reset` events instead of deleting anything.

**Sync later:** merge two devices' logs as a set union of events by `id` (`mergeEvents` in `src/core/backup.ts`), then replay. A `Repo` implementation that also pushes and pulls events to a tiny backend would be the only change needed.

## Deploying

The build is a static site in `dist/`, served over HTTPS.

- **Cloudflare Pages:** set the build command to `npm run build` and the output directory to `dist`.
- **GitHub Pages (project site):** build with `BASE_PATH=/<repo-name>/ npm run build` and publish `dist/`. GitHub Pages for a private repository needs a paid plan.
- Icons are generated from `scripts/icon.svg` with `node scripts/make-icons.mjs`.
