// Loads the repository-root .env before any test runs (tests run with cwd = apps/api).
import { config } from 'dotenv';

config({ path: '../../.env', quiet: true });
