/**
 * Moves documents kept on this computer to SharePoint (S1), once, when switching.
 *
 * Without `go` it only lists what it would move. Each document on its own: the file is
 * checked against the fingerprint saved at upload, copied, and its record updated; if
 * the record cannot be updated the copy is removed again. Local files are left in place.
 */
import type { PrismaClient } from '../db/client';
import { documentFingerprint, sameDocument } from './office-files';
import type { FileStorage } from './storage';

export interface MoveReport {
  found: number;
  moved: number;
  failed: { id: string; file: string; reason: string }[];
}

export async function moveDocuments(
  prisma: PrismaClient,
  from: FileStorage,
  to: FileStorage,
  options: { go: boolean },
): Promise<MoveReport> {
  if (to.provider !== 'SHAREPOINT') throw new Error('The target must be SharePoint');
  const docs = await prisma.document.findMany({
    where: { storageProvider: 'LOCAL', deletedAt: null },
    orderBy: { uploadedAt: 'asc' },
  });
  const report: MoveReport = { found: docs.length, moved: 0, failed: [] };
  if (!options.go) return report;

  for (const doc of docs) {
    const file = `${doc.storageFolder}/${doc.storedFileName}`;
    try {
      const content = await from.read(doc.storageItemId);
      if (!sameDocument(content, doc.storedFileName, doc.sha256)) {
        throw new Error('the file on this computer differs from the one uploaded');
      }
      const dot = doc.storedFileName.lastIndexOf('.');
      const stored = await to.save({
        folder: doc.storageFolder,
        baseName: doc.storedFileName.slice(0, dot),
        extension: doc.storedFileName.slice(dot + 1),
        content,
      });
      try {
        await prisma.$transaction([
          prisma.document.update({
            where: { id: doc.id, storageProvider: 'LOCAL' },
            data: {
              storageProvider: 'SHAREPOINT',
              storageItemId: stored.itemId,
              storedFileName: stored.fileName,
              // SharePoint adds its properties to Office files: keep the content fingerprint.
              sha256: documentFingerprint(content, stored.fileName),
            },
          }),
          prisma.auditLog.create({
            data: {
              action: 'document.moved_to_sharepoint',
              entityType: 'document',
              entityId: doc.id,
              changes: { from: file, to: `${doc.storageFolder}/${stored.fileName}` },
              requestId: 'storage-move',
            },
          }),
        ]);
      } catch (err) {
        await to.remove(stored.itemId).catch(() => undefined);
        throw err;
      }
      report.moved += 1;
    } catch (err) {
      report.failed.push({
        id: doc.id,
        file,
        reason: err instanceof Error ? err.message : String(err),
      });
    }
  }
  return report;
}
