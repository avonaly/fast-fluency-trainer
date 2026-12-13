import { defineConfig } from 'vite';
import preact from '@preact/preset-vite';
import { VitePWA } from 'vite-plugin-pwa';

// @ts-expect-error plain ESM helper without type declarations
import { buildInfo, buildLabel } from './scripts/build-info.mjs';
// @ts-expect-error plain ESM helper without type declarations
import { navigateFallbackDenylist } from './scripts/sw-denylist.mjs';

const build = buildInfo();
console.log(`[build-info] ${buildLabel(build)} · ${build.commit} · ${build.branch}`);

// BASE_PATH lets the same build run at a sub-path, e.g. GitHub Pages
// project sites: BASE_PATH=/fast-fluency-trainer/ npm run build
const base = process.env.BASE_PATH ?? '/';

export default defineConfig({
  base,
  // `npm run dev` talks to the local sync server (`npm run serve`).
  server: { proxy: { '/api': 'http://localhost:8787' } },
  define: {
    __APP_VERSION__: JSON.stringify(buildLabel(build)),
    __BUILD_COMMIT__: JSON.stringify(build.commit),
    __BUILD_BRANCH__: JSON.stringify(build.branch),
    __BUILD_TIME__: JSON.stringify(build.time),
  },
  plugins: [
    preact(),
    VitePWA({
      registerType: 'prompt',
      injectRegister: false,
      includeAssets: ['apple-touch-icon.png', 'favicon.ico', 'favicon.svg'],
      manifest: {
        name: 'Fast Fluency',
        short_name: 'Fast Fluency',
        description: 'Short daily practice of times tables and number facts.',
        display: 'standalone',
        orientation: 'portrait',
        start_url: base,
        scope: base,
        background_color: '#1d2142',
        theme_color: '#1d2142',
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,ico,webmanifest,woff2}'],
        navigateFallback: `${base}index.html`,
        navigateFallbackDenylist,
        cleanupOutdatedCaches: true,
      },
    }),
  ],
});
