import { beforeAll, afterAll } from 'vitest';
import { migrate } from '../src/migrate.js';
import { pool } from '../src/db.js';

beforeAll(async () => {
  await migrate(() => {});
  const tables = (await pool.query(`SELECT tablename FROM pg_tables WHERE schemaname='public' AND tablename <> 'schema_migrations'`)).rows.map((r) => r.tablename);
  if (tables.length) await pool.query(`TRUNCATE ${tables.map((t) => `"${t}"`).join(',')} RESTART IDENTITY CASCADE`);
});

afterAll(async () => { await pool.end(); });
