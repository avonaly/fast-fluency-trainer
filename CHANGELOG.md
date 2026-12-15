# Changelog

All notable changes to this project are documented here, in the [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) format.

Releases are identified by **build number**: the number of commits on `main` (`git rev-list --count <commit>`). The app shows it in the parent view under *This device → App build*. Builds 1–11 were released as versions 1.0.0–1.1.1, so those names are noted next to their entries.

## [Unreleased]

### Changed
- **Night sky design for the child's screens:** home is now a star map to drag around and pinch to zoom (or use the + / − / tonight buttons). Every fact is a star whose brightness shows how well it's known (a faint speck not yet found, a soft star while practising, bright once known for a week, golden and twinkling once known for a month). Each fact family sits in its own patch of sky, and the sky grows outwards as families unlock, with the next one shown as a faint haze. When every star in a family is known, its stars join up into a picture (a kite, a whale, a rocket and 25 more) with a short celebration the first time, shown once per device. Zoom in to see each star's fact; zoom out to see the names. Home opens on tonight's stars, and a first visit is greeted by Glim the firefly. Practice uses chunky navy-and-gold tiles and sends a star up on each correct answer; a miss says *Let's trace this one* and the dot picture is drawn as stars; pause shows passing clouds (*I'm back*); the finish screen says *You lit N stars*; when nothing is due the stars are resting. Calm as before: no timers, streaks, points or sounds.
- **Grown-ups view redesigned:** quiet paper in the same navy and gold, split into four tabs (*How it's going*, *Every fact*, *Plan*, *Devices*), with rarely needed settings in *Advanced* folds, a plain-language summary line, a constellation progress list, and plain words throughout (*not started*, *practising*, *knows it*; *Skip for now*; answers rated *Quick*, *Steady*, *Slow* or *Missed*).
- **Add-to-Home-Screen page** (first visit in Safari on iPhone and iPad) redone in the night-sky style: three numbered step cards with the Share and Add icons and the app's own icon, and an arrow pointing at Safari's Share button. The family-join version shows the code with a copy button above the same steps.
- **Fonts:** Bricolage Grotesque and Nunito, self-hosted and available offline.

## Build 41 - 2026-12-13

### Added
- **Number-pad practice & per-digit calibration:** added a **Number pad** panel under *Grown-ups → Settings* with an editable *Extra time per digit* field and a **Practise & calibrate number pad** launcher. It runs a calm 18-number copy-typing drill (6 single-, 6 two-, and 6 three-digit numbers covering keys 0–9, with no arithmetic or progress impact) that ends on a child-only *Well done!* screen and saves device-local median keystroke timings for grown-ups to review and apply across all decks.

## Build 39 - 2026-12-13

### Added
- **Recently completed cards in Grown-ups:** the *Today* section now shows the most recently completed facts as compact wrapping chips (newest first, one per card, with first-try rating badge, response time, and retry count), grouped by scheduling day when earlier days are shown and expandable beyond 12 cards.

## Build 37 - 2026-12-12

### Changed
- **Deck speed settings wording:** replaced *“Easy” under* / *“Good” up to* / *“Again” over* with three consistent upper bounds (*Easy up to*, *Good up to*, *Hard up to*), styled FSRS rating names (*Easy*, *Good*, *Hard*, *Again*) as inline badges, and clarified the explanatory note below.
- **Auto-pause after 30 s:** practice now automatically pauses if a card sits unanswered for 30 s, deferring the card back into the session queue instead of grading a distracted answer.
- **UI polish across child and Grown-ups screens:** added mobile section jump links and collapsible *Families* panels to balance the Grown-ups dashboard; opened card details directly beneath the tapped grid with a close button, consistent formatting, and *Due today* labels; clarified the deck priority badge (*First for new facts* / *Move to first*); tightened *7-day answers*, paired button sizing, toast width, and a lightweight inline MCP connector URL copy action (hiding *Revoke all* when no connections exist); and refined Study prompt spacing, the Paused teacup illustration, and the Home join link.

## Build 32 - 2026-12-12

### Changed
- The app is renamed from Number Facts to Fast Fluency (page title, installed app name, sync link title, connector and consent page text, backup file name). Storage keys, sync identifiers and the Worker name are unchanged.

## Build 31 - 2026-12-12

### Added
- **Dynamic new-card replacement for `Easy` facts:** brand-new facts answered `Easy` on first sight no longer consume the daily `newPerDay` budget—family unlocks refresh immediately and a replacement new card is appended to the active session, up to `4 × newPerDay` per day (still bounded by session caps).
- **Session pause, auto-pause, and quit persistence:** added a Pause button to the study top bar and automatic pausing when the app is backgrounded. Pausing hides the current card behind a calm *Paused* screen with a **Continue** button; resuming defers the interrupted card back into the queue so away-time does not skew latency (or caps it at `Good` if it was the last card left). Session state is persisted to `localStorage` so force-quitting and reopening on the same day resumes on the *Paused* screen; returning after the 4 a.m. day rollover ends the stale session and returns to the home screen.
- **Recommended-value markers in the parent view:** a setting that differs from the recommended value (the default a new install starts with) gets a dot and a *Recommended: …* note. General settings have a **Use** link; each deck has a **Use recommended speeds** button that sets all its speed thresholds at once.

### Changed
- **Immediate speed grading and tighter fluency defaults:** removed the 3-review latency gate so speed grades answers from the first review, tightened default speed thresholds to 1.75 s (`Easy`) / 2.5 s (`Good`) / 4 s (`Hard`) with answers over 4 s (up to 30 s) rated `Again` and silently re-queued in-session (keeping +0.5 s per extra digit), and raised default target retention to 95% (from 90%). Existing families keep their saved values (no `Again` band, 90% retention) until a parent changes them.

### Fixed
- The parent view refuses speed thresholds out of order (`Easy` must be faster than `Good`, and `Good` faster than `Again`), as remote edits already did, and puts the field back.
- *“Again” over* now shows as empty (*off*) when it isn't set, instead of showing a value that wasn't being used.

## Build 30 - 2026-12-12

### Added
- **MCP favicon and server icons:** the MCP `initialize` response now advertises `serverInfo.icons` (PNG URLs plus an inline SVG data URI) and `websiteUrl`, the app serves `/favicon.ico` alongside `/favicon.svg`, and the OAuth consent page links to the favicon.

## Build 29 - 2026-12-12

### Added
- **Preview database seeding CLI:** `npm run db:seed` (`scripts/seed-preview.mjs`) populates or resets a test family via `/api/sync` or emits D1 SQL with `--sql`, using presets (`fresh`, `steady`, `struggling`, `due-backlog`) and optional `.env.preview` config.

## Build 28 - 2026-12-12

### Changed
- **Faster CI/preview builds:** `npm run build:ci` now runs `npm run build` without re-running unit tests, and non-production Workers CI builds skip `git fetch --unshallow` and commit counting (`Build preview`).

## Build 27 - 2026-12-12

### Fixed
- **Initial family joining screen:** wrapped the join view in the parent header and scrollable body layout with a card panel so it has proper safe-area spacing, padding, max-width, and scrolling.

## Build 25 - 2026-12-11

### Fixed
- **iOS 26 status-bar blur:** the page now has an opaque, full-width, fixed strip at the top edge (and a sticky parent header). iOS only drops its blur when it finds such an element there.
- **Parent view on iOS 26:** the page no longer scrolls under the status bar. The header is now a fixed bar and only the content below it scrolls. The header is tidier (one aligned row, subtle divider). *This device* now shows the safe-area values the phone reports, to help diagnose any remaining overlap.
- **Copy link** (and other actions) now give visible feedback: the button changes to *Copied ✓* and a message appears at the bottom of the screen, where it can be seen. Before, it appeared at the top of the page, out of sight.
- The progress bar on the study screen now animates smoothly.
- **Parent gate:** the hold progress is shown in a pill beside the gear, so a finger no longer hides it.
- **Touch targets in the parent view:** buttons, fields, selects, checkboxes and radios are at least 44 px, with pressed and disabled states. *Sync now* shows *Syncing…*.

## Build 24 - 2026-12-11

### Changed
- The connector is described as an AI assistant connector rather than Claude specifically: the parent view section is now *AI assistant access* with *Revoke all assistant access*, and the README and docs follow. Claude remains the worked example.
- The list and revoke endpoint is now `/api/assistant-access` (was `/api/claude-access`). A device still running the previous build shows an error in that section until it updates.

### Documentation
- Previews share one preview database and OAuth namespace. A long-lived `mcp-staging` branch gives a stable preview URL for testing the connector.

## Build 20 - 2026-12-11

### Added
- **AI assistant connector.** The Worker now serves a remote MCP server at `/mcp`, so an AI assistant (Claude, for example) can be added as a custom connector. The assistant can read per-fact and per-family progress (accuracy, answer times, FSRS stability, due dates), practice sessions, what is due, unlocks, settings and decks. With permission it can change new facts per day, session limits, deck order and per-deck settings, unlock and suspend families and facts, and add or update custom decks. Changes reach devices through the normal sync. Claude can never record answers or change practice history.
- Connecting uses OAuth 2.1 with PKCE (`@cloudflare/workers-oauth-provider`): metadata discovery, dynamic client registration, and a consent page that asks for the family code once, checks the family exists and shows what is granted. Only the code's hash is kept, in the grant.
- **Revoke all assistant access** in the parent view, under *Sync between devices*, with a list of current connections. *Delete server copy* also revokes them.

### Fixed
- The assistant sign-in page showed the "Add to Home Screen first" screen on devices that had opened the app before: the service worker answered `/oauth/*`, `/mcp` and `/.well-known/*` with the app. It now leaves those to the Worker.

### Deployment
- OAuth records are stored in two new Workers KV namespaces, `fast-fluency-trainer-oauth` (production) and `fast-fluency-trainer-oauth-preview` (previews), bound as `OAUTH_KV` in `wrangler.toml`. They are already created; there is no migration.
- `wrangler.toml`: the Worker now runs first for `/mcp`, `/oauth/*` and `/.well-known/oauth-*`, and sets the `global_fetch_strictly_public` compatibility flag.

## Build 15 - 2026-12-11

### Added
- **Dark mode** that follows the system setting (`prefers-color-scheme`), on the study screen, the hints and the parent view. The browser `theme-color` follows it too.
- **Laptop / desktop layout** for the parent view: a wider, two-column dashboard (progress on the left, settings, sync, backup and device info on the right). Phones are unchanged.

### Fixed
- The parent-gate gear icon was drawn with a malformed path (six uneven teeth, two missing), so it looked cropped. It is now a whole, symmetric gear.
- On iOS 26 (Liquid Glass) the sticky *Grown-ups* header and *Back to practice* button sat under the status-bar blur, with content showing through. The header now carries the top safe-area inset itself and is opaque out to the screen edges.

## Build 13 - 2026-12-11

### Changed
- The app identifies itself by build number instead of a semantic version. The parent view shows *App build*: the build number, commit, build date, and the branch for a preview.

## Build 11 - 2026-12-11 (was 1.1.1)

No change to how the app behaves. This release is about deployment.

### Added
- **Previews:** every pushed branch gets a preview deployment with its own URL. It uses a separate preview database (`number-facts-preview`, shared by all previews), so a change can be tried on a device before it reaches `main`.

### Fixed
- **Tests now run before every deploy.** Production and preview builds run `npm run build:ci`. Until now the production build ran `npm run build`, so the unit tests were skipped.

### Changed
- `docs/deployment.md` adds the live URL and the preview setup. It also covers troubleshooting for a deleted build token, stale per-branch preview settings, and the Workers Builds API token type.

## Build 5 - 2026-12-10 (was 1.1.0)

### Added
- **Sync between devices.** An optional Cloudflare Worker and D1 database keep a shared copy, so a child's devices and a parent's phone see the same progress. Devices keep working offline and send queued answers when they are back online.
  - A family joins with a secret link, QR code or code. There are no accounts.
  - Parent devices open straight on the progress view and can change settings for the child.
  - *Delete server copy* erases a family's data.
- Deployment from GitHub with Cloudflare Workers Builds.
- Documentation: `AGENTS.md`, `docs/architecture.md`, `docs/deployment.md`, this changelog.

### Changed
- When two devices answer the same card on the same day, only the earlier answer updates the schedule.
- The 14-day backup reminder is hidden while sync is working.
- `wrangler.toml` moved to the repository root. The Worker is named `fast-fluency-trainer`.

## Build 1 - 2026-12-10 (was 1.0.0)

### Added
- **Fact practice.**
  - Times tables 2–12, and addition and subtraction to 20, introduced family by family.
  - FSRS spaced repetition (`ts-fsrs`).
  - Typed answers on a large number pad, graded automatically by correctness and speed. Speed only counts after 3 correct answers in a row.
  - Missed facts return in the same session, with an optional picture hint.
  - Short sessions: 40 cards or 10 minutes.
- **Parent view** behind press-and-hold:
  - progress grids, counts and settings
  - suspend and unlock controls
  - deck import, JSON backup and restore
- **Offline-first iOS PWA:** service worker, home-screen install hint, persistent-storage request, visible version and update prompt.
