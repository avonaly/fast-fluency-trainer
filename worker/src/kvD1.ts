// A KV-namespace-shaped store over D1, for @cloudflare/workers-oauth-provider
// (which reads and writes env.OAUTH_KV). Covers what the library uses: get
// (text or json), put with expiration / expirationTtl / metadata, delete, and
// list by prefix with a cursor. Unlike KV it is strongly consistent, so a
// revoked grant stops working at once.
import type { Db } from './handler';

interface PutOptions {
  expiration?: number; // seconds since epoch
  expirationTtl?: number; // seconds from now
  metadata?: unknown;
}
interface ListOptions {
  prefix?: string;
  limit?: number;
  cursor?: string;
}
export interface KvKey {
  name: string;
  expiration?: number;
  metadata?: unknown;
}
export interface KvListResult {
  keys: KvKey[];
  list_complete: boolean;
  cursor?: string;
}

type GetType = 'text' | 'json' | { type?: 'text' | 'json' } | undefined;

export function d1Kv(db: Db, now: () => number = () => Date.now()) {
  const live = '(expires_at IS NULL OR expires_at > ?)';
  return {
    async get(key: string, opts?: GetType): Promise<unknown> {
      const row = await db.prepare(`SELECT value FROM oauth_kv WHERE key = ? AND ${live}`).bind(key, now()).first<{ value: string }>();
      if (!row) return null;
      const type = typeof opts === 'string' ? opts : opts?.type;
      return type === 'json' ? JSON.parse(row.value) : row.value;
    },
    async put(key: string, value: string, opts: PutOptions = {}): Promise<void> {
      const t = now();
      const exp = opts.expiration ? opts.expiration * 1000 : opts.expirationTtl ? t + opts.expirationTtl * 1000 : null;
      await db.batch([
        db.prepare('DELETE FROM oauth_kv WHERE expires_at <= ?').bind(t),
        db
          .prepare('INSERT OR REPLACE INTO oauth_kv (key, value, metadata, expires_at) VALUES (?, ?, ?, ?)')
          .bind(key, String(value), opts.metadata === undefined ? null : JSON.stringify(opts.metadata), exp),
      ]);
    },
    async delete(key: string): Promise<void> {
      await db.prepare('DELETE FROM oauth_kv WHERE key = ?').bind(key).run();
    },
    async list(opts: ListOptions = {}): Promise<KvListResult> {
      const prefix = opts.prefix ?? '';
      const limit = Math.min(Math.max(opts.limit ?? 1000, 1), 1000);
      const after = opts.cursor ?? '';
      const rows = await db
        .prepare(
          `SELECT key, metadata, expires_at FROM oauth_kv WHERE key >= ? AND key < ? AND key > ? AND ${live} ORDER BY key LIMIT ?`,
        )
        .bind(prefix, `${prefix}￿`, after, now(), limit + 1)
        .all<{ key: string; metadata: string | null; expires_at: number | null }>();
      const page = rows.results.slice(0, limit);
      const keys = page.map((r) => ({
        name: r.key,
        ...(r.expires_at ? { expiration: Math.floor(r.expires_at / 1000) } : {}),
        ...(r.metadata !== null ? { metadata: JSON.parse(r.metadata) } : {}),
      }));
      const more = rows.results.length > limit;
      return more ? { keys, list_complete: false, cursor: page[page.length - 1].key } : { keys, list_complete: true };
    },
  };
}
export type D1Kv = ReturnType<typeof d1Kv>;
