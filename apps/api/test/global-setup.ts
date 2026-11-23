/**
 * Runs ONCE before all test files: recreate the test database, apply every
 * migration and run the seed — exactly what a fresh installation does.
 */
import { execSync } from 'node:child_process';
import { config } from 'dotenv';
import pg from 'pg';
import { assertIsTestDatabase, testDatabaseUrl } from './test-database';

export default async function setup() {
  config({ path: '../../.env', quiet: true });
  const testUrl = testDatabaseUrl(process.env['DATABASE_URL']);
  const name = assertIsTestDatabase(testUrl);

  // Connect to the built-in "postgres" database to drop/create the test one.
  const adminUrl = new URL(testUrl);
  adminUrl.pathname = '/postgres';
  const admin = new pg.Client({ connectionString: adminUrl.toString() });
  await admin.connect();
  try {
    await admin.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    await admin.query(`CREATE DATABASE "${name}"`);
  } finally {
    await admin.end();
  }

  const env = { ...process.env, DATABASE_URL: testUrl, NODE_ENV: 'test' };
  execSync('pnpm exec prisma migrate deploy', { env, stdio: 'pipe' });
  execSync('pnpm exec tsx prisma/seed.ts', { env, stdio: 'pipe' });
}
