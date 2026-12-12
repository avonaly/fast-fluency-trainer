// Renders scripts/icon.svg to the PNG icons in public/ using the
// pre-installed Chromium (Playwright). Run: node scripts/make-icons.mjs
import { readFileSync, writeFileSync, copyFileSync } from 'node:fs';
import { chromium } from 'playwright';

const svg = readFileSync(new URL('./icon.svg', import.meta.url), 'utf8');
const out = (f) => new URL(`../public/${f}`, import.meta.url);
const browser = await chromium.launch();
const page = await browser.newPage();
async function renderPng(size, pad = 0) {
  await page.setViewportSize({ width: size, height: size });
  // Maskable icons keep content inside the central 80% safe zone.
  const inner = size - 2 * pad;
  await page.setContent(
    `<body style="margin:0;background:#4a7fd4"><div style="padding:${pad}px;width:${inner}px;height:${inner}px">${svg.replace('<svg ', `<svg width="${inner}" height="${inner}" `)}</div></body>`,
  );
  return page.screenshot({ type: 'png' });
}
async function render(size, file, pad = 0) {
  writeFileSync(out(file), await renderPng(size, pad));
}
// Packs PNG buffers into a standard multi-size .ico container.
function makeIco(entries) {
  const header = Buffer.alloc(6 + entries.length * 16);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(entries.length, 4);
  let offset = header.length;
  entries.forEach(({ size, data }, i) => {
    const pos = 6 + i * 16;
    header.writeUInt8(size >= 256 ? 0 : size, pos);
    header.writeUInt8(size >= 256 ? 0 : size, pos + 1);
    header.writeUInt8(0, pos + 2);
    header.writeUInt8(0, pos + 3);
    header.writeUInt16LE(1, pos + 4);
    header.writeUInt16LE(32, pos + 6);
    header.writeUInt32LE(data.length, pos + 8);
    header.writeUInt32LE(offset, pos + 12);
    offset += data.length;
  });
  return Buffer.concat([header, ...entries.map((e) => e.data)]);
}
await render(180, 'apple-touch-icon.png');
await render(192, 'icon-192.png');
await render(512, 'icon-512.png');
await render(512, 'icon-maskable-512.png', 52);
writeFileSync(
  out('favicon.ico'),
  makeIco([
    { size: 16, data: await renderPng(16) },
    { size: 32, data: await renderPng(32) },
    { size: 48, data: await renderPng(48) },
  ]),
);
copyFileSync(new URL('./icon.svg', import.meta.url), out('favicon.svg'));
await browser.close();
console.log('icons written');
