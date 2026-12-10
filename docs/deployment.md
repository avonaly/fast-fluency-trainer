# Deployment runbook

## Current setup

| Item | Value |
| --- | --- |
| Hosting | Cloudflare Workers, with static assets and the API in one Worker |
| Worker name | `fast-fluency-trainer` (must equal `name` in `wrangler.toml`) |
| URL | https://fast-fluency-trainer.avonaly.workers.dev |
| Database | D1 `number-facts`, binding `DB`, id in `wrangler.toml` |
| CI/CD | Cloudflare Workers Builds, connected to GitHub `avonaly/fast-fluency-trainer` |
| Production branch | `main` (also the GitHub default branch) |
| Build command | `npm run build:ci` (unit tests, then type-check and build) |
| Deploy command | `npx wrangler deploy` |
| Root directory | repository root |
| Node in builds | 22, pinned by `.node-version` |

The Workers Builds settings live in the Cloudflare dashboard, under Workers & Pages → `fast-fluency-trainer` → Settings → Build, and are not stored in the repo. Keep this table in step with them.

## Releasing

1. Work on a feature branch and run `npm test`, `npm run build` and `npm run e2e` locally.
2. Update `CHANGELOG.md` under *Unreleased*. When releasing, move those entries under a new version and bump `version` in `package.json`. The parent view shows this version, which makes a stale cache on a device easy to spot.
3. Merge into `main` (pull request or fast-forward). Workers Builds then builds and deploys automatically. A failing unit test stops the deploy.
4. If the release adds a file in `worker/migrations/`, apply the migration **before** merging (see below).
5. Check:
   - `https://<app-url>/api/health` returns `{"ok":true}`.
   - In the app's parent view, *This device → App version* shows the new version after the app has been relaunched. Updates apply on the next launch, or with *Update now*.
6. Optionally tag the release: `git tag v1.1.0 && git push origin v1.1.0`.

If preview builds for other branches are on, they upload preview versions that don't replace production.

## Database migrations

Workers Builds' auto-generated token has no D1 permission, so migrations are applied by hand, and only when `worker/migrations/` gains a file.

1. Write migrations to be **backwards compatible**, because the old Worker keeps running until the deploy finishes. Add tables or columns; don't rename or drop them in the same release.
2. Apply the migration, with either of these:
   - Wrangler: `npx wrangler login` (or `CLOUDFLARE_API_TOKEN` with *Account → D1 → Edit* and *Account Settings → Read*), then `npm run db:migrate`.
   - The dashboard: Storage & databases → D1 → `number-facts` → Console. Paste the SQL, then record it with `INSERT INTO d1_migrations (name) VALUES ('<file>.sql');`.
3. Check: `npx wrangler d1 migrations list number-facts --remote` reports nothing to apply.
4. Merge the code that uses the new schema.

| Migration | Applied |
| --- | --- |
| `0001_init.sql` | 2026-12-10 |

## Rollback

- **Code:** Workers & Pages → `fast-fluency-trainer` → Deployments → pick the previous version → *Rollback*. Then revert the commit on `main`, or the next push redeploys the bad code.
- **Data:** D1 Time Travel keeps 30 days of point-in-time history.
  1. `npx wrangler d1 time-travel info number-facts --timestamp=<ISO time>` gives a bookmark.
  2. `npx wrangler d1 time-travel restore number-facts --bookmark=<bookmark>` restores it.

  Devices keep their own copies and re-push any events the server lost at their next sync. A restore can therefore only roll back settings, never answers.
- **One family's data:** a parent can also restore a JSON backup from the app. With sync on, it is merged into the family's data.

## Monitoring and troubleshooting

- **Live logs:** `npx wrangler tail fast-fluency-trainer`, or the Worker's *Logs* tab.
- **Health:** `GET /api/health`.

| Symptom | Cause and fix |
| --- | --- |
| Build fails with "The name in your Wrangler configuration file … must match the name of your Worker" | `name` in `wrangler.toml` ≠ dashboard Worker name. Make them equal. |
| Cloudflare deploys the wrong branch | Settings → Build → Branch control → production branch = `main`. Workers Builds does not follow changes to GitHub's default branch. |
| Sync fails with "no such table" | The migration was not applied. See *Database migrations*. |
| Build fails at `npm ci` with "out of sync" | `package-lock.json` is stale. Run `npm install` locally and commit the lockfile. |
| A device shows an old version | The service worker applies updates on the next launch. Force-quit and reopen the app, or use parent view → *Update now*. |
| A push to a non-`main` branch shows a red ✗ "Workers Builds" check on GitHub, but the dashboard lists no failed build | Seen on pushes to the work branch: the production build of the same commit on `main` succeeds. This is harmless (non-production builds never replace the live site). To silence it, turn off builds for non-production branches under Settings → Build → Branch control. |
| The Workers Builds API answers "Invalid token" (code 12006) | It only accepts **user** API tokens, not account-owned ones. Use a user token (My Profile → API Tokens) to read build logs from the API, or read them in the dashboard. |
| A joining device says "No family with that code" | Mistyped code, or the family was deleted. Copy the link again from a synced device (*Add a device…*). |

## Local runs

| Command | What it runs |
| --- | --- |
| `npm run serve` | `dist/` and the API on Node + SQLite, at http://localhost:8787 |
| `npx wrangler d1 migrations apply number-facts --local && npx wrangler dev` | The real Workers runtime with a local D1 |
| `npm run build && npm run db:migrate && npm run deploy` | A manual deploy, without GitHub |

## Without sync

The build is a static site (`npm run build` produces `dist/`), so any HTTPS static host works without the API. Examples:
- Cloudflare Pages: output directory `dist`.
- GitHub Pages: `BASE_PATH=/<repo>/ npm run build`.

*Turn on sync* then fails with a server error, and everything else works.
