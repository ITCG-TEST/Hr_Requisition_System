/**
 * S1A — SharePoint adds its properties to Office files; the content fingerprint ignores
 * them and still finds any change to the content (made-up files; test database).
 */
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import type { ImportBatch } from '@hr/shared';
import { checkFingerprints } from '../../src/storage/check-fingerprints';
import { moveDocuments } from '../../src/storage/move-documents';
import { documentFingerprint, sameDocument } from '../../src/storage/office-files';
import type { FileStorage } from '../../src/storage/storage';
import { buildTestApp, testPrisma as prisma, testStorage, testStorageRoot } from '../http/helpers';
import { COMPANY_HEADERS, makeXlsx } from '../imports/make-xlsx';

const whole = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
const original = () =>
  makeXlsx({ Data: [COMPANY_HEADERS, COMPANY_HEADERS.map((_, i) => `cell ${i}`)] });

/** What SharePoint did to the company's files (seen on itcgapps, 2026-12-04). */
function asSharePointStoresIt(file: Uint8Array): Buffer {
  const parts = unzipSync(file);
  const add = (xml: string, before: string, extra: string) =>
    strToU8(xml.replace(before, extra + before));
  const text = (name: string) => strFromU8(parts[name]!);
  parts['customXml/item1.xml'] = strToU8('<?xml version="1.0"?><b:Sources/>');
  parts['customXml/itemProps1.xml'] = strToU8('<?xml version="1.0"?><ds:datastoreItem/>');
  parts['customXml/_rels/item1.xml.rels'] = strToU8('<?xml version="1.0"?><Relationships/>');
  parts['docProps/custom.xml'] = strToU8(
    '<?xml version="1.0"?><Properties>ContentTypeId</Properties>',
  );
  parts['[trash]/0000.dat'] = new Uint8Array([1, 2, 3]);
  parts['_rels/.rels'] = add(
    text('_rels/.rels'),
    '</Relationships>',
    '<Relationship Target="docProps/custom.xml" Id="rId9" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/custom-properties"/>',
  );
  parts['xl/_rels/workbook.xml.rels'] = add(
    text('xl/_rels/workbook.xml.rels'),
    '</Relationships>',
    '<Relationship Id="rId99" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/customXml" Target="../customXml/item1.xml"/>',
  );
  parts['[Content_Types].xml'] = add(
    text('[Content_Types].xml'),
    '</Types>',
    '<Default Extension="dat" ContentType="application/octet-stream"/><Override PartName="/customXml/itemProps1.xml" ContentType="application/vnd.openxmlformats-officedocument.customXmlProperties+xml"/>',
  );
  return Buffer.from(zipSync(parts));
}
function edited(file: Uint8Array, name: string, change: (xml: string) => string) {
  const parts = unzipSync(file);
  parts[name] = strToU8(change(strFromU8(parts[name]!)));
  return Buffer.from(zipSync(parts));
}

describe('content fingerprint', () => {
  it('SharePoint’s properties do not change it; the whole-file fingerprint does change', () => {
    const file = original();
    const stored = asSharePointStoresIt(file);
    expect(whole(stored)).not.toBe(whole(file));
    expect(documentFingerprint(stored, 'a.xlsx')).toBe(documentFingerprint(file, 'a.xlsx'));
    expect(sameDocument(stored, 'a.xlsx', documentFingerprint(file, 'a.xlsx'))).toBe(true);
    // A record from before S1A has the whole-file fingerprint: still accepted as it was.
    expect(sameDocument(file, 'a.xlsx', whole(file))).toBe(true);
  });

  it('any change to the content is still found', () => {
    const file = original();
    const saved = documentFingerprint(file, 'a.xlsx');
    const sheet = Object.keys(unzipSync(file)).find((n) => n.startsWith('xl/worksheets/'))!;
    const cases = {
      'a cell': edited(asSharePointStoresIt(file), sheet, (x) => x.replace('cell 1', 'cell X')),
      'a relationship to something else': edited(
        asSharePointStoresIt(file),
        'xl/_rels/workbook.xml.rels',
        (x) =>
          x.replace(
            '</Relationships>',
            '<Relationship Id="rX" Type="http://x/oleObject" Target="https://example.com/x"/></Relationships>',
          ),
      ),
      'a content type of a sheet': edited(file, '[Content_Types].xml', (x) =>
        x.replace(
          '</Types>',
          '<Override PartName="/xl/workbook.xml" ContentType="text/plain"/></Types>',
        ),
      ),
    };
    for (const [what, changed] of Object.entries(cases)) {
      expect(sameDocument(changed, 'a.xlsx', saved), what).toBe(false);
    }
  });

  it('other files, and Office files that cannot be opened: the whole file', () => {
    const pdf = Buffer.from('%PDF-1.7 a resume');
    expect(documentFingerprint(pdf, 'cv.pdf')).toBe(whole(pdf));
    const broken = Buffer.from('not a zip at all');
    expect(documentFingerprint(broken, 'x.docx')).toBe(whole(broken));
  });
});

// ---------------------------------------------------------------------------
const { app } = buildTestApp();
async function upload(name: string) {
  const up = await request(app)
    .post('/api/v1/imports')
    .set('X-Dev-User', 'DEV-0002')
    .attach('file', original(), { filename: name });
  expect(up.status).toBe(201);
  const batch = up.body.data as ImportBatch;
  const doc = await prisma.document.findFirstOrThrow({ where: { importBatchId: batch.id } });
  return { batch, doc };
}
const download = (id: string) =>
  request(app).get(`/api/v1/imports/${id}/file`).set('X-Dev-User', 'DEV-0002');

describe('documents', () => {
  it('a new import keeps the content fingerprint and opens after SharePoint added its properties', async () => {
    const { batch, doc } = await upload('sp-props.xlsx');
    const content = await testStorage.read(doc.storageItemId);
    expect(doc.sha256).toBe(documentFingerprint(content, doc.storedFileName));
    const row = await prisma.importBatch.findUniqueOrThrow({ where: { id: batch.id } });
    expect(row.fileSha256).toBe(whole(content)); // "the same file again?" still works
    writeFileSync(join(testStorageRoot, doc.storageItemId), asSharePointStoresIt(content));
    expect((await download(batch.id)).status).toBe(200);
    // A changed cell is still refused.
    const sheet = Object.keys(unzipSync(content)).find((n) => n.startsWith('xl/worksheets/'))!;
    writeFileSync(
      join(testStorageRoot, doc.storageItemId),
      edited(content, sheet, (x) => x.replace('cell 1', 'cell X')),
    );
    expect((await download(batch.id)).status).toBe(409);
  });

  it('repair: a moved Office file gets the content fingerprint only when it matches the copy kept here', async () => {
    const { doc: a } = await upload('repair-a.xlsx');
    const { doc: b } = await upload('repair-b.xlsx');
    // As before S1A: whole-file fingerprints.
    for (const d of [a, b]) {
      await prisma.document.update({
        where: { id: d.id },
        data: { sha256: whole(await testStorage.read(d.storageItemId)) },
      });
    }
    // A SharePoint that adds its properties, like the real one.
    const files = new Map<string, Buffer>();
    const sharepoint: FileStorage = {
      provider: 'SHAREPOINT',
      async save(f) {
        const itemId = `sp-${files.size + 1}-${f.baseName}`;
        files.set(itemId, asSharePointStoresIt(f.content));
        return { itemId, fileName: `${f.baseName}.${f.extension}` };
      },
      async read(id) {
        const f = files.get(id);
        if (!f) throw new Error('missing');
        return f;
      },
      async remove(id) {
        files.delete(id);
      },
    };
    const moved = await moveDocuments(prisma, testStorage, sharepoint, { go: true });
    expect(moved.failed.filter((f) => [a.id, b.id].includes(f.id))).toEqual([]);
    // Moved now: already the content fingerprint (move-documents keeps it).
    const movedA = await prisma.document.findUniqueOrThrow({ where: { id: a.id } });
    expect(movedA.storageProvider).toBe('SHAREPOINT');
    expect(
      sameDocument(files.get(movedA.storageItemId)!, movedA.storedFileName, movedA.sha256),
    ).toBe(true);
    // Simulate a document moved before S1A: whole-file fingerprint of the upload again.
    const movedB = await prisma.document.findUniqueOrThrow({ where: { id: b.id } });
    const localB = await testStorage.read(`${movedB.storageFolder}/${movedB.storedFileName}`);
    await prisma.document.update({ where: { id: b.id }, data: { sha256: whole(localB) } });

    const listed = await checkFingerprints(prisma, sharepoint, testStorage, { go: false });
    expect(listed.repaired.map((r) => r.id)).toContain(b.id);
    expect((await prisma.document.findUniqueOrThrow({ where: { id: b.id } })).sha256).toBe(
      whole(localB),
    );
    const done = await checkFingerprints(prisma, sharepoint, testStorage, { go: true });
    expect(done.problems.filter((p) => [a.id, b.id].includes(p.id))).toEqual([]);
    const repairedB = await prisma.document.findUniqueOrThrow({ where: { id: b.id } });
    expect(repairedB.sha256).toBe(documentFingerprint(localB, repairedB.storedFileName));
    expect(
      await prisma.auditLog.count({
        where: { action: 'document.fingerprint_updated', entityId: b.id },
      }),
    ).toBe(1);

    // Content changed in SharePoint: reported, never repaired.
    const sheet = Object.keys(unzipSync(localB)).find((n) => n.startsWith('xl/worksheets/'))!;
    files.set(
      repairedB.storageItemId,
      asSharePointStoresIt(edited(localB, sheet, (x) => x.replace('cell 1', 'cell X'))),
    );
    await prisma.document.update({ where: { id: b.id }, data: { sha256: whole(localB) } });
    const after = await checkFingerprints(prisma, sharepoint, testStorage, { go: true });
    expect(after.problems.find((p) => p.id === b.id)?.reason).toBe(
      'the content in SharePoint differs from the upload',
    );
    expect((await prisma.document.findUniqueOrThrow({ where: { id: b.id } })).sha256).toBe(
      whole(localB),
    );

    // Both copies changed the same way: the copy kept here no longer proves anything.
    const both = edited(localB, sheet, (x) => x.replace('cell 2', 'cell Y'));
    writeFileSync(join(testStorageRoot, movedB.storageFolder, movedB.storedFileName), both);
    files.set(repairedB.storageItemId, asSharePointStoresIt(both));
    const tampered = await checkFingerprints(prisma, sharepoint, testStorage, { go: true });
    expect(tampered.problems.find((p) => p.id === b.id)?.reason).toBe(
      'the copy kept on this computer differs from the upload too',
    );
    expect((await prisma.document.findUniqueOrThrow({ where: { id: b.id } })).sha256).toBe(
      whole(localB),
    );
  });
});
