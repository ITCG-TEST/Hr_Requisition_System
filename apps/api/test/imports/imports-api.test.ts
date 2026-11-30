/** D2 — upload, columns, mapping and rows through the API (test database; made-up people). */
import { randomUUID } from 'node:crypto';
import { existsSync, readdirSync, writeFileSync } from 'node:fs';
import request from 'supertest';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { Request } from 'express';
import {
  IMPORT_ROW_FILTERS,
  type ImportBatch,
  type ImportCheckResult,
  type ImportColumns,
  type ImportRow,
  type Page,
} from '@hr/shared';
import { createImportService } from '../../src/imports/import-service';
import { buildTestApp, testPrisma as prisma, testStorage, testStorageRoot } from '../http/helpers';
import { COMPANY_HEADERS, makeXlsx, type TestCell } from './make-xlsx';

const { app } = buildTestApp();
const HR = 'DEV-0002';

const call = (method: 'get' | 'put', path: string, body?: object, code = HR) => {
  const r = request(app)[method](`/api/v1/imports${path}`).set('X-Dev-User', code);
  return body ? r.send(body) : r;
};
const upload = (content: Buffer, name = 'old data.xlsx', code = HR) =>
  request(app)
    .post('/api/v1/imports')
    .set('X-Dev-User', code)
    .attach('file', content, { filename: name });
async function uploaded(content: Buffer, name?: string): Promise<ImportBatch> {
  const res = await upload(content, name);
  expect(res.status).toBe(201);
  return res.body.data;
}
const auditOf = (res: request.Response) =>
  prisma.auditLog.findMany({ where: { requestId: String(res.headers['x-request-id']) } });

let n = 0;
/** A different phone for every row, so rows do not match each other by accident. */
const phone = () => `95${String(40_000_000 + ++n)}`;
/** A row of the company's file; only the given columns are filled. */
function row(values: Partial<Record<string, TestCell>>): TestCell[] {
  const filled: Record<string, TestCell> = { 'Candidate Name': 'Made Up', Phone: phone() };
  return COMPANY_HEADERS.map((h) => (h in values ? values[h]! : (filled[h] ?? null)));
}
const companyFile = (rows: TestCell[][], title: (TestCell[] | null)[] = []) =>
  makeXlsx({ Candidates: [...title, COMPANY_HEADERS, ...rows] });

async function suggested(batch: ImportBatch) {
  const res = await call('get', `/${batch.id}/columns`);
  expect(res.status).toBe(200);
  const data = res.body.data as ImportColumns;
  return {
    data,
    body: {
      version: batch.version,
      sheet: data.sheet,
      headerRow: data.headerRow,
      columns: Object.fromEntries(
        data.columns.flatMap((c) => (c.suggested ? [[String(c.index), c.suggested]] : [])),
      ),
    },
  };
}
async function check(batch: ImportBatch, extra: object = {}): Promise<ImportCheckResult> {
  const { body } = await suggested(batch);
  const res = await call('put', `/${batch.id}/mapping`, { ...body, ...extra });
  expect(res.status).toBe(200);
  return res.body.data;
}
const rows = async (id: string, filter = 'all') =>
  (await call('get', `/${id}/rows?pageSize=100&filter=${filter}`)).body.data as Page<ImportRow>;

let sourceId: string;
let hrId: string;
beforeAll(async () => {
  sourceId = (await prisma.candidateSource.findUniqueOrThrow({ where: { code: 'LINKEDIN' } })).id;
  hrId = (await prisma.user.findUniqueOrThrow({ where: { employeeCode: HR } })).id;
});

// ---------------------------------------------------------------------------
describe('who may', () => {
  it.each(['DEV-0004', 'DEV-0003', 'DEV-0001', 'DEV-0007'])(
    '%s gets 403 on everything, audited; nothing is stored',
    async (code) => {
      const batch = await uploaded(companyFile([row({})]));
      const before = await prisma.importBatch.count();
      const files = readdirSync(`${testStorageRoot}/Imports`).length;
      for (const r of [
        upload(companyFile([row({})]), 'x.xlsx', code),
        call('get', `/${batch.id}`, undefined, code),
        call('get', `/${batch.id}/columns`, undefined, code),
        call('get', `/${batch.id}/rows`, undefined, code),
        call('put', `/${batch.id}/mapping`, { version: 1 }, code),
      ]) {
        const res = await r;
        expect(res.status).toBe(403);
        expect((await auditOf(res)).map((a) => a.outcome)).toContain('DENIED');
        expect(JSON.stringify(res.body)).not.toContain('Made Up');
      }
      expect(await prisma.importBatch.count()).toBe(before);
      expect(readdirSync(`${testStorageRoot}/Imports`)).toHaveLength(files);
    },
  );

  it('import.manage without the right to see salaries is not enough', async () => {
    const role = await prisma.role.create({ data: { code: 'T_D2', name: 'Test importer' } });
    const p = await prisma.permission.findUniqueOrThrow({ where: { code: 'import.manage' } });
    await prisma.rolePermission.create({ data: { roleId: role.id, permissionId: p.id } });
    const u = await prisma.user.create({
      data: { employeeCode: 'T-D2', fullName: 'Importer', email: 't.d2@example.com' },
    });
    await prisma.userRole.create({ data: { userId: u.id, roleId: role.id } });
    expect((await upload(companyFile([row({})]), 'x.xlsx', 'T-D2')).status).toBe(403);
  });

  it('seeing salaries without import.manage is not enough either', async () => {
    const role = await prisma.role.create({ data: { code: 'T_D2B', name: 'Test salaries' } });
    const p = await prisma.permission.findUniqueOrThrow({
      where: { code: 'candidate.view_confidential' },
    });
    await prisma.rolePermission.create({ data: { roleId: role.id, permissionId: p.id } });
    const u = await prisma.user.create({
      data: { employeeCode: 'T-D2B', fullName: 'Salaries', email: 't.d2b@example.com' },
    });
    await prisma.userRole.create({ data: { userId: u.id, roleId: role.id } });
    expect((await upload(companyFile([row({})]), 'x.xlsx', 'T-D2B')).status).toBe(403);
  });

  it('needs sign-in; unknown imports are 404', async () => {
    expect((await request(app).get(`/api/v1/imports/${randomUUID()}`)).status).toBe(401);
    for (const path of [`/${randomUUID()}`, '/abc', `/${randomUUID()}/rows`, `/abc/columns`]) {
      expect((await call('get', path)).status).toBe(404);
    }
    const mapping = { version: 1, sheet: 'x', headerRow: 1, columns: { 0: 'fullName' } };
    expect((await call('put', `/${randomUUID()}/mapping`, mapping)).status).toBe(404);
  });
});

// ---------------------------------------------------------------------------
describe('upload', () => {
  it('stores the file exactly, privately and under a safe name; audited; nothing is imported', async () => {
    const people = await prisma.candidate.count();
    const content = companyFile([row({})]);
    const res = await upload(content, 'Old Data (final) é.xlsx');
    expect(res.status).toBe(201);
    const batch = res.body.data as ImportBatch;
    expect(batch).toMatchObject({
      status: 'UPLOADED',
      fileName: 'Old Data (final) é.xlsx',
      uploadedBy: 'Dev HR',
      sizeBytes: content.length,
      totalRows: 0,
      sameFileAs: [],
    });
    const doc = await prisma.document.findFirstOrThrow({ where: { importBatchId: batch.id } });
    expect(doc.documentType).toBe('IMPORT_FILE');
    expect(doc.storedFileName).toMatch(/^import_\d{8}_olddatafinale\.xlsx$/);
    expect(existsSync(`${testStorageRoot}/${doc.storageItemId}`)).toBe(true);
    const audit = await auditOf(res);
    expect(audit.map((a) => a.action)).toEqual(['import.uploaded']);
    expect(JSON.stringify(audit)).not.toContain('Made Up');
    expect(await prisma.candidate.count()).toBe(people);
    expect(await prisma.importRecord.count({ where: { batchId: batch.id } })).toBe(0);
  });

  it('if saving fails, the stored file is removed again', async () => {
    const count = () =>
      readdirSync(`${testStorageRoot}/Imports`).flatMap((f) =>
        readdirSync(`${testStorageRoot}/Imports/${f}`),
      ).length;
    const before = count();
    const spy = vi.spyOn(prisma, '$transaction').mockRejectedValueOnce(new Error('database down'));
    try {
      expect((await upload(companyFile([row({})]))).status).toBe(500);
    } finally {
      spy.mockRestore();
    }
    expect(count()).toBe(before);
  });

  it('warns when the same file was uploaded before', async () => {
    const content = companyFile([row({})]);
    const first = await uploaded(content, 'a.xlsx');
    const second = await uploaded(content, 'b.xlsx');
    expect(second.sameFileAs).toEqual([
      expect.objectContaining({ id: first.id, fileName: 'a.xlsx', uploadedBy: 'Dev HR' }),
    ]);
  });

  it.each([
    ['macros', makeXlsx({ D: [['x']] }, { 'xl/vbaProject.bin': new Uint8Array(5) }), 'a.xlsx'],
    ['a PDF', Buffer.from('%PDF-1.7'), 'a.pdf'],
    ['a PDF called xlsx', Buffer.from('%PDF-1.7'), 'a.xlsx'],
    ['an empty file', Buffer.alloc(0), 'a.csv'],
  ])('refuses %s with a clear message; nothing is stored', async (_label, content, name) => {
    const before = await prisma.importBatch.count();
    const res = await upload(content, name);
    expect(res.status).toBe(400);
    expect(res.body.error.details[0].path).toBe('file');
    expect(await prisma.importBatch.count()).toBe(before);
  });

  it('refuses a file over the limit, no file, or two files', async () => {
    const setting = { key: 'import.max_upload_mb' };
    await prisma.systemSetting.update({ where: setting, data: { value: 1 } });
    try {
      expect((await upload(Buffer.alloc(1024 * 1024 + 1, 'a'), 'a.csv')).status).toBe(413);
    } finally {
      await prisma.systemSetting.update({ where: setting, data: { value: 10 } });
    }
    const post = () => request(app).post('/api/v1/imports').set('X-Dev-User', HR);
    expect((await post()).status).toBe(400);
    expect(
      (
        await post()
          .attach('file', Buffer.from('a'), 'a.csv')
          .attach('file', Buffer.from('b'), 'b.csv')
      ).status,
    ).toBe(400);
  });
});

// ---------------------------------------------------------------------------
describe('columns', () => {
  it('finds the headings under a title and suggests all 35 columns', async () => {
    const batch = await uploaded(companyFile([row({ Source: 'LinkedIn' })], [['ITCG data'], null]));
    const { data } = await suggested(batch);
    expect(data).toMatchObject({ sheet: 'Candidates', headerRow: 3 });
    expect(data.columns).toHaveLength(35);
    expect(data.columns.every((c) => c.suggested !== null)).toBe(true);
    expect(data.columns[2]).toMatchObject({ letter: 'C', header: 'Source', samples: ['LinkedIn'] });
    expect(data.columns[34]!.letter).toBe('AI');
    expect(data.firstRows.find((r) => r.row === 1)!.cells[0]).toBe('ITCG data');
  });

  it('another sheet or heading row can be chosen; an unknown sheet is refused', async () => {
    const batch = await uploaded(
      makeXlsx({ Notes: [['private']], People: [['x'], ['Name', 'Mobile'], ['A', phone()]] }),
    );
    const other = await call('get', `/${batch.id}/columns?sheet=Notes&headerRow=1`);
    expect(other.body.data).toMatchObject({ sheet: 'Notes', headerRow: 1 });
    expect(other.body.data.sheets.map((s: { name: string }) => s.name)).toEqual([
      'Notes',
      'People',
    ]);
    expect((await call('get', `/${batch.id}/columns?sheet=Nope`)).status).toBe(400);
    expect((await call('get', `/${batch.id}/columns?headerRow=0`)).status).toBe(400);
  });

  it('a file changed behind the system’s back is refused and reported', async () => {
    const batch = await uploaded(companyFile([row({})]));
    const doc = await prisma.document.findFirstOrThrow({ where: { importBatchId: batch.id } });
    writeFileSync(`${testStorageRoot}/${doc.storageItemId}`, 'changed');
    const res = await call('get', `/${batch.id}/columns`);
    expect(res.status).toBe(409);
    expect((await auditOf(res)).map((a) => a.action)).toContain('import.file_tampered');
  });
});

// ---------------------------------------------------------------------------
describe('checking the rows', () => {
  it('counts, keeps the original by position, and creates no candidate', async () => {
    const people = await prisma.candidate.count();
    const batch = await uploaded(
      companyFile([
        row({
          Date: { date: '2024-11-25' },
          Source: 'linkedin',
          'Current Salary': 20000,
          Remarks: null,
          'Final Decision': 'Joined',
        }),
        row({ 'Candidate Name': null }),
        COMPANY_HEADERS.map(() => null),
        row({ 'Current Salary': 600000 }),
        row({ Source: 'Job fair' }),
      ]),
    );
    const result = await check(batch);
    expect(result.batch).toMatchObject({
      status: 'VALIDATED',
      version: 2,
      sheet: 'Candidates',
      headerRow: 1,
      totalRows: 4, // the empty row does not count
      validRows: 2,
      errorRows: 2,
    });
    expect(result.reviewRows).toBe(1);
    expect(result.unknownWords).toEqual([{ field: 'source', word: 'Job fair', rows: 1 }]);
    // Kept with the import, for the screen to show again later.
    const reopened = (await call('get', `/${batch.id}`)).body.data as ImportBatch;
    expect(reopened.mapping).toMatchObject({
      sheet: 'Candidates',
      headerRow: 1,
      salaryPeriod: 'MONTH',
      unknownWords: [{ field: 'source', word: 'Job fair', rows: 1 }],
    });
    const options = (await call('get', '/options')).body.data;
    expect(options.source.map((o: { label: string }) => o.label)).toContain('LinkedIn');
    expect(options.finalDecision.map((o: { value: string }) => o.value)).toContain('NOT_RECORDED');
    expect(result.options.source.map((o) => o.label)).toContain('WhatsApp');
    expect(result.options.source.map((o) => o.label)).not.toContain('Not recorded (old data)');

    const all = await rows(batch.id);
    expect(all.items.map((r) => r.rowNumber)).toEqual([2, 3, 5, 6]);
    expect(all.items[0]!.mapped).toMatchObject({
      receivedDate: '2024-11-25',
      sourceId,
      currentSalary: 20000,
      salaryPeriod: 'MONTH',
      finalDecision: 'JOINED',
    });
    expect((await rows(batch.id, 'errors')).items.map((r) => r.rowNumber)).toEqual([3, 6]);
    expect((await rows(batch.id, 'valid')).items.map((r) => r.rowNumber)).toEqual([2, 5]);
    expect((await rows(batch.id, 'review')).items.map((r) => r.rowNumber)).toEqual([5]);
    expect(await prisma.candidate.count()).toBe(people);
    const saved = await prisma.importRecord.findMany({ where: { batchId: batch.id } });
    expect(saved.every((r) => r.verificationStatus === 'PENDING' && !r.resultingCandidateId)).toBe(
      true,
    );
  });

  it('columns with the same heading are all kept', async () => {
    const cells = row({});
    for (const [i, text] of [
      [22, 'first'],
      [26, 'second'],
      [30, 'third'],
    ] as const) {
      cells[i] = text;
    }
    const batch = await uploaded(companyFile([cells]));
    await check(batch);
    const [r] = (await rows(batch.id)).items;
    expect(r!.source.filter((c) => c.header === 'Remarks')).toEqual([
      { column: 'W', header: 'Remarks', value: 'first' },
      { column: 'AA', header: 'Remarks', value: 'second' },
      { column: 'AE', header: 'Remarks', value: 'third' },
    ]);
    expect(r!.mapped.interviews.map((i) => i.remarks)).toEqual(['first', 'second', 'third']);
  });

  it('a column that is not chosen stays in the original row only', async () => {
    const batch = await uploaded(companyFile([row({ Qualification: 'MBA' })]));
    const { body } = await suggested(batch);
    const { 12: _qualification, ...columns } = body.columns as Record<string, string>;
    expect(_qualification).toBe('qualification');
    await call('put', `/${batch.id}/mapping`, { ...body, columns });
    const [r] = (await rows(batch.id)).items;
    expect(r!.mapped.qualification).toBeNull();
    expect(r!.source).toContainEqual({ column: 'M', header: 'Qualification', value: 'MBA' });
  });

  it('checking again replaces the earlier check', async () => {
    const batch = await uploaded(companyFile([row({ Source: 'Job fair' }), row({})]));
    const first = await check(batch);
    expect(first.batch.errorRows).toBe(1);
    const second = await check(first.batch, {
      words: { source: { 'JOB fair': sourceId } },
    });
    expect(second.batch).toMatchObject({ totalRows: 2, errorRows: 0, version: 3 });
    expect(second.unknownWords).toEqual([]);
    const all = (await rows(batch.id)).items;
    expect(all).toHaveLength(2);
    expect(all[0]!.mapped.sourceId).toBe(sourceId);
  });

  it('remembers HR’s choice for a word in later files', async () => {
    const word = `Fair ${randomUUID().slice(0, 6)}`;
    const first = await uploaded(companyFile([row({ Source: word })]));
    await check(first, { words: { source: { [word]: sourceId } } });
    const second = await uploaded(companyFile([row({ Source: word.toUpperCase() }), row({})]));
    const result = await check(second);
    expect(result.unknownWords).toEqual([
      { field: 'source', word: word.toUpperCase(), rows: 1, remembered: sourceId },
    ]);
    expect(result.batch.errorRows).toBe(1); // only suggested: HR still confirms
  });

  it('rows: pages and filters are checked', async () => {
    const batch = await uploaded(companyFile([row({})]));
    await check(batch);
    for (const query of ['pageSize=101', 'pageSize=0', 'page=0', 'filter=deleted']) {
      expect((await call('get', `/${batch.id}/rows?${query}`)).status, query).toBe(400);
    }
    expect((await call('get', `/${batch.id}/rows?page=2`)).body.data).toMatchObject({
      items: [],
      total: 1,
    });
  });

  it('CSV works the same', async () => {
    const batch = await uploaded(
      Buffer.from(`Name;Mobile;Date\nMade Up;${phone()};25-11-2024\nOther;abc;x`),
      'old.csv',
    );
    const result = await check(batch);
    expect(result.batch).toMatchObject({ totalRows: 2, validRows: 1, errorRows: 1 });
    expect((await rows(batch.id)).items[0]!.mapped.receivedDate).toBe('2024-11-25');
  });

  it.each([
    ['no name column', { columns: { 4: 'phone' } }],
    ['one field twice', { columns: { 1: 'fullName', 2: 'fullName' } }],
    ['an unknown field', { columns: { 1: 'fullName', 2: 'salaryOfBoss' } }],
    ['an unknown sheet', { sheet: 'Nope' }],
    ['headings on the last row', { headerRow: 2 }],
    ['a strange period', { salaryPeriod: 'WEEK' }],
    ['no version', { version: undefined }],
  ])('refuses %s', async (_label, change) => {
    const batch = await uploaded(companyFile([row({})]));
    const { body } = await suggested(batch);
    const res = await call('put', `/${batch.id}/mapping`, { ...body, ...change });
    expect(res.status).toBe(400);
    expect((await prisma.importBatch.findUniqueOrThrow({ where: { id: batch.id } })).version).toBe(
      1,
    );
  });

  it('too many rows are refused', async () => {
    const setting = { key: 'import.max_rows' };
    await prisma.systemSetting.update({ where: setting, data: { value: 2 } });
    try {
      const batch = await uploaded(companyFile([row({}), row({}), row({})]));
      const { body } = await suggested(batch);
      const res = await call('put', `/${batch.id}/mapping`, body);
      expect(res.status).toBe(400);
      expect(res.body.error.details[0].message).toContain('at most 2');
    } finally {
      await prisma.systemSetting.update({ where: setting, data: { value: 5000 } });
    }
  });

  it.each(['IMPORTED', 'CANCELLED'] as const)(
    'a finished import (%s) cannot change',
    async (status) => {
      const batch = await uploaded(companyFile([row({})]));
      const { batch: checked } = await check(batch);
      await prisma.importBatch.update({
        where: { id: batch.id },
        data:
          status === 'IMPORTED'
            ? { status, confirmedById: hrId, confirmedAt: new Date() }
            : { status },
      });
      const { body } = await suggested(checked);
      const res = await call('put', `/${batch.id}/mapping`, body);
      expect(res.status).toBe(409);
      expect(res.body.error.message).toContain('finished');
      expect((await rows(batch.id)).total).toBe(1);
    },
  );

  it('an old screen is refused; two HR users at once: exactly one wins, with one set of rows', async () => {
    const batch = await uploaded(companyFile([row({}), row({})]));
    const { body } = await suggested(batch);
    expect((await call('put', `/${batch.id}/mapping`, { ...body, version: 7 })).status).toBe(409);
    const { pending } = await prisma.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT 1 FROM import_batches WHERE id = ${batch.id}::uuid FOR UPDATE`;
        const started = [1, 2].map(() => call('put', `/${batch.id}/mapping`, body).then());
        for (let waiting = 0; waiting < 2;) {
          await new Promise((done) => setTimeout(done, 50));
          const [r] = await tx.$queryRaw<{ n: number }[]>`
            SELECT count(*)::int AS n FROM pg_locks WHERE NOT granted`;
          waiting = r?.n ?? 0;
        }
        return { pending: started };
      },
      { timeout: 30_000 },
    );
    expect((await Promise.all(pending)).map((r) => r.status).sort()).toEqual([200, 409]);
    expect((await rows(batch.id)).total).toBe(2);
  });

  it('a text that looks like an attack is only text', async () => {
    const nasty = `'); DROP TABLE candidates;-- <script>alert(1)</script> =cmd|' /C calc'!A0`;
    const batch = await uploaded(companyFile([row({ 'Candidate Name': nasty })]));
    await check(batch);
    expect((await rows(batch.id)).items[0]!.mapped.fullName).toBe(nasty);
    expect(await prisma.candidate.count()).toBeGreaterThanOrEqual(0);
  });
});

// ---------------------------------------------------------------------------
describe('possible duplicates', () => {
  it('finds candidates, referrals and other rows by phone (any format) or email', async () => {
    const [p1, p2, p3, p4] = [phone(), phone(), phone(), phone()];
    const mail = `${randomUUID().slice(0, 8)}@example.com`;
    await prisma.candidate.create({
      data: {
        candidateNo: `CAN-D2-${randomUUID().slice(0, 6)}`,
        fullName: 'Existing',
        phoneNormalized: `91${p1}`,
        sourceId,
        receivedDate: new Date('2026-01-01'),
        createdById: hrId,
      },
    });
    const employee = await prisma.user.findUniqueOrThrow({ where: { employeeCode: 'DEV-0004' } });
    const referral = {
      category: 'GENERAL' as const,
      referrerId: employee.id,
      candidateName: 'Referred',
      consentGiven: true,
      consentText: 'x',
      consentTextVersion: 'v1',
      consentAt: new Date(),
      skills: [],
    };
    await prisma.referral.createMany({
      data: [
        { ...referral, referralNo: `D2-${randomUUID().slice(0, 8)}`, emailNormalized: mail },
        {
          ...referral,
          referralNo: `D2-${randomUUID().slice(0, 8)}`,
          phoneNormalized: `91${p4}`,
          status: 'REJECTED',
        },
      ],
    });
    const batch = await uploaded(
      companyFile([
        row({ Phone: `+91 ${p1}` }), // 2: a candidate
        row({ Email: mail.toUpperCase() }), // 3: a referral
        row({ Phone: p2 }), // 4: same as row 5
        row({ Phone: Number(p2) }), // 5
        row({ Phone: p3 }), // 6: nobody
        row({ Phone: p4 }), // 7: only a rejected referral
        row({ Phone: null, Email: null }), // 8: nothing to compare
        row({ Phone: null, Email: null }), // 9
      ]),
    );
    const result = await check(batch);
    expect(result.batch.duplicateRows).toBe(4);
    const all = (await rows(batch.id)).items;
    expect(all.filter((r) => r.possibleDuplicate).map((r) => r.rowNumber)).toEqual([2, 3, 4, 5]);
    expect((await rows(batch.id, 'duplicates')).items.map((r) => r.rowNumber)).toEqual([
      2, 3, 4, 5,
    ]);
  });

  it('a row of another file counts, until that file is cancelled', async () => {
    const same = phone();
    const first = await uploaded(companyFile([row({ Phone: same })]));
    await check(first);
    const second = await uploaded(companyFile([row({ Phone: same })]));
    await check(second);
    expect((await rows(second.id)).items[0]!.possibleDuplicate).toBe(true);
    await prisma.importBatch.update({ where: { id: first.id }, data: { status: 'CANCELLED' } });
    expect((await rows(second.id)).items[0]!.possibleDuplicate).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Calls the service directly: on the development computer a local connection is now and
// then lost for 19 seconds under heavy load (antivirus, little free memory), while the code
// itself answers in milliseconds. The HTTP layer is covered by the tests above.
it('5,000 rows are checked in reasonable time, and pages are quick', async () => {
  const batch = await uploaded(
    companyFile(Array.from({ length: 5000 }, (_, i) => row({ 'Candidate Name': `Made Up ${i}` }))),
  );
  const { body } = await suggested(batch);
  const service = createImportService(prisma, testStorage);
  const fakeRequest = {
    id: 'test-5000',
    ip: '127.0.0.1',
    get: () => undefined,
    log: { error: () => undefined, warn: () => undefined },
    audit: async () => undefined,
    user: { id: hrId },
  } as unknown as Request;
  const started = Date.now();
  const result = await service.setMapping(fakeRequest, batch.id, body);
  expect(Date.now() - started).toBeLessThan(60_000);
  expect(result.batch).toMatchObject({ totalRows: 5000, validRows: 5000, duplicateRows: 0 });
  // Once took 20 seconds: the duplicate check must not run for every row of every page.
  for (const filter of IMPORT_ROW_FILTERS) {
    const from = Date.now();
    const page = await service.rows(batch.id, filter, 50, 100);
    expect(Date.now() - from, filter).toBeLessThan(5_000);
    if (filter === 'all') {
      expect(page.items).toHaveLength(100);
      expect(page.items.at(-1)!.rowNumber).toBe(5001);
    }
  }
  await prisma.importRecord.deleteMany({ where: { batchId: batch.id } });
}, 120_000);
