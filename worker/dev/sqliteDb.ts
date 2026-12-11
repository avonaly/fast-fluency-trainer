// A D1-shaped wrapper over Node's built-in SQLite, for tests and the local
// dev server. Applies the same migration files as production, in order.
import { readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import type { Db, Stmt } from '../src/handler';

export function sqliteDb(path = ':memory:'): Db & { raw: DatabaseSync } {
  const raw = new DatabaseSync(path);
  const dir = new URL('../migrations/', import.meta.url);
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.sql')).sort()) raw.exec(readFileSync(new URL(f, dir), 'utf8'));
  const stmt = (sql: string, args: unknown[] = []): Stmt & { exec(): unknown } => ({
    bind: (...v: unknown[]) => stmt(sql, v),
    first: async <T>() => (raw.prepare(sql).get(...(args as never[])) as T | undefined) ?? null,
    all: async <T>() => ({ results: raw.prepare(sql).all(...(args as never[])) as T[] }),
    run: async () => raw.prepare(sql).run(...(args as never[])),
    exec: () => raw.prepare(sql).run(...(args as never[])),
  });
  return {
    raw,
    prepare: (sql) => stmt(sql),
    async batch(stmts) {
      raw.exec('BEGIN');
      try {
        const out = stmts.map((s) => (s as ReturnType<typeof stmt>).exec());
        raw.exec('COMMIT');
        return out;
      } catch (e) {
        raw.exec('ROLLBACK');
        throw e;
      }
    },
  };
}
