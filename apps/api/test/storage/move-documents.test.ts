/** S1 — moving documents from this computer to SharePoint (fake SharePoint; test database). */
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import type { ImportBatch } from '@hr/shared';
import { moveDocuments } from '../../src/storage/move-documents';
import type { FileStorage } from '../../src/storage/storage';
import { buildTestApp, testPrisma as prisma, testStorage, testStorageRoot } from '../http/helpers';
import { COMPANY_HEADERS, makeXlsx } from '../imports/make-xlsx';

const { app } = buildTestApp();

/** SharePoint in memory. */
function fakeSharePoint(): FileStorage & { files: Map<string, Buffer> } {
  const files = new Map<string, Buffer>();
  return {
    provider: 'SHAREPOINT',
    files,
    async save(f) {
      const itemId = `sp-${files.size + 1}`;
      files.set(itemId, f.content);
      return { itemId, fileName: `${f.baseName}.${f.extension}` };
    },
    async read(id) {
      return files.get(id)!;
    },
    async remove(id) {
      files.delete(id);
    },
  };
}
async function uploadedDocument(name: string) {
  const up = await request(app)
    .post('/api/v1/imports')
    .set('X-Dev-User', 'DEV-0002')
    .attach('file', makeXlsx({ S: [COMPANY_HEADERS, COMPANY_HEADERS.map(() => 'x')] }), {
      filename: name,
    });
  expect(up.status).toBe(201);
  return prisma.document.findFirstOrThrow({
    where: { importBatchId: (up.body.data as ImportBatch).id },
  });
}

describe('move to SharePoint', () => {
  it('lists without --go; with it copies, updates the record and records it', async () => {
    const doc = await uploadedDocument('move-me.xlsx');
    expect(doc.storageProvider).toBe('LOCAL');
    const target = fakeSharePoint();

    const listed = await moveDocuments(prisma, testStorage, target, { go: false });
    expect(listed.found).toBeGreaterThanOrEqual(1);
    expect(target.files.size).toBe(0);

    const report = await moveDocuments(prisma, testStorage, target, { go: true });
    expect(report.failed.find((f) => f.id === doc.id)).toBeUndefined();
    const moved = await prisma.document.findUniqueOrThrow({ where: { id: doc.id } });
    expect(moved.storageProvider).toBe('SHAREPOINT');
    expect(target.files.get(moved.storageItemId)).toEqual(
      await testStorage.read(doc.storageItemId),
    );
    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { action: 'document.moved_to_sharepoint', entityId: doc.id },
    });
    expect(audit.changes).toMatchObject({ from: `${doc.storageFolder}/${doc.storedFileName}` });

    // Nothing is moved twice.
    const again = await moveDocuments(prisma, testStorage, target, { go: true });
    expect(again.failed.find((f) => f.id === doc.id)).toBeUndefined();
    expect((await prisma.document.findUniqueOrThrow({ where: { id: doc.id } })).storageItemId).toBe(
      moved.storageItemId,
    );
  });

  it('a file that changed on this computer is not moved, and stays where it is', async () => {
    const doc = await uploadedDocument('changed.xlsx');
    writeFileSync(join(testStorageRoot, doc.storageItemId), 'not the uploaded file');
    const target = fakeSharePoint();
    const report = await moveDocuments(prisma, testStorage, target, { go: true });
    expect(report.failed.find((f) => f.id === doc.id)?.reason).toBe(
      'the file on this computer differs from the one uploaded',
    );
    expect(
      (await prisma.document.findUniqueOrThrow({ where: { id: doc.id } })).storageProvider,
    ).toBe('LOCAL');
    expect([...target.files.values()].some((c) => c.toString() === 'not the uploaded file')).toBe(
      false,
    );
  });

  it('refuses a target that is not SharePoint', async () => {
    await expect(moveDocuments(prisma, testStorage, testStorage, { go: true })).rejects.toThrow(
      'The target must be SharePoint',
    );
  });
});
