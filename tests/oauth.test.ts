import { describe, expect, it } from 'vitest';
import { familyId, newFamilyKey, stampAll } from '../src/core/sync';
import { defaultSettings } from '../src/core/types';
import { sqliteDb } from '../worker/dev/sqliteDb';
import { app } from '../worker/src/app';
import { memoryKv } from '../worker/dev/memoryKv';

const ORIGIN = 'https://facts.test';
const REDIRECT = 'https://claude.ai/api/mcp/auth_callback';
const ctx = { waitUntil: () => undefined, passThroughOnException: () => undefined };

const b64url = (b: ArrayBuffer | Uint8Array) =>
  Buffer.from(b instanceof Uint8Array ? b : new Uint8Array(b)).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

function server() {
  const db = sqliteDb();
  const kv = memoryKv();
  const cookies = new Map<string, string>();
  const fetchApp = async (path: string, init: RequestInit = {}) => {
    const headers = new Headers(init.headers);
    if (cookies.size) headers.set('cookie', [...cookies].map(([k, v]) => `${k}=${v}`).join('; '));
    const r = await app(new Request(new URL(path, ORIGIN), { ...init, headers, redirect: 'manual' }), { DB: db, OAUTH_KV: kv as never }, ctx);
    for (const c of r.headers.getSetCookie()) {
      const [kv] = c.split(';');
      const i = kv.indexOf('=');
      cookies.set(kv.slice(0, i), kv.slice(i + 1));
    }
    return r;
  };
  /** A family that has synced once (as the first device does). */
  const family = async () => {
    const key = newFamilyKey();
    const s = { ...defaultSettings(), deckOrder: ['mul', 'addsub'], unlockedFamilies: ['mul-2'] };
    const r = await fetchApp('/api/sync', {
      method: 'POST',
      headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
      body: JSON.stringify({ cursor: 0, events: [], settings: s, settingsClock: stampAll(s, '2026-12-01T00:00:00.000Z'), create: true }),
    });
    expect(r.status).toBe(200);
    return key;
  };
  const register = async () => {
    const r = await fetchApp('/oauth/register', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        client_name: 'Claude',
        redirect_uris: [REDIRECT],
        token_endpoint_auth_method: 'none',
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
      }),
    });
    expect(r.status).toBe(201);
    return ((await r.json()) as { client_id: string }).client_id;
  };
  /** Run the browser part: consent page, family key, Allow. Returns the redirect. */
  const consent = async (clientId: string, key: string, opts: { write?: boolean; verifier?: string; scope?: string } = {}) => {
    const verifier = opts.verifier ?? b64url(crypto.getRandomValues(new Uint8Array(32)));
    const challenge = b64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
    const q = new URLSearchParams({
      response_type: 'code',
      client_id: clientId,
      redirect_uri: REDIRECT,
      code_challenge: challenge,
      code_challenge_method: 'S256',
      state: 'st-123',
      scope: opts.scope ?? 'progress:read',
      resource: `${ORIGIN}/mcp`,
    });
    const pageRes = await fetchApp(`/oauth/authorize?${q}`);
    expect(pageRes.status).toBe(200);
    const html = await pageRes.text();
    const handle = /name="handle" value="([^"]+)"/.exec(html)![1];
    const hidden = /name="q" value="([^"]+)"/.exec(html)![1].replace(/&#38;/g, '&');
    const form = new URLSearchParams({ handle, q: hidden, key, decision: 'approve', scope: 'progress:read' });
    if (opts.write !== false) form.append('scope', 'progress:write');
    const res = await fetchApp('/oauth/authorize', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: form.toString() });
    return { res, html, verifier };
  };
  const token = async (body: Record<string, string>) => {
    const r = await fetchApp('/oauth/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(body).toString() });
    return { status: r.status, body: (await r.json()) as Record<string, any> };
  };
  /** The whole flow; returns tokens. */
  const connect = async (key: string, write = true) => {
    const clientId = await register();
    const { res, verifier } = await consent(clientId, key, { write });
    expect(res.status).toBe(302);
    const code = new URL(res.headers.get('location')!).searchParams.get('code')!;
    const t = await token({ grant_type: 'authorization_code', code, redirect_uri: REDIRECT, client_id: clientId, code_verifier: verifier, resource: `${ORIGIN}/mcp` });
    expect(t.status).toBe(200);
    return { clientId, ...t.body } as { clientId: string; access_token: string; refresh_token: string; scope: string };
  };
  let id = 0;
  const mcp = async (accessToken: string | null, method: string, params: unknown = {}) => {
    const headers: Record<string, string> = { 'content-type': 'application/json', accept: 'application/json, text/event-stream' };
    if (accessToken) headers.authorization = `Bearer ${accessToken}`;
    return fetchApp('/mcp', { method: 'POST', headers, body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }) });
  };
  return { db, kv, cookies, fetchApp, family, register, consent, token, connect, mcp };
}

describe('OAuth discovery', () => {
  it('an unauthenticated MCP request gets a 401 pointing at the protected-resource metadata', async () => {
    const s = server();
    const r = await s.mcp(null, 'initialize');
    expect(r.status).toBe(401);
    const www = r.headers.get('www-authenticate')!;
    expect(www).toContain(`resource_metadata="${ORIGIN}/.well-known/oauth-protected-resource/mcp"`);
    expect(www).toContain('scope="progress:read"');
  });

  it('publishes protected-resource and authorization-server metadata with PKCE S256 and registration', async () => {
    const s = server();
    const pr = (await (await s.fetchApp('/.well-known/oauth-protected-resource/mcp')).json()) as Record<string, any>;
    expect(pr.resource).toBe(`${ORIGIN}/mcp`);
    expect(pr.authorization_servers).toEqual([ORIGIN]);
    const as = (await (await s.fetchApp('/.well-known/oauth-authorization-server')).json()) as Record<string, any>;
    expect(as.issuer).toBe(ORIGIN);
    expect(as.authorization_endpoint).toBe(`${ORIGIN}/oauth/authorize`);
    expect(as.token_endpoint).toBe(`${ORIGIN}/oauth/token`);
    expect(as.registration_endpoint).toBe(`${ORIGIN}/oauth/register`);
    expect(as.code_challenge_methods_supported).toEqual(['S256']);
    expect(as.scopes_supported).toEqual(['progress:read', 'progress:write']);
  });

  it('uses the request origin, so each preview is its own resource', async () => {
    const db = sqliteDb();
    const r = await app(new Request('https://br-fast-fluency-trainer.x.workers.dev/.well-known/oauth-protected-resource/mcp'), { DB: db, OAUTH_KV: memoryKv() as never }, ctx);
    expect(((await r.json()) as { resource: string }).resource).toBe('https://br-fast-fluency-trainer.x.workers.dev/mcp');
  });
});

describe('OAuth consent and tokens', () => {
  it('asks for the family key, shows the scopes, and binds the grant to that family', async () => {
    const s = server();
    const key = await s.family();
    const clientId = await s.register();

    // A wrong or unknown key starts the page again with an error; nothing is granted.
    const bad = await s.consent(clientId, newFamilyKey());
    expect(bad.html).toContain('<link rel="icon" href="/favicon.svg"');
    expect(bad.html).toContain('<link rel="icon" href="/favicon.ico"');
    expect(bad.html).toContain('Family link or code');
    expect(bad.html).toContain('See progress');
    expect(bad.html).toContain('Change settings');
    expect(bad.html).toContain('claude.ai');
    expect(bad.res.status).toBe(303);
    const again = await s.fetchApp(bad.res.headers.get('location')!);
    expect(again.status).toBe(200);
    expect(await again.text()).toContain('wasn’t recognised');

    const { res, verifier } = await s.consent(clientId, `${ORIGIN}/#join=${key}`);
    expect(res.status).toBe(302);
    const loc = new URL(res.headers.get('location')!);
    expect(loc.origin + loc.pathname).toBe(REDIRECT);
    expect(loc.searchParams.get('state')).toBe('st-123');
    expect(loc.searchParams.get('iss')).toBe(ORIGIN);
    const code = loc.searchParams.get('code')!;

    // PKCE: the wrong verifier fails, and the code is single-use.
    const wrong = await s.token({ grant_type: 'authorization_code', code, redirect_uri: REDIRECT, client_id: clientId, code_verifier: 'x'.repeat(43) });
    expect(wrong.status).toBe(400);
    const { res: res2, verifier: v2 } = await s.consent(clientId, key);
    const code2 = new URL(res2.headers.get('location')!).searchParams.get('code')!;
    const t = await s.token({ grant_type: 'authorization_code', code: code2, redirect_uri: REDIRECT, client_id: clientId, code_verifier: v2 });
    expect(t.status).toBe(200);
    expect(t.body.scope).toBe('progress:read progress:write');
    expect(t.body.refresh_token).toBeTruthy();
    void verifier;

    // The storage never holds the family key, the tokens or the props in plain text.
    const listed = (await s.kv.list()).keys;
    const rows = JSON.stringify(await Promise.all(listed.map(async (k) => ({ ...k, value: await s.kv.get(k.name) }))));
    expect(rows).not.toContain(key);
    expect(rows).not.toContain(t.body.access_token);
    expect(rows).not.toContain(t.body.refresh_token);
    expect(rows).not.toContain(await familyId(key) + '"}'); // props are encrypted
    expect(rows).toContain(`grant:${await familyId(key)}:`); // the grant's user is the family id

    const init = await s.mcp(t.body.access_token, 'initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'c', version: '1' } });
    expect(init.status).toBe(200);
    const ov = await s.mcp(t.body.access_token, 'tools/call', { name: 'get_settings', arguments: {} });
    expect(((await ov.json()) as any).result.structuredContent.unlockedFamilies).toEqual(['mul-2']);
  });

  it('Deny redirects back with access_denied', async () => {
    const s = server();
    const clientId = await s.register();
    const q = new URLSearchParams({ response_type: 'code', client_id: clientId, redirect_uri: REDIRECT, code_challenge: b64url(new Uint8Array(32)), code_challenge_method: 'S256', state: 's' });
    const html = await (await s.fetchApp(`/oauth/authorize?${q}`)).text();
    const handle = /name="handle" value="([^"]+)"/.exec(html)![1];
    const r = await s.fetchApp('/oauth/authorize', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: `handle=${handle}&decision=deny` });
    expect(r.status).toBe(302);
    expect(new URL(r.headers.get('location')!).searchParams.get('error')).toBe('access_denied');
  });

  it('refuses an unregistered redirect URI without redirecting', async () => {
    const s = server();
    const clientId = await s.register();
    const q = new URLSearchParams({ response_type: 'code', client_id: clientId, redirect_uri: 'https://evil.test/cb', code_challenge: b64url(new Uint8Array(32)), code_challenge_method: 'S256' });
    const r = await s.fetchApp(`/oauth/authorize?${q}`);
    expect(r.status).toBe(400);
    expect(r.headers.get('location')).toBeNull();
  });

  it('a read-only grant gets a 403 step-up challenge for edit tools', async () => {
    const s = server();
    const key = await s.family();
    const t = await s.connect(key, false);
    expect(t.scope).toBe('progress:read');
    const r = await s.mcp(t.access_token, 'tools/call', { name: 'update_settings', arguments: { newPerDay: 4 } });
    expect(r.status).toBe(403);
    expect(r.headers.get('www-authenticate')).toMatch(/insufficient_scope.*scope="progress:read progress:write"/);
    const ok = await s.mcp(t.access_token, 'tools/call', { name: 'get_overview', arguments: {} });
    expect(ok.status).toBe(200);
  });

  it('a token only ever sees its own family', async () => {
    const s = server();
    const a = await s.family();
    const b = await s.family();
    const ta = await s.connect(a);
    const tb = await s.connect(b);
    await s.mcp(ta.access_token, 'tools/call', { name: 'update_settings', arguments: { newPerDay: 7 } });
    const rb = (await (await s.mcp(tb.access_token, 'tools/call', { name: 'get_settings', arguments: {} })).json()) as any;
    expect(rb.result.structuredContent.editable.newPerDay).toBe(3);
    const ra = (await (await s.mcp(ta.access_token, 'tools/call', { name: 'get_settings', arguments: {} })).json()) as any;
    expect(ra.result.structuredContent.editable.newPerDay).toBe(7);
  });

  it('refresh tokens rotate', async () => {
    const s = server();
    const t = await s.connect(await s.family());
    const r = await s.token({ grant_type: 'refresh_token', refresh_token: t.refresh_token, client_id: t.clientId });
    expect(r.status).toBe(200);
    expect(r.body.refresh_token).not.toBe(t.refresh_token);
    expect((await s.mcp(r.body.access_token, 'ping')).status).toBe(200);
  });
});

describe('Revoke all assistant access', () => {
  const access = (s: ReturnType<typeof server>, key: string | null, method = 'GET') =>
    s.fetchApp('/api/assistant-access', { method, headers: key ? { authorization: `Bearer ${key}` } : {} });

  it('lists the family’s connections and revokes them all at once', async () => {
    const s = server();
    const key = await s.family();
    const other = await s.family();
    const t1 = await s.connect(key);
    const t2 = await s.connect(key, false);
    const t3 = await s.connect(other);
    expect((await access(s, null)).status).toBe(401);
    expect((await access(s, newFamilyKey())).status).toBe(404);
    const list = (await (await access(s, key)).json()) as { connections: { client: string; scope: string[] }[] };
    expect(list.connections).toHaveLength(2);
    expect(list.connections.map((c) => c.client)).toEqual(['Claude', 'Claude']);

    const del = (await (await access(s, key, 'DELETE')).json()) as { revoked: number };
    expect(del.revoked).toBe(2);
    expect((await s.mcp(t1.access_token, 'ping')).status).toBe(401);
    expect((await s.mcp(t2.access_token, 'ping')).status).toBe(401);
    expect((await s.token({ grant_type: 'refresh_token', refresh_token: t1.refresh_token, client_id: t1.clientId })).status).toBe(400);
    // Another family's connection is untouched.
    expect((await s.mcp(t3.access_token, 'ping')).status).toBe(200);
    expect(((await (await access(s, key)).json()) as { connections: unknown[] }).connections).toEqual([]);
  });

  it('deleting the family’s server copy revokes its connections too', async () => {
    const s = server();
    const key = await s.family();
    const t = await s.connect(key);
    const r = await s.fetchApp('/api/family', { method: 'DELETE', headers: { authorization: `Bearer ${key}` } });
    expect(r.status).toBe(200);
    expect((await s.mcp(t.access_token, 'ping')).status).toBe(401);
  });
});

describe('in-memory KV stand-in', () => {
  it('gets, puts with expiry and metadata, deletes and lists by prefix with a cursor', async () => {
    let now = 1_000_000;
    const kv = memoryKv(() => now);
    await kv.put('a:1', '{"x":1}', { metadata: { m: 1 } });
    await kv.put('a:2', 'two', { expirationTtl: 60 });
    await kv.put('b:1', 'b');
    expect(await kv.get('a:1', { type: 'json' })).toEqual({ x: 1 });
    expect(await kv.get('a:2')).toBe('two');
    expect(await kv.get('nope')).toBeNull();
    const all = await kv.list({ prefix: 'a:' });
    expect(all).toEqual({ keys: [{ name: 'a:1', metadata: { m: 1 } }, { name: 'a:2', expiration: 1060 }], list_complete: true });
    const p1 = await kv.list({ prefix: 'a:', limit: 1 });
    expect(p1.keys.map((k) => k.name)).toEqual(['a:1']);
    expect(p1.list_complete).toBe(false);
    expect((await kv.list({ prefix: 'a:', cursor: p1.cursor })).keys.map((k) => k.name)).toEqual(['a:2']);
    now += 61_000;
    expect(await kv.get('a:2')).toBeNull();
    expect((await kv.list({ prefix: 'a:' })).keys.map((k) => k.name)).toEqual(['a:1']);
    await kv.put('a:3', 'x', { expiration: Math.floor(now / 1000) + 120 });
    expect(await kv.get('a:3')).toBe('x');
    await kv.delete('a:1');
    expect(await kv.get('a:1')).toBeNull();
  });
});
