import { describe, expect, it } from 'vitest';
// @ts-expect-error plain ESM helper without type declarations
import { navigateFallbackDenylist } from '../scripts/sw-denylist.mjs';

const denied = (path: string) => (navigateFallbackDenylist as RegExp[]).some((r) => r.test(path));

describe('service worker navigation fallback', () => {
  it('never shows the app shell for Worker routes (OAuth consent page, MCP, API)', () => {
    for (const p of ['/oauth/authorize', '/oauth/token', '/mcp', '/mcp/', '/.well-known/oauth-protected-resource/mcp', '/.well-known/oauth-authorization-server', '/api/sync'])
      expect(denied(p), p).toBe(true);
  });
  it('still serves the app shell for app routes', () => {
    for (const p of ['/', '/join', '/index.html']) expect(denied(p), p).toBe(false);
  });
});
