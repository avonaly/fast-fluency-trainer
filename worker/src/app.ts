// The whole Worker as one function: OAuth 2.1 (via
// @cloudflare/workers-oauth-provider) around the MCP endpoint, the
// application's consent page, the sync API and the static app.
//
//   /mcp                                    MCP (Streamable HTTP), bearer token required
//   /.well-known/oauth-protected-resource…  RFC 9728 metadata          (library)
//   /.well-known/oauth-authorization-server RFC 8414 metadata          (library)
//   /oauth/register                         RFC 7591 client registration (library)
//   /oauth/token                            token, refresh, revocation  (library)
//   /oauth/authorize                        consent page: asks for the family key (ours)
//   /api/assistant-access                      list / revoke assistant grants (family key)
//   /api/*                                  sync API (handler.ts)
//   everything else                         static app
import {
  AuthorizationError,
  CimdFetchError,
  getOAuthApi,
  insufficientScope,
  OAuthProvider,
  type ConsentDescription,
  type OAuthHelpers,
  type OAuthProviderOptions,
} from '@cloudflare/workers-oauth-provider';
import { familyId, isFamilyKey, parseFamilyKey } from '../../src/core/sync';
import { familyExists } from './familyStore';
import { handle, type Db } from './handler';
import { handleMcp, SCOPE_READ, SCOPE_WRITE } from './mcp';

export interface AppEnv {
  DB: Db;
  /** Workers KV namespace for the OAuth library's records. */
  OAUTH_KV: unknown;
  ASSETS?: { fetch(req: Request): Promise<Response> };
}

interface InnerEnv extends AppEnv {
  OAUTH_PROVIDER?: OAuthHelpers;
}

export interface GrantProps {
  /** SHA-256 family id (never the key itself). */
  familyId: string;
}

interface Ctx {
  waitUntil(p: Promise<unknown>): void;
  passThroughOnException(): void;
  props?: unknown;
}

export interface AppOptions {
  now?: () => Date;
}

const DAY = 86_400;
/** Paths the OAuth provider owns (or protects). */
export const isOAuthPath = (p: string) => p === '/mcp' || p.startsWith('/mcp/') || p.startsWith('/oauth/') || p.startsWith('/.well-known/oauth-');

function providerOptions(origin: string, opts: AppOptions): OAuthProviderOptions<InnerEnv> {
  const now = opts.now ?? (() => new Date());
  return {
    apiRoute: '/mcp',
    apiHandler: {
      fetch: (req: Request, env: InnerEnv, ctx: { props: GrantProps; auth: Parameters<typeof insufficientScope>[0] }) =>
        handleMcp(req, env.DB, { familyId: ctx.props.familyId, scopes: ctx.auth.scope, insufficientScope: (s) => insufficientScope(ctx.auth, s) }, now),
    } as never,
    defaultHandler: { fetch: (req: Request, env: InnerEnv) => authorize(req, env) } as never,
    authorizeEndpoint: '/oauth/authorize',
    tokenEndpoint: '/oauth/token',
    clientRegistrationEndpoint: '/oauth/register',
    scopesSupported: [SCOPE_READ, SCOPE_WRITE],
    requiredScopes: [SCOPE_READ],
    resourceMetadata: {
      resource: `${origin}/mcp`,
      authorization_servers: [origin],
      bearer_methods_supported: ['header'],
      resource_name: 'Fast Fluency',
    },
    clientIdMetadataDocumentEnabled: true,
    accessTokenTTL: 3600,
    // A connection lasts while it is used; 60 idle days end it. "Revoke all
    // assistant access" in the parent view ends it at once.
    refreshTokenTTL: 60 * DAY,
    refreshTokenIdleTTL: 60 * DAY,
  };
}

const providers = new Map<string, OAuthProvider<InnerEnv>>();
function provider(origin: string, opts: AppOptions): OAuthProvider<InnerEnv> {
  // The resource URL must be absolute, and production and each preview have
  // their own origin, so there is one provider per origin.
  let p = providers.get(origin);
  if (!p) {
    p = new OAuthProvider(providerOptions(origin, opts));
    providers.set(origin, p);
  }
  return p;
}

export async function app(req: Request, env: AppEnv, ctx: Ctx, opts: AppOptions = {}): Promise<Response> {
  const url = new URL(req.url);
  const inner = env as InnerEnv;
  const helpers = () => getOAuthApi(providerOptions(url.origin, opts), inner);
  if (url.pathname === '/api/assistant-access') return assistantAccess(req, env.DB, helpers());
  if (url.pathname.startsWith('/api/')) {
    const res = await handle(req, env.DB, opts.now);
    if (url.pathname.endsWith('/api/family') && req.method === 'DELETE' && res.ok) await revokeAll(helpers(), (await keyOf(req))!);
    return res;
  }
  if (isOAuthPath(url.pathname))
    return provider(url.origin, opts).fetch(req, inner, ctx as never);
  if (env.ASSETS) return env.ASSETS.fetch(req);
  return new Response('Not found', { status: 404 });
}

// ---- Revoking -----------------------------------------------------------

async function keyOf(req: Request): Promise<string | null> {
  const m = /^Bearer ([a-z2-7]+)$/.exec(req.headers.get('authorization') ?? '');
  return m && isFamilyKey(m[1]) ? familyId(m[1]) : null;
}

async function grantsOf(oauth: OAuthHelpers, fid: string) {
  const out = [];
  let cursor: string | undefined;
  do {
    const page = await oauth.listUserGrants(fid, { limit: 100, cursor });
    out.push(...page.items);
    cursor = page.cursor;
  } while (cursor);
  return out;
}

async function revokeAll(oauth: OAuthHelpers, fid: string): Promise<number> {
  const grants = await grantsOf(oauth, fid);
  for (const g of grants) await oauth.revokeGrant(g.id, fid);
  return grants.length;
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

/** GET: assistant connections of this family. DELETE: revoke them all. Authenticated by the family key. */
async function assistantAccess(req: Request, db: Db, oauth: OAuthHelpers): Promise<Response> {
  const fid = await keyOf(req);
  if (!fid) return json({ error: 'Missing or malformed family key.' }, 401);
  if (!(await familyExists(db, fid))) return json({ error: 'No family with that code.' }, 404);
  if (req.method === 'GET') {
    const grants = await grantsOf(oauth, fid);
    const clients = await Promise.all(grants.map((g) => oauth.lookupClient(g.clientId).catch(() => null)));
    return json({
      connections: grants.map((g, i) => ({
        client: clients[i]?.clientName ?? 'Unknown app',
        scope: g.scope,
        createdAt: new Date(g.createdAt * 1000).toISOString(),
      })),
    });
  }
  if (req.method === 'DELETE') return json({ revoked: await revokeAll(oauth, fid) });
  return json({ error: 'Not found.' }, 404);
}

// ---- Consent page --------------------------------------------------------

const esc = (v: string) => v.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const PAGE_HEADERS = {
  'content-type': 'text/html; charset=utf-8',
  'cache-control': 'no-store',
  'content-security-policy': "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; frame-ancestors 'none'",
  'referrer-policy': 'no-referrer',
};

function page(title: string, body: string, headers: Headers = new Headers(), status = 200): Response {
  for (const [k, v] of Object.entries(PAGE_HEADERS)) headers.set(k, v);
  return new Response(
    `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="icon" href="/favicon.svg" type="image/svg+xml"><link rel="icon" href="/favicon.ico" sizes="any">
<title>${esc(title)}</title>
<style>body{font:17px/1.45 -apple-system,system-ui,sans-serif;max-width:34em;margin:2em auto;padding:0 1em;color:#222}
h1{font-size:1.4em}.box{border:1px solid #ccc;border-radius:10px;padding:.8em 1em;margin:1em 0}
.warn{background:#fff4e5;border-color:#f0b35a}.err{background:#fdecea;border-color:#e57373}
input[type=text]{font:inherit;width:100%;box-sizing:border-box;padding:.5em;border:1px solid #999;border-radius:8px}
label{display:block;margin:.5em 0}button{font:inherit;padding:.6em 1.2em;border-radius:8px;border:1px solid #888;margin-right:.5em;min-height:44px}
button.primary{background:#2d6cdf;color:#fff;border-color:#2d6cdf}.muted{color:#666;font-size:.9em}</style>
<body>${body}</body></html>`,
    { status, headers },
  );
}

const SCOPE_TEXT: Record<string, string> = {
  [SCOPE_READ]: 'See progress: facts, accuracy, answer times, practice sessions, what is due, settings and decks.',
  [SCOPE_WRITE]: 'Change settings: new facts per day, session limits, deck order, unlocking and suspending facts, custom decks.',
};

function consentPage(d: ConsentDescription, handle: string, query: string, error: string | null, headers?: Headers): Response {
  const name = esc(d.clientName);
  const who = d.clientDomain
    ? `Published by <strong>${esc(d.clientDomain)}</strong>.`
    : 'This app registered itself; its name is not verified.';
  return page(
    `Connect ${d.clientName} to Fast Fluency`,
    `<h1>Connect <strong>${name}</strong> to Fast Fluency?</h1>
<p>${who} Access will be sent to <strong>${esc(d.redirectHost)}</strong>.</p>
${d.redirectIsLoopback ? '<p class="box warn"><strong>This sends access to an app on your computer.</strong> Continue only if you just started connecting from it.</p>' : ''}
${error ? `<p class="box err">${esc(error)}</p>` : ''}
<form method="post">
<input type="hidden" name="handle" value="${esc(handle)}">
<input type="hidden" name="q" value="${esc(query)}">
<label>Family link or code<br><input type="text" name="key" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="abcd-efgh-… or the link"></label>
<p class="muted">Find it in the app: parent view → <em>Sync between devices</em> → <em>Add a device</em>. Only the family it opens is shared, and the code itself is not stored.</p>
<div class="box"><strong>${name} will be able to:</strong>
<label><input type="checkbox" checked disabled> ${esc(SCOPE_TEXT[SCOPE_READ])}</label>
<input type="hidden" name="scope" value="${SCOPE_READ}">
<label><input type="checkbox" name="scope" value="${SCOPE_WRITE}" checked> ${esc(SCOPE_TEXT[SCOPE_WRITE])}</label>
<p class="muted">It can never record answers or change practice history. You can end this at any time: parent view → <em>Sync between devices</em> → <em>Revoke all assistant access</em>.</p></div>
<p><button class="primary" name="decision" value="approve">Allow</button><button name="decision" value="deny">Deny</button></p>
</form>`,
    headers,
  );
}

const errorPage = (message: string, status = 400) =>
  page('Fast Fluency', `<h1>Couldn’t connect</h1><p class="box err">${esc(message)}</p><p>Start connecting again from the app that sent you here.</p>`, undefined, status);

async function authorize(req: Request, env: InnerEnv): Promise<Response> {
  const url = new URL(req.url);
  if (url.pathname !== '/oauth/authorize') return new Response('Not found', { status: 404 });
  const oauth = env.OAUTH_PROVIDER!;
  try {
    if (req.method === 'GET') {
      const request = await oauth.parseAuthRequest(req);
      const details = await oauth.describeConsent(request);
      const consent = await oauth.beginConsent(request);
      const err = url.searchParams.get('nf_error') === 'key' ? 'That family code wasn’t recognised. Copy the link again from a synced device.' : null;
      url.searchParams.delete('nf_error');
      return consentPage(details, consent.handle, url.search, err, consent.headers);
    }
    if (req.method !== 'POST') return new Response('Method not allowed', { status: 405 });
    const form = await req.formData();
    const handle = String(form.get('handle') ?? '');
    if (form.get('decision') !== 'approve') {
      const denied = await oauth.denyConsent(req, handle);
      return new Response(null, { status: 302, headers: denied.headers });
    }
    // Check the key before approving: approving uses the handle up. On a
    // bad key, start the page again from the original (re-validated) request.
    const key = parseFamilyKey(String(form.get('key') ?? ''));
    const fid = key ? await familyId(key) : null;
    if (!fid || !(await familyExists(env.DB, fid))) {
      const again = new URL(`/oauth/authorize${String(form.get('q') ?? '')}`, url.origin);
      again.searchParams.set('nf_error', 'key');
      return new Response(null, { status: 303, headers: { location: again.pathname + again.search, 'cache-control': 'no-store' } });
    }
    const scope = [SCOPE_READ, ...(form.getAll('scope').map(String).includes(SCOPE_WRITE) ? [SCOPE_WRITE] : [])];
    const approved = await oauth.approveConsent(req, handle, { scope });
    const props: GrantProps = { familyId: fid };
    const { redirectTo } = await oauth.completeAuthorization({
      request: approved.request,
      userId: fid,
      metadata: {},
      scope: approved.request.scope,
      props,
    });
    approved.headers.set('location', redirectTo);
    return new Response(null, { status: 302, headers: approved.headers });
  } catch (e) {
    if (e instanceof AuthorizationError && e.redirectTo) return Response.redirect(e.redirectTo, 302);
    if (e instanceof AuthorizationError) return errorPage(e.description ?? 'This request is not valid.');
    if (e instanceof CimdFetchError) return errorPage('This app could not be verified.');
    throw e;
  }
}
