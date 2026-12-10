// Local stand-in for the Cloudflare Worker: serves dist/ and the sync API
// over Node's SQLite. Used by `npm run serve` and the browser test.
//   PORT=8787 DB=./local.sqlite npx tsx worker/dev/server.ts
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { handle } from '../src/handler';
import { sqliteDb } from './sqliteDb';

const port = Number(process.env.PORT ?? 8787);
const dist = new URL('../../dist/', import.meta.url).pathname;
const db = sqliteDb(process.env.DB ?? ':memory:');
const types: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
};

createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', `http://localhost:${port}`);
  try {
    if (url.pathname.startsWith('/api/')) {
      const chunks: Buffer[] = [];
      for await (const c of req) chunks.push(c as Buffer);
      const body = chunks.length ? Buffer.concat(chunks) : undefined;
      const r = await handle(
        new Request(url, { method: req.method, headers: req.headers as Record<string, string>, body: req.method === 'GET' ? undefined : body }),
        db,
      );
      res.writeHead(r.status, Object.fromEntries(r.headers));
      res.end(Buffer.from(await r.arrayBuffer()));
      return;
    }
    let file = normalize(join(dist, decodeURIComponent(url.pathname)));
    if (!file.startsWith(dist)) throw new Error('bad path');
    const s = await stat(file).catch(() => null);
    if (!s || s.isDirectory()) file = join(dist, 'index.html');
    res.writeHead(200, { 'content-type': types[extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-cache' });
    res.end(await readFile(file));
  } catch (e) {
    res.writeHead(500);
    res.end(String(e));
  }
}).listen(port, () => console.log(`serving dist/ and /api on http://localhost:${port}`));
