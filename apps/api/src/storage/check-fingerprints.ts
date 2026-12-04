/**
 * Checks every stored document against its fingerprint (S1A), and repairs documents
 * moved to SharePoint before D-037: SharePoint had added its properties to those Office
 * files, so the whole-file fingerprint no longer matched although the content did.
 *
 * A fingerprint is only replaced when the copy kept on this computer at the move still
 * has the original fingerprint AND has the same content as the SharePoint copy. Without
 * `go` it only reports. Every replacement is recorded.
 */
import type { PrismaClient } from '../db/client';
import { documentFingerprint, isOfficeFile, sameDocument } from './office-files';
import type { FileStorage } from './storage';

export interface FingerprintReport {
  checked: number;
  ok: number;
  repaired: { id: string; file: string }[];
  problems: { id: string; file: string; reason: string }[];
}

export async function checkFingerprints(
  prisma: PrismaClient,
  storage: FileStorage,
  /** Where the copies kept at the move are (the local folder). */
  originals: FileStorage | null,
  options: { go: boolean },
): Promise<FingerprintReport> {
  const docs = await prisma.document.findMany({
    where: { storageProvider: storage.provider, deletedAt: null },
    orderBy: { uploadedAt: 'asc' },
  });
  const report: FingerprintReport = { checked: docs.length, ok: 0, repaired: [], problems: [] };
  for (const doc of docs) {
    const file = `${doc.storageFolder}/${doc.storedFileName}`;
    const problem = (reason: string) => report.problems.push({ id: doc.id, file, reason });
    let content: Buffer;
    try {
      content = await storage.read(doc.storageItemId);
    } catch (err) {
      problem(`cannot be read (${err instanceof Error ? err.message : String(err)})`);
      continue;
    }
    if (sameDocument(content, doc.storedFileName, doc.sha256)) {
      report.ok += 1;
      continue;
    }
    if (!isOfficeFile(doc.storedFileName)) {
      problem('differs from the file that was uploaded');
      continue;
    }
    const moved = await prisma.auditLog.findFirst({
      where: { action: 'document.moved_to_sharepoint', entityId: doc.id },
      orderBy: { occurredAt: 'desc' },
    });
    const from = (moved?.changes as { from?: string } | null)?.from;
    if (!from || !originals) {
      problem('no copy from before SharePoint to compare with: upload it again');
      continue;
    }
    let original: Buffer;
    try {
      original = await originals.read(from);
    } catch {
      problem('the copy kept on this computer is missing: upload it again');
      continue;
    }
    if (!sameDocument(original, doc.storedFileName, doc.sha256)) {
      problem('the copy kept on this computer differs from the upload too');
      continue;
    }
    const fingerprint = documentFingerprint(content, doc.storedFileName);
    if (documentFingerprint(original, doc.storedFileName) !== fingerprint) {
      problem('the content in SharePoint differs from the upload');
      continue;
    }
    if (options.go) {
      await prisma.$transaction([
        prisma.document.update({
          where: { id: doc.id, sha256: doc.sha256 },
          data: { sha256: fingerprint },
        }),
        prisma.auditLog.create({
          data: {
            action: 'document.fingerprint_updated',
            entityType: 'document',
            entityId: doc.id,
            changes: {
              reason: 'SharePoint added its properties to this Office file; content unchanged',
              comparedWith: from,
            },
            requestId: 'storage-check',
          },
        }),
      ]);
    }
    report.repaired.push({ id: doc.id, file });
  }
  return report;
}
