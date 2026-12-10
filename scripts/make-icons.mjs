// Renders scripts/icon.svg to the PNG icons in public/ using the
// pre-installed Chromium (Playwright). Run: node scripts/make-icons.mjs
import { readFileSync, writeFileSync, copyFileSync } from 'node:fs';
import { chromium } from 'playwright';

const svg = readFileSync(new URL('./icon.svg', import.meta.url), 'utf8');
const out = (f) => new URL(`../public/${f}`, import.meta.url);
const browser = await chromium.launch();
const page = await browser.newPage();
async function render(size, file, pad = 0) {
  await page.setViewportSize({ width: size, height: size });
  // Maskable icons keep content inside the central 80% safe zone.
  const inner = size - 2 * pad;
  await page.setContent(
    `<body style="margin:0;background:#4a7fd4"><div style="padding:${pad}px;width:${inner}px;height:${inner}px">${svg.replace('<svg ', `<svg width="${inner}" height="${inner}" `)}</div></body>`,
  );
  writeFileSync(out(file), await page.screenshot({ type: 'png' }));
}
await render(180, 'apple-touch-icon.png');
await render(192, 'icon-192.png');
await render(512, 'icon-512.png');
await render(512, 'icon-maskable-512.png', 52);
copyFileSync(new URL('./icon.svg', import.meta.url), out('favicon.svg'));
await browser.close();
console.log('icons written');
