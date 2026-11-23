// Runs in every test worker before the test file: load the repository-root .env,
// then point DATABASE_URL at the separate TEST database (see test-database.ts).
import { config } from 'dotenv';
import { testDatabaseUrl } from './test-database';

config({ path: '../../.env', quiet: true });
process.env['DATABASE_URL'] = testDatabaseUrl(process.env['DATABASE_URL']);
