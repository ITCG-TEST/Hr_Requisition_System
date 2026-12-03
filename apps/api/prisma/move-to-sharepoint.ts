/**
 * pnpm storage:move-to-sharepoint         lists the documents still on this computer
 * pnpm storage:move-to-sharepoint --go    moves them to SharePoint (see move-documents.ts)
 *
 * Needs the SharePoint settings in .env (STORAGE_PROVIDER may still be "local").
 */
import { config } from 'dotenv';
import { loadEnv } from '../src/config/env';
import { createPrismaClient } from '../src/db/client';
import { moveDocuments } from '../src/storage/move-documents';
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
  const where = await sharepoint.check();
  console.log(`[storage] SharePoint library “${where.library}”, folder “${where.folder}”`);
  const local = new LocalStorage(localStorageRoot(env.LOCAL_STORAGE_DIR));
  const report = await moveDocuments(prisma, local, sharepoint, { go });
  if (!go) {
    console.log(`[storage] ${report.found} documents are on this computer. Add --go to move them.`);
  } else {
    console.log(`[storage] Moved ${report.moved} of ${report.found}.`);
    for (const f of report.failed) console.log(`  not moved: ${f.file} — ${f.reason}`);
    if (report.failed.length) process.exitCode = 1;
  }
} catch (err) {
  console.error('[storage]', err instanceof Error ? err.message : err);
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
