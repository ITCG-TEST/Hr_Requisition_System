/**
 * pnpm users:local  — add/update the people in local-users.json (repository root).
 * See src/admin/local-users.ts. Copy local-users.example.json to start.
 */
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { config } from 'dotenv';
import { applyLocalUsers } from '../src/admin/local-users';
import { createPrismaClient } from '../src/db/client';

config({ path: '../../.env', quiet: true });

const file = resolve(process.argv[2] ?? '../../local-users.json');
if (!existsSync(file)) {
  console.error(
    `[users] ${file} not found.\n        Copy local-users.example.json to local-users.json and edit it.`,
  );
  process.exit(1);
}

const prisma = createPrismaClient();
try {
  const results = await applyLocalUsers(prisma, JSON.parse(readFileSync(file, 'utf8')));
  console.log('[users] Saved:');
  for (const r of results) {
    console.log(
      `  ${r.employeeCode.padEnd(12)} ${r.email.padEnd(32)} ${r.roles.join('+').padEnd(16)} manager: ${r.manager ?? '-'}`,
    );
  }
} catch (err) {
  console.error('[users] Nothing was saved:', err instanceof Error ? err.message : err);
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
