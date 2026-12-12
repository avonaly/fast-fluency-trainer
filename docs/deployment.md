# Deployment runbook

## Current setup

| Item | Value |
| --- | --- |
| Hosting | Cloudflare Workers, with static assets, the sync API and the MCP server (with its OAuth) in one Worker |
| Worker name | `fast-fluency-trainer` (must equal `name` in `wrangler.toml`) |
| URL | https://fast-fluency-trainer.avonaly.workers.dev (MCP: `/mcp`) |
| Database | D1 `number-facts`, binding `DB`, id in `wrangler.toml` |
| Preview database | D1 `number-facts-preview`, used by preview builds (`[[previews.d1_databases]]` in `wrangler.toml`) |
| OAuth storage | Workers KV `fast-fluency-trainer-oauth` (id `545c34850e3d41a193523a770d90d834`), binding `OAUTH_KV` |
| Preview OAuth storage | Workers KV `fast-fluency-trainer-oauth-preview` (id `4832a2d87b0e40cc8ae547bef57310a7`), used by preview builds (`[[previews.kv_namespaces]]`) |
| CI/CD | Cloudflare Workers Builds, connected to GitHub `avonaly/fast-fluency-trainer` |
| Production branch | `main` (also the GitHub default branch) |
| Build command | `npm run build:ci` (type-check and build; tests are run locally before committing) |
| Deploy command | `npx wrangler deploy` |
| Preview builds | On, for every branch except `main`: `npm run build:ci`, then `npx wrangler preview` |
| Root directory | repository root |
| Node in builds | 22, pinned by `.node-version` |

The Workers Builds settings live in the Cloudflare dashboard, under Workers & Pages → `fast-fluency-trainer` → Settings → Build, and are not stored in the repo. Keep this table in step with them.

## Releasing

1. Work on a feature branch and run `npm test`, `npm run build` and `npm run e2e` locally.
2. Update `CHANGELOG.md` under *Unreleased*. When releasing, retitle it `Build <n> - <date>`, where `<n>` is the build number the release commit will have on `main` (`git rev-list --count HEAD` once it is committed). The parent view shows each device's build, which makes a stale cache easy to spot.
3. Merge into `main` (pull request or fast-forward). Workers Builds then builds and deploys automatically. A failing unit test stops the deploy.
4. If the release adds a file in `worker/migrations/`, apply the migration **before** merging (see below).
5. Check:
   - `https://<app-url>/api/health` returns `{"ok":true}`.
   - `https://<app-url>/.well-known/oauth-protected-resource/mcp` names `https://<app-url>/mcp`, and an unauthenticated `POST /mcp` answers `401` with a `WWW-Authenticate` header.
   - In the app's parent view, *This device → App build* shows the new build number and commit after the app has been relaunched. Updates apply on the next launch, or with *Update now*. A preview build also names its branch there.
6. Optionally tag the release with its build number, e.g. `git tag build-12 && git push origin build-12`.

**Build numbers.** `scripts/build-info.mjs` computes them at build time as `git rev-list --count HEAD` on `main` (and locally), and every build log prints a `[build-info]` line. Non-production CI builds (previews) skip commit counting and use `Build preview`. If a `main` CI clone is shallow, the script fetches the full history first, and it shows `Build unknown` rather than a wrong number. This relies on `main` staying linear: fast-forward merges only, never force-push.

### Previews

Every push to a branch other than `main` builds a **preview**, with its own URL shown in the GitHub check and in the dashboard (Workers & Pages → `fast-fluency-trainer` → Deployments). A preview never replaces production.

All previews, of every branch, share **one** preview database (`number-facts-preview`) and **one** preview OAuth namespace (`fast-fluency-trainer-oauth-preview`). They are separate from production, so you can try a change end to end, including sync, without touching the family's real progress, but they are not separate from each other: two branches see the same test families and connections. Nothing is created or destroyed per branch, so deleting a branch does not delete test data. A preview's sync data is test data. Join it with a family code created on the preview, not the real one. To clear it, use *Delete server copy* in the parent view of each test family, or the D1 console.

To seed or reset a test family on a preview (or local `npm run serve`) without needing Wrangler:

```sh
npm run db:seed -- --preset steady
# Re-seed in place (uses PREVIEW_URL / PREVIEW_FAMILY_KEY from .env.preview, or pass --url / --key):
npm run db:seed -- --reset --preset struggling
```

- **Presets:** `fresh` (no reviews yet), `steady` (3 weeks of daily practice), `struggling` (higher miss rate on harder facts), and `due-backlog` (10-day break with a large due queue).
- **Config via `.env.preview` (gitignored):** set `PREVIEW_URL` (target origin) and `PREVIEW_FAMILY_KEY` (reused by default unless `--key` or `--new-key` is passed). Without `--url` or `PREVIEW_URL`, the script errors rather than guessing a target (except with `--sql`).
- **Other flags:** `--delete` (removes the family on the server), `--sql` (emits D1 SQL instead of calling `/api/sync`), `--dry-run` (prints summary only), `--now <ISO>` (anchors generated event timestamps).

**A stable preview URL.** A preview's URL is derived from its branch name (`https://<branch>-fast-fluency-trainer.<account>.workers.dev`), so it lasts as long as that branch is kept and the branch keeps its data. For an MCP client that must stay connected to a test server (the connector is registered per URL), use the long-lived branch `mcp-staging` (URL `https://mcp-staging-fast-fluency-trainer.avonaly.workers.dev`, once its first preview build has finished). To test a feature branch, reset `mcp-staging` to it (`git push --force-with-lease origin <feature-branch>:mcp-staging`) or merge it in, and use that URL. Test data persists in the shared preview database and namespace, so the same test family and connection keep working across pushes. Treat the branch as scratch: never merge it to `main` as it is, and merge only the feature branches.

## Database migrations

Workers Builds' auto-generated token has no D1 permission, so migrations are applied by hand, and only when `worker/migrations/` gains a file.

1. Write migrations to be **backwards compatible**, because the old Worker keeps running until the deploy finishes. Add tables or columns; don't rename or drop them in the same release.
2. Apply the migration to the **preview** database, then push the branch and test its preview:
   - `npx wrangler login` (or `CLOUDFLARE_API_TOKEN` with *Account → D1 → Edit* and *Account Settings → Read*)
   - `npm run db:migrate:preview`

   This uses `wrangler.preview-db.toml`, because `wrangler d1 migrations apply` doesn't read the `previews` block in `wrangler.toml`.
3. Apply it to **production** with `npm run db:migrate`. Alternatively, use the dashboard: Storage & databases → D1 → `number-facts` → Console. Paste the SQL, then record it with `INSERT INTO d1_migrations (name) VALUES ('<file>.sql');`.
4. Check: `npx wrangler d1 migrations list number-facts --remote` reports nothing to apply.
5. Merge the code that uses the new schema.

| Migration | Production | Preview |
| --- | --- | --- |
| `0001_init.sql` | 2026-12-10 | 2026-12-10 |

## MCP server and OAuth

The MCP endpoint and its OAuth flow run in the same Worker; nothing extra is deployed.

- `wrangler.toml` routes `/mcp`, `/oauth/*` and `/.well-known/oauth-*` to the Worker before static assets (`run_worker_first`), and sets the `global_fetch_strictly_public` compatibility flag, which the OAuth library needs to fetch Client ID Metadata Documents safely.
- OAuth records live in the Workers KV namespaces above (binding `OAUTH_KV`); previews use the preview namespace, so test connections never touch production. Records expire by themselves. If a namespace is deleted, create a new one (`npx wrangler kv namespace create <name>`), put its id in `wrangler.toml` and deploy. Existing Claude connections stop working and must be added again; family data is not affected.
- Each origin is its own OAuth issuer and resource. A connector added for a preview URL only works on that preview, with the preview's database.
- To try a preview in an MCP client such as Claude, add a custom connector with `https://<preview-url>/mcp` and a family code created on that preview.
- Expired OAuth records are deleted as new ones are written. No Cron Trigger is needed.
- `@cloudflare/workers-oauth-provider` imports `cloudflare:workers`, which only exists in the Workers runtime. Tests alias it to `worker/dev/cloudflare-workers.ts` (`vitest.config.ts`) and `npm run serve` loads `worker/dev/cf-loader.mjs`.

To try the real runtime locally:

```sh
npx wrangler d1 migrations apply number-facts --local
npm run build && npx wrangler dev
```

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
| A device shows an old build | The service worker applies updates on the next launch. Force-quit and reopen the app, or use parent view → *Update now*. |
| A build fails at the deploy step with "Authentication error [code: 10000]" and then "Invalid access token [code: 9109]" | The build token was deleted or revoked. Regenerate it under Settings → Build → API token. That fixes production, but **each branch with preview builds has its own hidden trigger, which keeps the settings from its first preview build** (token *and* build command). The dashboard doesn't show it, and turning previews off and on doesn't reset it. To fix it: take `trigger.trigger_uuid` from one of the branch's builds (`GET /accounts/<account>/builds/builds/<build uuid>`), then `PATCH /accounts/<account>/builds/triggers/<trigger uuid>` with the new `build_token_uuid` (and `build_command`). The same applies when you change the preview build command for branches that already exist. The build log's "Executing user build command" line shows the settings a build actually used. |
| A preview build fails with "Your Wrangler configuration is missing a `previews` block" | `wrangler preview` needs preview-safe bindings for every resource. Add or keep a `[[previews.<type>]]` entry in `wrangler.toml` for each binding (today D1 and KV), pointing at preview resources. |
| The Workers Builds API answers "Invalid token" (code 12006) | It only accepts **user** API tokens, not account-owned ones. Use a user token (My Profile → API Tokens) to read build logs from the API, or read them in the dashboard. |
| An assistant connects but every tool says the family has no settings | The family was created but no device has synced settings yet. Open the app on a synced device. |
| A joining device says "No family with that code" | Mistyped code, or the family was deleted. Copy the link again from a synced device (*Add a device…*). |

## Local runs

| Command | What it runs |
| --- | --- |
| `npm run serve` | `dist/`, the API and the MCP server on Node + SQLite, at http://localhost:8787 |
| `npx wrangler d1 migrations apply number-facts --local && npx wrangler dev` | The real Workers runtime with a local D1 |
| `npm run build && npm run db:migrate && npm run deploy` | A manual deploy, without GitHub |

## Without sync

The build is a static site (`npm run build` produces `dist/`), so any HTTPS static host works without the API. Examples:
- Cloudflare Pages: output directory `dist`.
- GitHub Pages: `BASE_PATH=/<repo>/ npm run build`.

*Turn on sync* then fails with a server error, and everything else works.
