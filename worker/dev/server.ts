// Local stand-in for the Cloudflare Worker: serves dist/, the sync API and
// the MCP endpoint with its OAuth flow over Node's SQLite. Used by
// `npm run serve` and the browser test.
//   PORT=8787 DB=./local.sqlite npm run serve
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { app, isOAuthPath } from '../src/app';
import { memoryKv } from './memoryKv';
import { sqliteDb } from './sqliteDb';

const port = Number(process.env.PORT ?? 8787);
const dist = fileURLToPath(new URL('../../dist/', import.meta.url));
const db = sqliteDb(process.env.DB ?? ':memory:');
const kv = memoryKv();
const types: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
};

createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', `http://localhost:${port}`);
  try {
    if (url.pathname.startsWith('/api/') || isOAuthPath(url.pathname)) {
      const chunks: Buffer[] = [];
      for await (const c of req) chunks.push(c as Buffer);
      const body = chunks.length ? Buffer.concat(chunks) : undefined;
      const headers = new Headers();
      for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string') headers.set(k, v);
      const r = await app(
        new Request(url, { method: req.method, headers, body: req.method === 'GET' || req.method === 'HEAD' ? undefined : body, redirect: 'manual' }),
        { DB: db, OAUTH_KV: kv as never },
        { waitUntil: () => undefined, passThroughOnException: () => undefined },
      );
      const out: Record<string, string | string[]> = Object.fromEntries(r.headers);
      const cookies = r.headers.getSetCookie();
      if (cookies.length) out['set-cookie'] = cookies;
      res.writeHead(r.status, out);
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
