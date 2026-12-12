import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createPool } from './db.ts';
import { loadConfig } from './config.ts';

/** Миграции по порядку, каждая в транзакции, с учётом применённых. */
export async function migrate(url: string) {
  const pool = createPool(url);
  try {
    await pool.query('CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())');
    const dir = fileURLToPath(new URL('../migrations/', import.meta.url));
    const done = new Set((await pool.query('SELECT name FROM schema_migrations')).rows.map((r) => r.name));
    for (const f of readdirSync(dir).filter((x) => x.endsWith('.sql')).sort()) {
      if (done.has(f)) continue;
      const sql = readFileSync(dir + f, 'utf8');
      const c = await pool.connect();
      try {
        await c.query('BEGIN');
        await c.query(sql);
        await c.query('INSERT INTO schema_migrations(name) VALUES ($1)', [f]);
        await c.query('COMMIT');
        console.log(`[migrate] applied ${f}`);
      } catch (e) {
        await c.query('ROLLBACK');
        throw e;
      } finally {
        c.release();
      }
    }
  } finally {
    await pool.end();
  }
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith('migrate.ts')) {
  migrate(loadConfig().databaseUrl).then(
    () => console.log('[migrate] ok'),
    (e) => {
      console.error(e);
      process.exit(1);
    },
  );
}
