// Browser test: mobile viewport, full session on the number pad, offline
// start after the service worker installs, state survives reload, parent
// gate, backup export, PWA install requirements.
//
// Run after `npm run build`:  npm run e2e
// Set SHOTS=dir to save screenshots.
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { chromium, devices } from 'playwright';

const PORT = 4173;
const URL = `http://localhost:${PORT}/`;
const SHOTS = process.env.SHOTS;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

const server = spawn(process.execPath, ['node_modules/vite/bin/vite.js', 'preview', '--port', String(PORT), '--strictPort'], { stdio: 'pipe' });
await new Promise((resolve, reject) => {
  server.stdout.on('data', (d) => String(d).includes(String(PORT)) && resolve());
  server.on('exit', (code) => reject(new Error(`preview exited ${code}`)));
  setTimeout(() => reject(new Error('preview did not start')), 20000);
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
    assert.match(await page.getByTestId('home').innerText(), /3 cards today/);
  });
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/home.png` });

  const seen = [];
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
    assert.equal(seen.length, 4, `expected 4 cards (3 new + 1 re-try), saw ${seen.join(', ')}`);
    assert.equal(seen[3], seen[0], 'the missed card comes back');
  });
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/done.png` });

  await step('progress is stored in IndexedDB', async () => {
    const n = await page.evaluate(() => window.__app.events.length);
    assert.equal(n, 4);
  });

  await step('finish → home says all done', async () => {
    await page.getByRole('button', { name: 'Finish' }).tap();
    assert.match(await page.getByTestId('home').innerText(), /All done for today/);
  });

  await step('works offline and survives a reload', async () => {
    await ctx.setOffline(true);
    await page.reload();
    await page.getByTestId('home').waitFor();
    assert.match(await page.getByTestId('home').innerText(), /All done for today/);
    assert.equal(await page.evaluate(() => window.__app.events.length), 4);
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
    await page.getByTestId('grid-mul').waitFor();
    await page.getByTestId('grid-add').waitFor();
    const t = await page.getByTestId('parent').innerText();
    assert.match(t, /answers today/);
    assert.match(await page.getByTestId('version').innerText(), /1\.0\.0/);
    assert.notEqual(await page.getByTestId('persist').innerText(), '…');
    assert.equal(await page.getByTestId('last-backup').innerText(), 'never');
  });
  if (SHOTS) {
    await page.screenshot({ path: `${SHOTS}/parent.png`, fullPage: true });
  }

  await step('backup export downloads a valid file and records the date', async () => {
    const [dl] = await Promise.all([page.waitForEvent('download'), page.getByTestId('export').tap()]);
    const json = JSON.parse(readFileSync(await dl.path(), 'utf8'));
    assert.equal(json.app, 'fast-fluency-trainer');
    assert.equal(json.events.length, 4);
    assert.equal(json.decks.length, 2);
    await page.waitForFunction(() => document.querySelector('[data-testid="last-backup"]')?.textContent !== 'never');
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
  server.kill();
}
console.log(failed ? '\nE2E FAILED' : '\nE2E PASSED');
process.exit(failed ? 1 : 0);
