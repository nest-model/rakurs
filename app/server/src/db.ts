import pg from 'pg';

export type Db = pg.Pool;
export type Tx = pg.PoolClient;

export function createPool(url: string) {
  const pool = new pg.Pool({ connectionString: url, max: 10 });
  pool.on('error', (e) => console.error('[db] pool error', e.message));
  return pool;
}

/** Транзакция с повтором при сериализационных/дедлок-конфликтах. */
export async function tx<T>(pool: Db, fn: (c: Tx) => Promise<T>, retries = 3): Promise<T> {
  for (let i = 0; ; i++) {
    const c = await pool.connect();
    try {
      await c.query('BEGIN');
      const r = await fn(c);
      await c.query('COMMIT');
      return r;
    } catch (e) {
      await c.query('ROLLBACK').catch(() => undefined);
      const code = (e as { code?: string }).code;
      if ((code === '40001' || code === '40P01') && i < retries) continue;
      throw e;
    } finally {
      c.release();
    }
  }
}
