import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

// Tests run in a DST time zone to exercise the 4 a.m. day boundary. Set here, not
// as a `TZ=…` prefix in package.json, so it works in every shell (cmd and
// PowerShell can't take that prefix). Test workers inherit it.
process.env.TZ = 'America/New_York';

export default defineConfig({
  resolve: {
    // Only the Workers runtime has this module; see worker/dev/cloudflare-workers.ts.
    alias: { 'cloudflare:workers': fileURLToPath(new URL('./worker/dev/cloudflare-workers.ts', import.meta.url)) },
  },
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
    // Bundle the OAuth library through Vite so the alias above applies to it.
    server: { deps: { inline: ['@cloudflare/workers-oauth-provider'] } },
  },
});
