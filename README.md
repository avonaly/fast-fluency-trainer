# Fast Fluency: a fact-fluency trainer

A small, local-first PWA that drills a child on arithmetic facts (times tables 2–12, addition and subtraction to 20) with spaced repetition (FSRS), typed answers on a big number pad and a parent view. It works offline. An optional sync server (a Cloudflare Worker) keeps a copy so several devices, such as the child's iPad and a parent's phone, share the same progress. There are no accounts.

**Live app:** https://fast-fluency-trainer.avonaly.workers.dev. Open it in Safari on the iPhone, then add it to the Home Screen as described below.

## Using it on an iPhone or iPad

1. Open the site in **Safari**.
2. Tap **Share** (the square with an arrow), then **Add to Home Screen**, then **Add**.
3. Open **Fast Fluency** from the home screen and practise **only from there**. Safari and the home-screen app keep separate storage, so progress made in a Safari tab does not carry over. The app shows a reminder when it is opened in a Safari tab.

**Parent view:** press and hold the faint gear in the top-right corner for 2 seconds. A tap does nothing, so a child won't open it by accident. A small orange dot on the gear means a backup is due or an app update is waiting.

**Backups:** in the parent view, tap *Export backup* and choose *Save to Files* (or AirDrop it to a laptop). iOS storage for home-screen apps is durable in practice but still best-effort, so the parent view reminds you after 14 days without a backup. *Import backup or deck…* restores a backup (it replaces everything) or adds or updates a deck.

**Updates:** a new version downloads in the background. If it arrives within a few seconds of launch it applies straight away. Otherwise the parent view shows *Update available* with an *Update now* button. The build number (the number of commits on `main`), its commit and its date are shown under *This device*.

**Sync between devices (optional):** in the parent view, open *Sync between devices* and tap *Turn on sync*. Then tap *Add a device…* to see a link, a QR code and a code. On the other device, install the app first, open it, choose *Join a family* (on the home screen of a fresh install, or in the parent view) and paste the link or type the code. You can choose whether the device is the child's (for practising) or a parent's, which opens straight on the progress view. A QR code or link opens in Safari, whose storage is separate from the home-screen app, so Safari shows the code to copy and the install steps instead of joining there.

- Each device keeps working offline. Answers queue up and are sent when the device is back online, and devices also sync at launch, when the app comes to the front, after each session and a few seconds after each answer. A parent's phone also refreshes every minute while it is open.
- If two devices change different settings, both changes are kept. If they change the same setting, the later change wins. If the child practises the same fact on two devices on the same day, only the earlier answer counts for scheduling.
- Anyone with the family link can see and change the progress, so share it only between your own devices. *Delete server copy* erases the family's data from the server, and each device keeps its own copy.
- With sync on and working, the 14-day backup reminder is not shown. Exporting a backup is still possible.

**AI assistant (optional):** with sync on, an AI assistant that supports remote MCP servers with OAuth (Claude, for example) can read the progress and change settings through a custom connector (an MCP server in the same Worker).

1. In your assistant, add a custom connector (a remote MCP server). In Claude this is **Settings → Connectors → Add custom connector**; on a Team or Enterprise plan an owner may have to add it for the organization first.
2. Name it *Fast Fluency* and enter the URL `https://fast-fluency-trainer.avonaly.workers.dev/mcp`. Leave the advanced OAuth fields empty: the assistant registers itself.
3. Choose **Connect**. A Fast Fluency page opens and asks for the **family link or code** (parent view → *Sync between devices* → *Add a device…*). It shows which app is asking and where access goes, and what it may do. *See progress* is always granted. *Change settings* is ticked by default: untick it for read-only access. Then tap **Allow**.
4. Ask the assistant things like "Which times-table facts is she slowest on?", "What's due tomorrow?" or "Give her 4 new facts a day and suspend the 12s for now".

- The assistant can read per-fact and per-family progress (accuracy, answer times, FSRS stability, due dates), practice sessions, what is due, unlocks, settings and decks. It can change new facts per day, session limits, deck order and per-deck settings, unlock and suspend families and facts, and add or update custom decks. It can never record answers or change practice history.
- Changes reach each device at its next sync, like a change made on another device.
- The code is checked once and not stored; the connection is tied to that family. It lasts while the assistant uses it and ends after 60 days unused.
- **Revoke all assistant access** in the parent view (under *Sync between devices*) ends every assistant connection to the family at once. The assistant then needs the code again. *Delete server copy* also ends them.

**Reminders:** the app sends no notifications. Use an iOS Reminder or alarm for the daily session.

## How practice works

- A session ends at **40 cards or 10 minutes** of active time, whichever comes first (each card counts for at most 30 s). Whatever is still due carries over.
- **New facts:** 3 per day (adjustable), from the earliest unlocked family. New facts answered `Easy` on first sight don't consume that budget—a replacement new fact is pulled into the session (up to 4× the daily budget, and still within the session caps), so familiar tables breeze through while unfamiliar ones stop at 3. New facts are only added when the review backlog leaves room in the session, so after a missed week she catches up first.
- **Unlocking:** each deck's families unlock in order. The next family opens when 80% of the current one has reached an FSRS stability of 7 days or more. The parent can also unlock the next family by hand.
  - Times tables: 2, 10, 5, 3, 4, 8, 6, 9, 11, 7, 12. Within each table the easy and already-known multipliers come first (×1, ×2, ×10, ×5, …), so later tables start with facts whose turnaround she already knows.
  - Adding and subtracting to 20, grouped by strategy, with each addition family followed by its inverse subtraction family: +1/+2, doubles/halves, make ten, +10, near doubles, other sums within 10, +9, bridging ten.
  - Both decks run in parallel. New facts come from the times tables first, and from addition and subtraction when the times-table family is waiting on its unlock threshold. The order can be changed in the parent view.
- **Grading** is automatic. A wrong answer is rated `Again`. A correct answer is rated by speed straight away: under 1.75 s is `Easy`, 1.75–2.5 s is `Good`, 2.5–4 s is `Hard`, and over 4 s (up to 30 s) is `Again` (scheduled for tomorrow and silently re-queued in the same session, while still showing a calm `✓`). Each answer digit after the first gets 0.5 s extra (adjustable or calibrated in the parent view), thresholds are per deck, and target retention defaults to 95%. An answer that takes over 30 s counts as an interruption and is rated `Good`.
- **Number-pad practice & calibration:** in the parent view under *Plan → Advanced → Number pad*, tap *Practise & calibrate number pad* to start a calm 18-number copy-typing run (1-, 2- and 3-digit numbers, no maths, no effect on progress). It always finishes on a calm child screen and saves the measured per-digit time on the device; press and hold the gear to return to the parent view, inspect the median times, and apply or adjust the extra time per digit.
- **Pausing & resuming:** tap the pause button (or switch away from the app) to hide the current card behind a calm *Paused* screen. Resuming moves the interrupted card back into the queue and shows the next card with a fresh clock (or caps it at `Good` if it was the last card left). In-progress session state is also saved in `localStorage` so quitting and reopening on the same day lands on the *Paused* screen with progress and re-queued cards intact; returning on a new scheduling day starts fresh from the home screen.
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
npm run serve       # dist/, the sync API and the MCP server on http://localhost:8787 (Node + SQLite stand-in for the Worker)
```

For the dev server to sync, run `npm run serve` alongside `npm run dev`. Vite proxies `/api` to it. To try the MCP server locally, point an MCP client (for example the MCP Inspector) at `http://localhost:8787/mcp`.

Before pushing, run `npm test`, `npm run build` and `npm run e2e`.

## Documentation

- [docs/architecture.md](docs/architecture.md): code layout, data model, sync design and API, the MCP server and its OAuth, and the main design decisions.
- [docs/deployment.md](docs/deployment.md): how the live app is hosted and released, database migrations, rollback and troubleshooting.
- [CHANGELOG.md](CHANGELOG.md): what changed in each build.
