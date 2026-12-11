import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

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
