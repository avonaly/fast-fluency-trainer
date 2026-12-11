// Paths the service worker must never answer with the app shell: they are
// served by the Worker (sync API, MCP endpoint, OAuth pages and metadata).
export const navigateFallbackDenylist = [/\/api\//, /\/mcp(\/|$)/, /\/oauth\//, /\/\.well-known\//];
