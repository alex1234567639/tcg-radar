import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { Client, type Pool } from 'pg';
import { createPool } from '../../src/db/pool.ts';

/** Server on which throwaway databases are created. Database tests are skipped when it is not set. */
export const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL ?? null;

export interface TestDatabase {
  url: string;
  pool: Pool;
  drop: () => Promise<void>;
}

/** A new empty database with db/schema.sql loaded. */
export async function createTestDatabase(): Promise<TestDatabase> {
  if (!TEST_DATABASE_URL) throw new Error('TEST_DATABASE_URL is not set');
  const name = `tcg_test_${randomBytes(6).toString('hex')}`;
  const run = async (sql: string): Promise<void> => {
    const client = new Client({ connectionString: TEST_DATABASE_URL });
    await client.connect();
    try { await client.query(sql); } finally { await client.end(); }
  };
  await run(`CREATE DATABASE ${name}`);
  const url = Object.assign(new URL(TEST_DATABASE_URL), { pathname: `/${name}` }).href;
  const pool = createPool(url);
  await pool.query(await readFile(new URL('../../db/schema.sql', import.meta.url), 'utf8'));
  return {
    url,
    pool,
    drop: async () => {
      await pool.end();
      await run(`DROP DATABASE ${name} WITH (FORCE)`);
    },
  };
}
