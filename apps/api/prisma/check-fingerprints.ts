/**
 * pnpm storage:check-fingerprints        checks every SharePoint document (S1A, D-037)
 * pnpm storage:check-fingerprints --go   also repairs those it can prove unchanged
 */
import { config } from 'dotenv';
import { loadEnv } from '../src/config/env';
import { createPrismaClient } from '../src/db/client';
import { checkFingerprints } from '../src/storage/check-fingerprints';
import { SharePointStorage } from '../src/storage/sharepoint';
import { LocalStorage, localStorageRoot } from '../src/storage/storage';

config({ path: '../../.env', quiet: true });
const env = loadEnv({ ...process.env, STORAGE_PROVIDER: 'sharepoint' });
const go = process.argv.includes('--go');
const prisma = createPrismaClient(env.DATABASE_URL);
try {
  const sharepoint = new SharePointStorage({
    tenantId: (env.SHAREPOINT_TENANT_ID ?? env.ENTRA_TENANT_ID)!,
    clientId: (env.SHAREPOINT_CLIENT_ID ?? env.GRAPH_CLIENT_ID)!,
    clientSecret: (env.SHAREPOINT_CLIENT_SECRET ?? env.GRAPH_CLIENT_SECRET)!,
    siteId: env.SHAREPOINT_SITE_ID!,
    driveId: env.SHAREPOINT_DRIVE_ID,
    rootFolder: env.SHAREPOINT_ROOT_FOLDER,
  });
  const local = new LocalStorage(localStorageRoot(env.LOCAL_STORAGE_DIR));
  const r = await checkFingerprints(prisma, sharepoint, local, { go });
  console.log(`[storage] ${r.checked} documents in SharePoint: ${r.ok} unchanged.`);
  for (const f of r.repaired) {
    console.log(`  ${go ? 'repaired' : 'can be repaired (add --go)'}: ${f.file}`);
  }
  for (const f of r.problems) console.log(`  problem: ${f.file} — ${f.reason}`);
  if (r.problems.length) process.exitCode = 1;
} catch (err) {
  console.error('[storage]', err instanceof Error ? err.message : err);
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
