// Browser test: mobile viewport, full session on the number pad, offline
// start after the service worker installs, state survives reload, parent
// gate, backup export, PWA install requirements.
//
// Run after `npm run build`:  npm run e2e
// Set SHOTS=dir to save screenshots.
import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { chromium, devices } from 'playwright';

const PORT = 4173;
const URL = `http://localhost:${PORT}/`;
const SHOTS = process.env.SHOTS;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

// The local stand-in for the Cloudflare Worker: dist/ + the sync API over SQLite.
const WINDOWS = process.platform === 'win32';
const server = spawn(process.execPath, ['node_modules/tsx/dist/cli.mjs', '--import', './worker/dev/cf-loader.mjs', 'worker/dev/server.ts'], {
  stdio: 'pipe',
  detached: !WINDOWS, // own process group (POSIX), so the whole tree can be stopped
  windowsHide: true,
  env: { ...process.env, PORT: String(PORT), NODE_NO_WARNINGS: '1' },
});
// tsx runs the server in a child process, so stop the whole tree. Windows has
// no process groups (process.kill(-pid) throws there); taskkill /T walks the tree.
const stopServer = () => {
  try {
    if (WINDOWS) execFileSync('taskkill', ['/pid', String(server.pid), '/T', '/F'], { stdio: 'ignore' });
    else process.kill(-server.pid, 'SIGTERM');
  } catch {
    /* already gone */
  }
};
let serverErr = '';
server.stderr.on('data', (d) => (serverErr += d));
await new Promise((resolve, reject) => {
  const timer = setTimeout(() => {
    stopServer();
    reject(new Error('preview did not start'));
  }, 20000);
  server.stdout.on('data', (d) => {
    if (String(d).includes('serving')) {
      clearTimeout(timer);
      resolve();
    }
  });
  server.on('exit', (code) => {
    clearTimeout(timer);
    reject(new Error(`preview exited ${code} (is port ${PORT} already in use?)\n${serverErr.trim()}`));
  });
});

const browser = await chromium.launch();
let failed = false;
const step = async (name, fn) => {
  try {
    await fn();
    console.log(`  ✓ ${name}`);
  } catch (e) {
    failed = true;
    console.log(`  ✗ ${name}\n    ${e.message.split('\n').join('\n    ')}`);
    throw e;
  }
};

const solve = (prompt) => {
  const m = /^(\d+) ([×+−]) (\d+)$/.exec(prompt.trim());
  const [a, b] = [Number(m[1]), Number(m[3])];
  return m[2] === '×' ? a * b : m[2] === '+' ? a + b : a - b;
};

async function hold(page) {
  const box = await page.getByTestId('parent-gate').boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(2300);
  await page.mouse.up();
  await page.getByTestId('parent').waitFor();
}

/** Opens a tab of the Grown-ups view. */
const tab = (page, id) => page.getByTestId(`tab-${id}`).tap();

/** Opens a tab and its Advanced fold. */
async function advanced(page, id) {
  await tab(page, id);
  const d = page.getByTestId(`advanced-${id}`);
  if (!(await d.evaluate((el) => el.open))) await d.locator('summary').tap();
}

async function answerAll(page, wrongFirst = false) {
  await page.getByTestId('start').tap();
  let n = 0;
  for (let i = 0; i < 20; i++) {
    const done = page.getByTestId('done');
    const prompt = page.getByTestId('prompt');
    await Promise.race([done.waitFor(), prompt.waitFor()]);
    if (await done.isVisible()) break;
    await page.waitForFunction(() => document.querySelector('[data-testid="answer"]')?.textContent === '');
    const ans = solve(await prompt.innerText());
    await type(page, wrongFirst && n === 0 ? ans + 1 : ans);
    n++;
    await page.waitForTimeout(800);
  }
  await page.getByTestId('done').waitFor();
  await page.getByRole('button', { name: 'Back to my sky' }).tap();
  return n;
}

/** The first graded rating of each card the page has seen (4 = Easy). */
const firstRatings = (page) =>
  page.evaluate(() => {
    const first = new Map();
    for (const e of window.__app.events) if (e.kind === 'review' && e.graded && !first.has(e.cardId)) first.set(e.cardId, e.rating);
    return [...first.values()];
  });

/**
 * After a day's practice is all done, the new-card budget is used up: Easy first
 * answers are free, up to 4 × newPerDay new facts. Which answers come out Easy
 * depends on how fast the browser types, so the check is the rule, not a count.
 */
function assertNewBudget(ratings, newPerDay) {
  const paid = ratings.filter((r) => r !== 4).length;
  const msg = `${ratings.length} new facts, ${paid} not Easy, newPerDay ${newPerDay}`;
  assert.ok(ratings.length <= 4 * newPerDay && paid <= newPerDay, msg);
  assert.ok(ratings.length === 4 * newPerDay || paid === newPerDay, msg);
}

const LEARNED_CELLS = '[data-testid^="grid-"] td.s-learning, [data-testid^="grid-"] td.s-learned, [data-testid^="grid-"] td.s-mastered';

async function type(page, n) {
  for (const d of String(n)) await page.locator(`.key[data-key="${d}"]`).tap();
  await page.locator('.key[data-key="enter"]').tap();
}

try {
  // ---- iPhone in Safari: the install hint ---------------------------
  console.log('iPhone Safari tab');
  {
    const ctx = await browser.newContext({ ...devices['iPhone 13'], deviceScaleFactor: 1 });
    const page = await ctx.newPage();
    await page.goto(URL);
    await step('shows the Add to Home Screen hint in a Safari tab', async () => {
      await page.getByTestId('install-hint').waitFor();
      assert.match(await page.getByTestId('install-hint').innerText(), /Add to Home Screen/);
    });
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/install-hint.png` });
    await ctx.close();
  }

  // ---- Main flow (mobile viewport, standalone-like) -------------------
  console.log('Mobile session flow');
  const ctx = await browser.newContext({
    ...devices['Pixel 7'],
    deviceScaleFactor: 1,
    acceptDownloads: true,
  });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await page.goto(URL);

  await step('manifest and iOS tags are present', async () => {
    const href = await page.locator('link[rel="manifest"]').getAttribute('href');
    const man = await (await page.request.get(new globalThis.URL(href, URL).href)).json();
    assert.equal(man.display, 'standalone');
    assert.ok(man.icons.some((i) => i.sizes === '192x192'));
    assert.ok(man.icons.some((i) => i.sizes === '512x512'));
    assert.ok(man.icons.some((i) => i.purpose === 'maskable'));
    assert.equal(await page.locator('link[rel="apple-touch-icon"]').getAttribute('sizes'), '180x180');
    const r = await page.request.get(`${URL}apple-touch-icon.png`);
    assert.equal(r.status(), 200);
    assert.equal(await page.locator('meta[name="apple-mobile-web-app-capable"]').getAttribute('content'), 'yes');
  });

  await step('service worker installs and controls the page', async () => {
    await page.evaluate(() => navigator.serviceWorker.ready);
    await page.reload();
    await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  });

  await step('home shows today’s cards', async () => {
    await page.getByTestId('home').waitFor();
    assert.match(await page.getByTestId('home').innerText(), /Light 3 stars/);
  });
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/home.png` });

  const seen = [];
  let sessionCards = 0;
  await step('completes a full session on the number pad (one miss, re-queued)', async () => {
    await page.getByTestId('start').tap();
    let missed = false;
    for (let i = 0; i < 20; i++) {
      const done = page.getByTestId('done');
      const prompt = page.getByTestId('prompt');
      await Promise.race([done.waitFor(), prompt.waitFor()]);
      if (await done.isVisible()) break;
      // Wait for the input to be clear (new card).
      await page.waitForFunction(() => document.querySelector('[data-testid="answer"]')?.textContent === '');
      const p = await prompt.innerText();
      seen.push(p);
      const ans = solve(p);
      if (!missed) {
        missed = true;
        if (SHOTS) {
          await page.locator('.key[data-key="1"]').tap();
          await page.screenshot({ path: `${SHOTS}/study.png` });
          await page.locator('.key[data-key="back"]').tap();
        }
        await type(page, ans + 1);
        await page.getByTestId('miss').waitFor();
        assert.match(await page.getByTestId('miss').innerText(), new RegExp(`= ${ans}`));
        await page.getByRole('button', { name: 'Show me' }).tap();
        await page.locator('.hint svg').waitFor();
        if (SHOTS) await page.screenshot({ path: `${SHOTS}/hint.png` });
        await page.getByRole('button', { name: 'OK' }).tap();
      } else {
        await type(page, ans);
        await page.waitForTimeout(800);
      }
    }
    await page.getByTestId('done').waitFor();
    assert.ok(seen.slice(1).includes(seen[0]), 'the missed card comes back');
    const ratings = await firstRatings(page);
    assertNewBudget(ratings, 3);
    assert.ok(ratings.length >= 3, `at least the 3 planned new facts: ${seen.join(', ')}`);
    // One answer per card shown: the first try of each new fact, the re-try after the miss, and any slow-answer re-tries.
    assert.equal(await page.evaluate(() => window.__app.events.length), seen.length, seen.join(', '));
    sessionCards = seen.length;
  });
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/done.png` });

  await step('progress is stored in IndexedDB', async () => {
    const n = await page.evaluate(() => window.__app.events.length);
    assert.equal(n, sessionCards);
  });

  await step('finish → home says all done', async () => {
    await page.getByRole('button', { name: 'Back to my sky' }).tap();
    assert.match(await page.getByTestId('home').innerText(), /All done for today/);
  });

  await step('the star map fills the screen and can be panned and zoomed', async () => {
    const map = page.getByTestId('sky-map');
    const box = await map.boundingBox();
    const vp = page.viewportSize();
    assert.ok(box.width >= vp.width - 1 && box.height >= vp.height - 1, 'the sky covers the whole screen');
    const cam = () => map.evaluate((el) => ({ ...el.__cam }));
    const before = await cam();
    await page.mouse.move(box.x + 100, box.y + 200);
    await page.mouse.down();
    await page.mouse.move(box.x + 180, box.y + 260, { steps: 5 });
    await page.mouse.up();
    const panned = await cam();
    assert.ok(panned.x < before.x && panned.y < before.y, 'dragging moves the sky');
    await page.getByTestId('zoom-in').tap();
    await page.waitForTimeout(600);
    assert.ok((await cam()).z > panned.z, 'zoom in');
    await page.getByTestId('zoom-home').tap();
    await page.waitForTimeout(1100);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/sky-map.png` });
  });

  await step('works offline and survives a reload', async () => {
    await ctx.setOffline(true);
    await page.reload();
    await page.getByTestId('home').waitFor();
    assert.match(await page.getByTestId('home').innerText(), /All done for today/);
    assert.equal(await page.evaluate(() => window.__app.events.length), sessionCards);
  });

  await step('opens offline in a brand-new tab (cold start from the SW cache)', async () => {
    const p2 = await ctx.newPage();
    await p2.goto(URL);
    await p2.getByTestId('home').waitFor();
    await p2.close();
  });

  await step('a tap on the gear does not open the parent view; press-and-hold does', async () => {
    const gear = page.getByTestId('parent-gate');
    await gear.tap();
    await page.waitForTimeout(300);
    assert.equal(await page.getByTestId('parent').count(), 0);
    const box = await gear.boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.waitForTimeout(2300);
    await page.mouse.up();
    await page.getByTestId('parent').waitFor();
  });

  await step('parent view shows grids, counts, version and storage status', async () => {
    const t = await page.getByTestId('parent').innerText();
    assert.match(t, /answers today/);
    await page.getByTestId('constellations-mul').waitFor();
    await tab(page, 'facts');
    await page.getByTestId('grid-mul').waitFor();
    await page.getByTestId('grid-add').waitFor();
    await advanced(page, 'devices');
    const build = execFileSync('git', ['rev-list', '--count', 'HEAD']).toString().trim();
    const commit = execFileSync('git', ['rev-parse', '--short=7', 'HEAD']).toString().trim();
    const shown = await page.getByTestId('version').innerText();
    assert.match(shown, new RegExp(`^Build ${build}\\+? \\(${commit},`), shown);
    assert.notEqual(await page.getByTestId('persist').innerText(), '…');
    assert.equal(await page.getByTestId('last-backup').innerText(), 'never');
  });

  await step('parent view shows recently completed cards as deduplicated chips in newest-first order', async () => {
    await tab(page, 'going');
    await page.getByTestId('recent-cards').waitFor();
    const chipTexts = await page.getByTestId('recent-chip').allInnerTexts();
    const expectedCount = Math.min((await firstRatings(page)).length, 12);
    assert.equal(chipTexts.length, expectedCount);
    assert.ok(chipTexts[0].startsWith(`${seen[seen.length - 1]} =`), chipTexts[0]);
    const missedChips = chipTexts.filter((x) => x.startsWith(`${seen[0]} =`));
    assert.equal(missedChips.length, 1, JSON.stringify(missedChips));
    assert.match(missedChips[0], /Missed/);
    assert.match(missedChips[0], /[2-9]\d* tries/);
    for (const chip of chipTexts) assert.match(chip, /\d+\.\d s/);
    const overflow = await page.evaluate(() => {
      const b = document.querySelector('[data-testid="parent-body"]');
      return b.scrollWidth > b.clientWidth;
    });
    assert.equal(overflow, false);
  });
  if (SHOTS) {
    await page.screenshot({ path: `${SHOTS}/parent.png`, fullPage: true });
  }

  await step('tapping a grid cell opens card details directly beneath that grid', async () => {
    await tab(page, 'facts');
    await page.locator('[data-testid="grid-add"] td.cell').first().tap();
    const detailLoc = page.getByTestId('card-detail');
    await detailLoc.waitFor();
    const addGrid = await page.getByTestId('grid-add').boundingBox();
    const detail = await detailLoc.boundingBox();
    const subGrid = await page.getByTestId('grid-sub').boundingBox();
    assert.ok(addGrid && detail && subGrid);
    assert.ok(
      detail.y >= addGrid.y + addGrid.height - 1 && detail.y + detail.height <= subGrid.y + 1,
      JSON.stringify({ addGrid, detail, subGrid }),
    );
    await detailLoc.locator('button[aria-label="Close card details"]').tap();
    assert.equal(await detailLoc.count(), 0);
  });

  await step('backup export downloads a valid file and records the date', async () => {
    await tab(page, 'devices');
    const [dl] = await Promise.all([page.waitForEvent('download'), page.getByTestId('export').tap()]);
    const json = JSON.parse(readFileSync(await dl.path(), 'utf8'));
    assert.equal(json.app, 'fast-fluency-trainer');
    assert.equal(json.events.length, sessionCards);
    assert.equal(json.decks.length, 2);
    await page.waitForFunction(() => document.querySelector('[data-testid="last-backup"]')?.textContent !== 'never');
  });

  await step('speed settings: refused out of order, marked when changed, one tap back to recommended', async () => {
    const commit = (loc, v) => loc.fill(v).then(() => loc.evaluate((el) => el.blur()));
    await advanced(page, 'plan');
    assert.equal(await page.getByTestId('rec-legend').count(), 0, 'a new install starts on the recommended values');
    const slow = page.locator('[data-testid="mul-slow"] input');
    await commit(slow, '5'); // above "Hard" (4 s)
    await page.getByTestId('toast').waitFor();
    assert.match(await page.getByTestId('toast').innerText(), /Steady.*faster than.*Slow/);
    assert.equal(await slow.inputValue(), '2.5', 'the refused value is put back');
    const fast = page.locator('[data-testid="mul-fast"] input');
    await commit(fast, '1.5');
    await page.getByTestId('mul-fast-rec').waitFor();
    assert.match(await page.getByTestId('mul-fast-rec').innerText(), /Recommended: 1\.75 s/);
    await page.getByTestId('rec-legend').waitFor();
    await page.getByTestId('mul-use-recommended').tap();
    await page.getByTestId('mul-fast-rec').waitFor({ state: 'detached' });
    assert.equal(await page.getByTestId('rec-legend').count(), 0);
    assert.equal(await fast.inputValue(), '1.75');
  });

  await step('number pad practice & calibration: 18 prompts, calm finish, parent applies & restores', async () => {
    const beforeEvents = await page.evaluate(() => window.__app.events.length);
    await page.setViewportSize({ width: 375, height: 667 });
    await page.getByTestId('pad-panel').waitFor();
    await page.getByTestId('start-pad-practice').tap();
    await page.getByTestId('prompt').waitFor();

    const layout = await page.evaluate(() => ({
      sw: document.documentElement.scrollWidth,
      sh: document.documentElement.scrollHeight,
      w: innerWidth,
      h: innerHeight,
      key: document.querySelector('.key').getBoundingClientRect().height,
    }));
    assert.ok(layout.sw <= layout.w && layout.sh <= layout.h, JSON.stringify(layout));
    assert.ok(layout.key >= 56, `key height ${layout.key}`);

    // Wrong entry shows calm retry without advancing to the next number.
    const firstPrompt = (await page.getByTestId('prompt').innerText()).trim();
    await type(page, firstPrompt === '0' ? '1' : '0');
    await page.waitForFunction(() => document.querySelector('[data-testid="pad-cue"]')?.textContent === 'Try again');
    assert.equal((await page.getByTestId('prompt').innerText()).trim(), firstPrompt);
    await page.waitForFunction(() => document.querySelector('[data-testid="answer"]')?.textContent === '');

    for (let i = 0; i < 18; i++) {
      const promptLoc = page.getByTestId('prompt');
      await promptLoc.waitFor();
      await page.waitForFunction(() => document.querySelector('[data-testid="answer"]')?.textContent === '');
      const target = (await promptLoc.innerText()).trim();
      for (let k = 0; k < target.length; k++) {
        if (k > 0) await page.waitForTimeout(60);
        await page.locator(`.key[data-key="${target[k]}"]`).tap();
      }
      await page.locator('.key[data-key="enter"]').tap();
      await page.waitForTimeout(700);
    }

    await page.getByTestId('pad-done').waitFor();
    const doneText = await page.getByTestId('pad-done').innerText();
    assert.match(doneText, /Well done!/);
    assert.match(doneText, /18 numbers/);
    assert.doesNotMatch(doneText, /per extra digit|Measured|Apply/i);
    assert.equal(await page.evaluate(() => window.__app.events.length), beforeEvents);

    await hold(page);
    await advanced(page, 'plan');
    await page.getByTestId('pad-calibration').waitFor();
    const recMs = await page.evaluate(() => window.__app.padCalibration?.recommendedPerExtraDigitMs);
    assert.ok(typeof recMs === 'number' && recMs !== 500, `unexpected calibrated ms: ${recMs}`);
    await page.getByTestId('apply-calibration').tap();
    await page.getByTestId('calibration-applied').waitFor();
    await page.getByTestId('rec-legend').waitFor();
    const updated = await page.evaluate(() => ({
      mul: window.__app.settings.decks.mul.perExtraDigitMs,
      addsub: window.__app.settings.decks.addsub.perExtraDigitMs,
    }));
    assert.equal(updated.mul, recMs);
    assert.equal(updated.addsub, recMs);

    await page.locator('[data-testid="set-perExtraDigitMs-rec"] button').tap();
    await page.getByTestId('set-perExtraDigitMs-rec').waitFor({ state: 'detached' });
    assert.equal(await page.getByTestId('rec-legend').count(), 0);
    const restored = await page.evaluate(() => ({
      mul: window.__app.settings.decks.mul.perExtraDigitMs,
      addsub: window.__app.settings.decks.addsub.perExtraDigitMs,
    }));
    assert.equal(restored.mul, 500);
    assert.equal(restored.addsub, 500);
  });

  await step('no layout overflow on a small iPhone (375 × 667)', async () => {
    await page.setViewportSize({ width: 375, height: 667 });
    await page.getByTestId('close-parent').tap();
    const ok = await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth && document.documentElement.scrollHeight <= window.innerHeight,
    );
    assert.ok(ok);
  });

  await step('no console errors', async () => {
    const real = errors.filter((e) => !/net::ERR_INTERNET_DISCONNECTED|Failed to fetch|Failed to update/i.test(e));
    assert.deepEqual(real, []);
  });

  await ctx.close();

  // ---- Sync between a child's device and a parent's phone ------------
  console.log('Sync between devices');
  {
    const child = await browser.newContext({ ...devices['Pixel 7'], deviceScaleFactor: 1 });
    const parent = await browser.newContext({ ...devices['Pixel 7'], deviceScaleFactor: 1 });
    const cp = await child.newPage();
    const pp = await parent.newPage();
    const errs = [];
    for (const p of [cp, pp]) p.on('pageerror', (e) => errs.push(e.message));
    let code = '';
    let childEvents = 0;

    await step('child practises, then turns on sync', async () => {
      await cp.goto(URL);
      const n = await answerAll(cp);
      assertNewBudget(await firstRatings(cp), 3);
      assert.equal(await cp.evaluate(() => window.__app.events.length), n);
      await hold(cp);
      await tab(cp, 'devices');
      await cp.getByTestId('sync-enable').tap();
      await cp.getByTestId('family-code').waitFor();
      await cp.waitForFunction(() => /synced/.test(document.querySelector('[data-testid="sync-status"]')?.textContent ?? ''));
      code = await cp.getByTestId('family-code').innerText();
      // Tapping Copy link must visibly respond, in the button and in a toast that is on screen.
      await cp.getByTestId('copy-link').tap();
      await cp.getByTestId('copy-link').filter({ hasText: /Copied ✓|Copy failed/ }).waitFor();
      const toast = cp.getByTestId('toast');
      await toast.waitFor();
      const tb = await toast.boundingBox();
      assert.ok(tb && tb.y >= 0 && tb.y + tb.height <= cp.viewportSize().height, JSON.stringify(tb));
      assert.match(code, /^[a-z2-7]{4}(-[a-z2-7]{1,4}){6}$/);
    });
    if (SHOTS) await cp.getByTestId('sync-panel').screenshot({ path: `${SHOTS}/sync-panel.png` });

    await step('a parent’s phone joins with the code and opens on progress', async () => {
      await pp.goto(URL);
      await pp.getByTestId('home-join').tap();
      const layout = await pp.evaluate(() => {
        const head = document.querySelector('[data-testid="join-screen"] .head').getBoundingClientRect();
        const body = document.querySelector('[data-testid="join-screen"] .body');
        const bodyRect = body.getBoundingClientRect();
        const form = document.querySelector('[data-testid="join-form"]').getBoundingClientRect();
        return {
          headTop: head.top,
          headBottom: head.bottom,
          bodyTop: bodyRect.top,
          overflowY: getComputedStyle(body).overflowY,
          formLeft: form.left,
          formRightGap: innerWidth - form.right,
        };
      });
      assert.equal(layout.headTop, 0, JSON.stringify(layout));
      assert.ok(layout.bodyTop >= layout.headBottom - 0.5, JSON.stringify(layout));
      assert.equal(layout.overflowY, 'auto', JSON.stringify(layout));
      assert.ok(layout.formLeft >= 16 && layout.formRightGap >= 16, JSON.stringify(layout));
      await pp.getByTestId('join-code').fill(code);
      await pp.getByTestId('role-parent').check();
      await pp.getByTestId('join-submit').tap();
      await pp.getByTestId('parent').waitFor();
      await tab(pp, 'facts');
      assert.equal(await pp.locator(LEARNED_CELLS).count(), (await firstRatings(cp)).length);
      await pp.reload();
      await pp.getByTestId('parent').waitFor(); // remembered as a parent device
    });

    await step('a setting changed on the parent’s phone reaches the child', async () => {
      await tab(pp, 'plan');
      const input = pp.getByLabel('New facts per day');
      await input.fill('4');
      await input.press('Enter');
      await input.blur();
      await pp.waitForFunction(() => window.__app.settings.newPerDay === 4);
      await tab(pp, 'devices');
      await pp.getByTestId('sync-now').tap();
      await pp.waitForFunction(() => window.__sync.status.pending === 0 && !window.__sync.status.syncing);
      await cp.getByTestId('sync-now').tap();
      await cp.waitForFunction(() => window.__app.settings.newPerDay === 4);
    });

    await step('child practises offline; answers reach the parent once back online', async () => {
      await cp.getByTestId('close-parent').tap();
      await child.setOffline(true);
      // Raising newPerDay from 3 to 4 leaves room for at least one more new fact today.
      assert.ok((await answerAll(cp)) >= 1);
      assertNewBudget(await firstRatings(cp), 4);
      childEvents = await cp.evaluate(() => window.__app.events.length);
      await cp.evaluate(() => window.__sync.syncNow());
      assert.ok((await cp.evaluate(() => window.__sync.status.pending)) > 0);
      await child.setOffline(false);
      await cp.evaluate(() => window.__sync.syncNow());
      await cp.waitForFunction(() => window.__sync.status.pending === 0);
      await pp.getByTestId('sync-now').tap();
      await pp.waitForFunction((n) => window.__app.events.length === n, childEvents);
      await tab(pp, 'facts');
      assert.equal(await pp.locator(LEARNED_CELLS).count(), (await firstRatings(cp)).length);
    });
    if (SHOTS) await pp.screenshot({ path: `${SHOTS}/parent-device.png` });

    await step('assistant connector: consent with the family code, read progress, then Revoke all in the parent view', async () => {
      const base = new globalThis.URL(URL).origin;
      // A loopback callback nobody listens on: the redirect never leaves this machine.
      const CB = 'http://127.0.0.1:9/callback';
      const reg = await (await fetch(`${base}/oauth/register`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ client_name: 'Claude', redirect_uris: [CB], token_endpoint_auth_method: 'none' }),
      })).json();
      const verifier = 'v'.repeat(50);
      const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
      const challenge = Buffer.from(digest).toString('base64url');
      const ctx = await browser.newContext();
      const page = await ctx.newPage();
      const q = new URLSearchParams({ response_type: 'code', client_id: reg.client_id, redirect_uri: CB, code_challenge: challenge, code_challenge_method: 'S256', state: 'e2e', scope: 'progress:read' });
      await page.goto(`${base}/oauth/authorize?${q}`);
      await page.getByLabel('Family link or code').fill('aaaa-bbbb-cccc-dddd-eeee-ffff-gg');
      await page.getByRole('button', { name: 'Allow' }).click();
      await page.getByText('wasn’t recognised').waitFor();
      await page.getByText('an app on your computer').waitFor(); // loopback warning
      await page.getByLabel('Family link or code').fill(code);
      const [cbReq] = await Promise.all([
        page.waitForRequest((r) => r.url().startsWith(CB)),
        page.getByRole('button', { name: 'Allow' }).click(),
      ]);
      const cb = new globalThis.URL(cbReq.url());
      assert.equal(cb.searchParams.get('state'), 'e2e');
      const tok = await (await fetch(`${base}/oauth/token`, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ grant_type: 'authorization_code', code: cb.searchParams.get('code'), redirect_uri: CB, client_id: reg.client_id, code_verifier: verifier }),
      })).json();
      assert.equal(tok.scope, 'progress:read progress:write');
      const mcp = (t) => fetch(`${base}/mcp`, { method: 'POST', headers: { authorization: `Bearer ${t}`, 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'get_overview', arguments: {} } }) });
      const ov = await (await mcp(tok.access_token)).json();
      assert.equal(ov.result.structuredContent.reviewsLast7Days, childEvents); // same as the parent's phone shows
      await ctx.close();

      await pp.reload();
      await pp.getByTestId('parent').waitFor();
      await tab(pp, 'devices');
      await pp.getByText(/1 connection: Claude \(read and change/).waitFor();
      pp.once('dialog', (d) => d.accept());
      await pp.getByTestId('assistant-revoke').tap();
      await pp.getByText('No assistant connections.').waitFor();
      assert.equal((await mcp(tok.access_token)).status, 401);
    });

    await step('a mistyped code is refused clearly', async () => {
      const other = await browser.newContext({ ...devices['Pixel 7'] });
      const op = await other.newPage();
      await op.goto(URL);
      await op.getByTestId('home-join').tap();
      await op.getByTestId('join-code').fill('aaaa-bbbb-cccc-dddd-eeee-ffff-gg');
      await op.getByTestId('join-submit').tap();
      await op.getByText(/No family with that code/).waitFor();
      await other.close();
    });

    await step('the join link opened in a Safari tab shows the code and install steps', async () => {
      const ios = await browser.newContext({ ...devices['iPhone 13'], deviceScaleFactor: 1 });
      const ip = await ios.newPage();
      await ip.goto(`${URL}#join=${code.replace(/-/g, '')}`);
      assert.equal(await ip.getByTestId('install-code').innerText(), code);
      if (SHOTS) await ip.screenshot({ path: `${SHOTS}/join-safari.png` });
      await ios.close();
    });

    await step('no page errors on either device', async () => assert.deepEqual(errs, []));
    await child.close();
    await parent.close();
  }

  // ---- Dark mode, sticky header and desktop layout --------------------
  console.log('Dark mode, header and desktop layout');
  {
    const SKY = 'rgb(29, 33, 66)';
    const bgOf = (pg) => pg.evaluate(() => getComputedStyle(document.body).backgroundColor);
    const openParent = async (pg) => {
      await pg.goto(URL);
      await pg.getByTestId('parent-gate').waitFor();
      await hold(pg);
      await pg.getByTestId('parent').waitFor();
    };

    const dctx = await browser.newContext({ ...devices['Pixel 7'], deviceScaleFactor: 1, colorScheme: 'dark' });
    const dp = await dctx.newPage();
    await dp.goto(URL);
    await step('dark system setting: the night sky for the child, a dark parent view', async () => {
      await dp.getByTestId('home').waitFor();
      assert.equal(await bgOf(dp), SKY);
      if (SHOTS) await dp.screenshot({ path: `${SHOTS}/dark-home.png` });
      await dp.getByTestId('start').tap();
      await dp.getByTestId('prompt').waitFor();
      if (SHOTS) await dp.screenshot({ path: `${SHOTS}/dark-study.png` });
      await openParent(dp);
      assert.equal(await bgOf(dp), 'rgb(21, 20, 26)');
      assert.equal(await dp.evaluate(() => getComputedStyle(document.querySelector('.panel')).backgroundColor), 'rgb(33, 31, 40)');
      assert.match(await dp.getByTestId('recent-cards').innerText(), /No cards completed yet\./);
      if (SHOTS) await dp.screenshot({ path: `${SHOTS}/dark-parent.png`, fullPage: true });
    });
    await dctx.close();

    const lctx = await browser.newContext({ ...devices['Pixel 7'], deviceScaleFactor: 1, colorScheme: 'light' });
    const lp = await lctx.newPage();
    await step('light system setting: the night sky for the child, paper for grown-ups', async () => {
      await lp.goto(URL);
      await lp.getByTestId('home').waitFor();
      assert.equal(await bgOf(lp), SKY);
      await openParent(lp);
      assert.equal(await bgOf(lp), 'rgb(247, 245, 239)');
      await lp.getByTestId('close-parent').tap();
      await lp.getByTestId('home').waitFor();
      assert.equal(await bgOf(lp), SKY);
    });

    await step('the gear icon is a whole, symmetric shape inside its box', async () => {
      const r = await lp.evaluate(() => {
        const b = document.querySelector('[data-testid="parent-gate"] svg:not(.ring) path').getBBox();
        return { x: b.x, y: b.y, w: b.width, h: b.height };
      });
      assert.ok(r.x >= 0 && r.y >= 0 && r.x + r.w <= 24 && r.y + r.h <= 24, JSON.stringify(r));
      assert.ok(Math.abs(r.x + r.w / 2 - 12) < 0.1 && Math.abs(r.y + r.h / 2 - 12) < 0.1, `off-centre ${JSON.stringify(r)}`);
      assert.ok(Math.abs(r.w - r.h) < 0.1, `not square ${JSON.stringify(r)}`);
    });

    await step('parent header is a fixed bar; only the body scrolls, so nothing passes under the status bar', async () => {
      await openParent(lp);
      await tab(lp, 'facts'); // the long tab
      const r = await lp.evaluate(async () => {
        const body = document.querySelector('[data-testid="parent-body"]');
        body.scrollTop = 400;
        await new Promise((res) => requestAnimationFrame(res));
        const head = document.querySelector('.parent .head').getBoundingClientRect();
        const hs = getComputedStyle(document.querySelector('.parent .head'));
        const b = body.getBoundingClientRect();
        return { top: head.top, left: head.left, right: innerWidth - head.right, bg: hs.backgroundColor, scrolled: body.scrollTop, bodyTop: b.top, headBottom: head.bottom, docScroll: document.scrollingElement.scrollTop };
      });
      assert.equal(r.top, 0, JSON.stringify(r));
      assert.ok(r.scrolled > 0 && r.docScroll === 0, JSON.stringify(r));
      assert.ok(r.bodyTop >= r.headBottom - 0.5, `body overlaps header ${JSON.stringify(r)}`);
      assert.ok(r.left <= 0 && r.right <= 0, `header not full-bleed ${JSON.stringify(r)}`);
      assert.notEqual(r.bg, 'rgba(0, 0, 0, 0)');
    });

    await step('an opaque full-width fixed strip sits at the top edge (stops the iOS 26 blur)', async () => {
      const r = await lp.evaluate(() => {
        const el = document.getElementById('top-fill');
        const cs = getComputedStyle(el);
        const b = el.getBoundingClientRect();
        return { pos: cs.position, bg: cs.backgroundColor, bf: cs.backdropFilter, w: b.width, h: b.height, vw: innerWidth, top: b.top };
      });
      assert.equal(r.pos, 'fixed');
      assert.notEqual(r.bg, 'rgba(0, 0, 0, 0)');
      assert.ok(r.bf === 'none' || r.bf === '' , JSON.stringify(r));
      assert.ok(r.w >= 0.9 * (r.vw - 8) && r.h >= 10 && r.top === 0, JSON.stringify(r));
    });

    await step('progress bar animates with transform, not width', async () => {
      await lp.getByTestId('close-parent').tap();
      await lp.getByTestId('start').tap();
      const t = await lp.evaluate(() => getComputedStyle(document.querySelector('.progress > div')).transitionProperty);
      assert.equal(t, 'transform');
    });

    await step('the hold indicator sits beside the gear, not over it', async () => {
      const gear = lp.getByTestId('parent-gate');
      const box = await gear.boundingBox();
      await lp.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await lp.mouse.down();
      await lp.waitForTimeout(500);
      const h = await lp.evaluate(() => {
        const g = document.querySelector('.gear').getBoundingClientRect();
        const hint = document.querySelector('.hold-hint')?.getBoundingClientRect();
        return hint && { hintRight: hint.right, gearLeft: g.left, hintLeft: hint.left };
      });
      await lp.mouse.up();
      assert.ok(h && h.hintRight <= h.gearLeft && h.hintLeft >= 0, JSON.stringify(h));
    });
    await lctx.close();

    await step('narrow screens keep one column', async () => {
      const n = await browser.newContext({ viewport: { width: 390, height: 800 }, deviceScaleFactor: 1 });
      const np = await n.newPage();
      await openParent(np);
      const cols = await np.evaluate(() => getComputedStyle(document.querySelector('.parent .dash')).display);
      assert.equal(cols, 'block');
      await n.close();
    });

    await step('a laptop window gets a wide two-column dashboard', async () => {
      const dk = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
      const kp = await dk.newPage();
      await openParent(kp);
      const r = await kp.evaluate(() => {
        const cols = [...document.querySelectorAll('.parent .col')].map((c) => c.getBoundingClientRect());
        return {
          cols: cols.length,
          sameTop: Math.abs(cols[0].top - cols[1].top) < 2,
          sideBySide: cols[1].left >= cols[0].right,
          width: document.querySelector('.parent').getBoundingClientRect().width,
          overflow: document.documentElement.scrollWidth > innerWidth,
        };
      });
      assert.equal(r.cols, 2);
      assert.ok(r.sameTop && r.sideBySide, JSON.stringify(r));
      assert.ok(r.width > 1000 && !r.overflow, JSON.stringify(r));
      if (SHOTS) await kp.screenshot({ path: `${SHOTS}/desktop-parent.png` });
      await dk.close();
    });
  }

  // ---- Small-phone study layout ---------------------------------------
  console.log('Small phone study layout');
  {
    const c2 = await browser.newContext({ ...devices['Pixel 7'], viewport: { width: 375, height: 667 }, deviceScaleFactor: 1 });
    const p = await c2.newPage();
    await p.goto(URL);
    await p.getByTestId('start').tap();
    await step('study screen fits without scrolling; keys are at least 56 px', async () => {
      await p.getByTestId('prompt').waitFor();
      const r = await p.evaluate(() => ({
        sw: document.documentElement.scrollWidth,
        sh: document.documentElement.scrollHeight,
        w: innerWidth,
        h: innerHeight,
        key: document.querySelector('.key').getBoundingClientRect().height,
      }));
      assert.ok(r.sw <= r.w && r.sh <= r.h, JSON.stringify(r));
      assert.ok(r.key >= 56, `key height ${r.key}`);
    });
    if (SHOTS) await p.screenshot({ path: `${SHOTS}/study-small.png` });
    await c2.close();
  }
} catch {
  failed = true;
} finally {
  await browser.close();
  stopServer();
  if (failed && serverErr.trim()) console.log(`\nLocal server stderr (last 4000 characters):\n${serverErr.slice(-4000)}`);
}
console.log(failed ? '\nE2E FAILED' : '\nE2E PASSED');
process.exit(failed ? 1 : 0);
