// Cloudflare Worker entry: /api/* goes to the sync handler, everything else
// to the static app (see wrangler.toml [assets]).
import { handle, type Db } from './handler';

interface Env {
  DB: Db;
  ASSETS: { fetch(req: Request): Promise<Response> };
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    if (url.pathname.startsWith('/api/')) return handle(req, env.DB);
    return env.ASSETS.fetch(req);
  },
};
