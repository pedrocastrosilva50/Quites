import { readdirSync, readFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

export type Row = Record<string, any>;
export interface Q { q<T = Row>(sql: string, params?: unknown[]): Promise<T[]> }
export interface DB extends Q { kind: string; exec(sql: string): Promise<void>; tx<T>(fn: (t: Q) => Promise<T>): Promise<T>; close(): Promise<void> }

/**
 * Mesmo SQL em dois lugares: Postgres externo quando existe DATABASE_URL (publicação)
 * ou Postgres embutido (PGlite) numa pasta local, sem instalar nada (uso em casa e testes).
 */
export async function openDb(opts: { url?: string; dir?: string }): Promise<DB> {
  if (opts.url) {
    const { default: pg } = await import('pg');
    const pool = new pg.Pool({ connectionString: opts.url, max: 8, idleTimeoutMillis: 30000 });
    pool.on('error', () => {});
    return {
      kind: 'postgres',
      q: async (s, p) => (await pool.query(s, p as any[])).rows as any,
      exec: async (s) => { await pool.query(s); },
      tx: async (fn) => {
        const c = await pool.connect();
        try {
          await c.query('BEGIN');
          const r = await fn({ q: async (s, p) => (await c.query(s, p as any[])).rows as any });
          await c.query('COMMIT');
          return r;
        } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { c.release(); }
      },
      close: () => pool.end(),
    };
  }
  const { PGlite } = await import('@electric-sql/pglite');
  if (opts.dir) mkdirSync(opts.dir, { recursive: true });
  const lite = await PGlite.create(opts.dir);
  return {
    kind: 'pglite',
    q: async (s, p) => (await lite.query(s, p as any[])).rows as any,
    exec: async (s) => { await lite.exec(s); },
    tx: (fn) => lite.transaction((t) => fn({ q: async (s, p) => (await t.query(s, p as any[])).rows as any })) as any,
    close: () => lite.close(),
  };
}

export async function migrate(db: DB, dir: string): Promise<string[]> {
  await db.exec('CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, at timestamptz NOT NULL DEFAULT now())');
  const done = new Set((await db.q('SELECT name FROM schema_migrations')).map((r) => r.name));
  const ran: string[] = [];
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.sql')).sort()) {
    if (done.has(f)) continue;
    // DDL e registro no mesmo bloco: ou aplica tudo, ou nada.
    await db.exec(`BEGIN;\n${readFileSync(join(dir, f), 'utf8')}\nINSERT INTO schema_migrations(name) VALUES ('${f.replace(/'/g, '')}');\nCOMMIT;`);
    ran.push(f);
  }
  return ran;
}
