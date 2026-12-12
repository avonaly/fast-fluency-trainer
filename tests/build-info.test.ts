import { execSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain ESM helper without type declarations
import { buildInfo, buildLabel } from '../scripts/build-info.mjs';

const sh = (cmd: string, cwd: string) => execSync(cmd, { cwd, stdio: ['ignore', 'pipe', 'pipe'] }).toString().trim();
const ENV = { GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.invalid', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.invalid' };

/** A throwaway repo with `n` commits on `main`. */
function repo(n: number): string {
  const dir = mkdtempSync(join(tmpdir(), 'build-info-'));
  execSync('git init -q -b main', { cwd: dir });
  for (let i = 1; i <= n; i++) {
    writeFileSync(join(dir, 'f.txt'), String(i));
    execSync(`git add -A && git commit -q -m c${i}`, { cwd: dir, env: { ...process.env, ...ENV } });
  }
  return dir;
}

describe('build number', () => {
  it('is the number of commits, with the short commit and branch', () => {
    const dir = repo(3);
    const info = buildInfo({ cwd: dir, env: {} });
    expect(info).toMatchObject({ number: '3', commit: sh('git rev-parse --short=7 HEAD', dir), branch: 'main', dirty: false });
    expect(buildLabel(info)).toBe('Build 3');
  });

  it('marks local builds with uncommitted changes', () => {
    const dir = repo(2);
    writeFileSync(join(dir, 'f.txt'), 'changed');
    const info = buildInfo({ cwd: dir, env: {} });
    expect(buildLabel(info)).toBe('Build 2+');
  });

  it('fetches the full history first when the build machine made a shallow clone', () => {
    const origin = repo(4);
    const clone = mkdtempSync(join(tmpdir(), 'build-info-clone-'));
    execSync(`git clone -q --depth 1 file://${origin} ${clone}`);
    expect(sh('git rev-parse --is-shallow-repository', clone)).toBe('true');
    expect(buildInfo({ cwd: clone, env: {} }).number).toBe('4');
  });

  it('says "unknown" rather than a wrong number when the history cannot be fetched', () => {
    const origin = repo(4);
    const clone = mkdtempSync(join(tmpdir(), 'build-info-clone-'));
    execSync(`git clone -q --depth 1 file://${origin} ${clone}`);
    execSync('git remote remove origin', { cwd: clone });
    expect(buildInfo({ cwd: clone, env: {} }).number).toBe('unknown');
  });

  it('uses the CI commit and branch when Workers Builds provides them, skips commit count on non-prod branches, and never marks CI builds dirty', () => {
    const dir = repo(1);
    writeFileSync(join(dir, 'f.txt'), 'changed');
    const preview = buildInfo({ cwd: dir, env: { WORKERS_CI: '1', WORKERS_CI_COMMIT_SHA: 'abcdef0123456789', WORKERS_CI_BRANCH: 'feature-x' } });
    expect(preview).toMatchObject({ number: 'preview', commit: 'abcdef0', branch: 'feature-x', dirty: false });
    const prod = buildInfo({ cwd: dir, env: { WORKERS_CI: '1', WORKERS_CI_COMMIT_SHA: 'abcdef0123456789', WORKERS_CI_BRANCH: 'main' } });
    expect(prod).toMatchObject({ number: '1', commit: 'abcdef0', branch: 'main', dirty: false });
  });
});
