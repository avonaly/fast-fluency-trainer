// An in-memory stand-in for a Workers KV namespace, for tests and the Node dev
// server. Covers what @cloudflare/workers-oauth-provider uses: get (text or
// json), put with expiration / expirationTtl / metadata, delete, and list by
// prefix (sorted, with limit and cursor). Expired entries are invisible. The
// clock is injectable. Unlike real KV it is strongly consistent.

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

interface Entry {
  value: string;
  metadata?: string; // JSON
  expiresAt?: number; // ms
}

export function memoryKv(now: () => number = () => Date.now()) {
  const store = new Map<string, Entry>();
  const live = (e: Entry | undefined): e is Entry => !!e && (e.expiresAt === undefined || e.expiresAt > now());
  return {
    async get(key: string, opts?: GetType): Promise<unknown> {
      const e = store.get(key);
      if (!live(e)) return null;
      const type = typeof opts === 'string' ? opts : opts?.type;
      return type === 'json' ? JSON.parse(e.value) : e.value;
    },
    async put(key: string, value: string, opts: PutOptions = {}): Promise<void> {
      const expiresAt = opts.expiration ? opts.expiration * 1000 : opts.expirationTtl ? now() + opts.expirationTtl * 1000 : undefined;
      store.set(key, {
        value: String(value),
        ...(opts.metadata !== undefined ? { metadata: JSON.stringify(opts.metadata) } : {}),
        ...(expiresAt !== undefined ? { expiresAt } : {}),
      });
    },
    async delete(key: string): Promise<void> {
      store.delete(key);
    },
    async list(opts: ListOptions = {}): Promise<KvListResult> {
      const prefix = opts.prefix ?? '';
      const limit = Math.min(Math.max(opts.limit ?? 1000, 1), 1000);
      const after = opts.cursor ?? '';
      const rows = [...store.entries()]
        .filter(([k, e]) => k.startsWith(prefix) && k > after && live(e))
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
      const page = rows.slice(0, limit);
      const keys = page.map(([name, e]) => ({
        name,
        ...(e.expiresAt !== undefined ? { expiration: Math.floor(e.expiresAt / 1000) } : {}),
        ...(e.metadata !== undefined ? { metadata: JSON.parse(e.metadata) } : {}),
      }));
      return rows.length > limit ? { keys, list_complete: false, cursor: page[page.length - 1][0] } : { keys, list_complete: true };
    },
  };
}
export type MemoryKv = ReturnType<typeof memoryKv>;
