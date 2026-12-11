// Cloudflare Worker entry. Routing lives in app.ts: the MCP endpoint and its
// OAuth flow, the sync API (/api/*), and the static app (see wrangler.toml
// [assets]) for everything else.
import { app, type AppEnv } from './app';

export default {
  fetch(req: Request, env: AppEnv, ctx: { waitUntil(p: Promise<unknown>): void; passThroughOnException(): void }): Promise<Response> {
    return app(req, env, ctx);
  },
};
