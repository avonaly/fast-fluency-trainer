// Build identity, computed at build time and shown in the parent view.
//
// The build number is the number of commits in the built branch's history
// (`git rev-list --count HEAD`). `main` only moves forward, so production
// build numbers only go up. Any machine can recompute the number for a
// commit, which makes "which build is this device running?" easy to answer.
//
// The commit count needs the full history. If the build machine cloned only
// part of it (a shallow clone), we fetch the rest first. If that fails,
// the number is "unknown", never a wrong number.
import { execSync } from 'node:child_process';

/**
 * @param {{ cwd?: string, env?: Record<string, string | undefined> }} [opts]
 * @returns {{ number: string, commit: string, branch: string, dirty: boolean, time: string }}
 */
export function buildInfo({ cwd = process.cwd(), env = process.env } = {}) {
  const git = (args) => execSync(`git ${args}`, { cwd, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
  const info = {
    number: env.BUILD_NUMBER ?? '',
    commit: (env.WORKERS_CI_COMMIT_SHA ?? '').slice(0, 7),
    branch: env.WORKERS_CI_BRANCH ?? '',
    dirty: false,
    time: new Date().toISOString(),
  };
  const isNonProdCi = Boolean(env.WORKERS_CI && info.branch && info.branch !== 'main');
  if (isNonProdCi && !info.number) info.number = 'preview';
  if (!(isNonProdCi && info.commit && info.branch)) {
    try {
      if (!isNonProdCi && git('rev-parse --is-shallow-repository') === 'true') {
        try {
          git('fetch --unshallow --quiet');
        } catch {
          /* checked below */
        }
      }
      if (!info.number && !isNonProdCi) {
        const shallow = git('rev-parse --is-shallow-repository') === 'true';
        if (!shallow) info.number = git('rev-list --count HEAD');
      }
      if (!info.commit) info.commit = git('rev-parse --short=7 HEAD');
      if (!info.branch) info.branch = git('rev-parse --abbrev-ref HEAD');
      // Only for local builds: mark uncommitted changes.
      if (!env.WORKERS_CI) info.dirty = git('status --porcelain') !== '';
    } catch {
      /* not a git checkout */
    }
  }
  if (!info.number) info.number = 'unknown';
  if (!info.commit) info.commit = 'unknown';
  return info;
}

/** "Build 12", plus "+" for a local build with uncommitted changes. */
export function buildLabel(info) {
  return `Build ${info.number}${info.dirty ? '+' : ''}`;
}

// `node scripts/build-info.mjs` prints the info (handy in CI logs).
if (import.meta.url === `file://${process.argv[1]}`) console.log(JSON.stringify(buildInfo()));
