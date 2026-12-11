# Changelog

All notable changes to this project are documented here, in the [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) format.

Releases are identified by **build number**: the number of commits on `main` (`git rev-list --count <commit>`). The app shows it in the parent view under *This device → App build*. Builds 1–11 were released as versions 1.0.0–1.1.1, so those names are noted next to their entries.

## [Unreleased]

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
- **Previews:** every pushed branch gets a preview deployment with its own URL. It uses a separate database (`number-facts-preview`), so a change can be tried on a device before it reaches `main`.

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
