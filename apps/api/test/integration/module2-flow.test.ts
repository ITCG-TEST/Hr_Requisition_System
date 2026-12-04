/**
 * D9 — Module 2 from start to end (test database; made-up people): an old file is
 * uploaded, checked, tidied, partly left out and confirmed; HR verifies the rows; the
 * people appear in Recruitment data with their whole record, and in the export.
 */
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import type {
  BulkResult,
  CandidateDetail,
  CandidateListItem,
  CandidateSummary,
  ImportBatch,
  ImportColumns,
  ImportRow,
  Page,
  VerificationItem,
} from '@hr/shared';
import { buildTestApp } from '../http/helpers';
import { COMPANY_HEADERS, makeXlsx, type TestCell } from '../imports/make-xlsx';

const { app } = buildTestApp();
const HR = 'DEV-0002';
const call = (method: 'get' | 'post' | 'put', path: string, body?: object, code = HR) => {
  const r = request(app)[method](`/api/v1${path}`).set('X-Dev-User', code);
  return body ? r.send(body) : r;
};
let n = 0;
const phone = () => `6${String(410_000_000 + ++n * 7_919).slice(-9)}`;

describe('Module 2 from an old file to Recruitment data', () => {
  it('upload → check → same person → leave out → confirm → verify → candidates with their record', async () => {
    const tag = randomUUID().slice(0, 6);
    const [pA, pB, pJ] = [phone(), phone(), phone()];
    const rows: Record<string, TestCell>[] = [
      {
        Date: '2024-11-25',
        'Candidate Name': `Asha ${tag}`,
        Phone: pA,
        'Job Role': 'Analyst',
        'HR Screening': 'Selected',
      },
      { Date: '2025-02-10', 'Candidate Name': `Asha R ${tag}`, Phone: pA, 'Job Role': 'Tester' },
      { Date: '2024-12-01', 'Candidate Name': `Bharat ${tag}`, Phone: pB, 'Job Role': 'Developer' },
      { Date: '2024-12-02', 'Candidate Name': `Test Row ${tag}`, Phone: pJ },
    ];
    const before = (await call('get', '/candidates/summary')).body.data as CandidateSummary;

    // 1. Upload and check with the suggested columns.
    const up = await request(app)
      .post('/api/v1/imports')
      .set('X-Dev-User', HR)
      .attach(
        'file',
        makeXlsx({
          S: [COMPANY_HEADERS, ...rows.map((r) => COMPANY_HEADERS.map((h) => r[h] ?? null))],
        }),
        {
          filename: 'flow.xlsx',
        },
      );
    expect(up.status).toBe(201);
    const id = (up.body.data as ImportBatch).id;
    const cols = (await call('get', `/imports/${id}/columns`)).body.data as ImportColumns;
    const mapped = await call('put', `/imports/${id}/mapping`, {
      version: 1,
      sheet: cols.sheet,
      headerRow: cols.headerRow,
      columns: Object.fromEntries(
        cols.columns.flatMap((c) => (c.suggested ? [[String(c.index), c.suggested]] : [])),
      ),
    });
    expect(mapped.status).toBe(200);
    let batch = (await call('get', `/imports/${id}`)).body.data as ImportBatch;
    expect(batch).toMatchObject({ status: 'VALIDATED', totalRows: 4, errorRows: 0 });
    expect(batch.repeats).toMatchObject({ people: 1, rows: 2, open: 1 });

    // 2. Tidy up: the two Asha rows are one person.
    const same = await call('post', `/imports/${id}/same-person`, { version: batch.version });
    expect(same.status).toBe(200);
    // 3. Leave the test row out (D5B).
    const all = (
      (await call('get', `/imports/${id}/rows?pageSize=100`)).body.data as Page<ImportRow>
    ).items;
    const junk = all.find((r) => r.mapped.fullName === `Test Row ${tag}`)!;
    const out = await call('post', `/imports/${id}/rows/decide`, {
      action: 'SKIP',
      rows: [{ id: junk.id, version: junk.version }],
    });
    expect(out.status).toBe(200);
    batch = (out.body.data as { batch: ImportBatch }).batch;
    expect(batch).toMatchObject({ skippedRows: 1, openDuplicates: 0 });

    // 4. Confirm: rows go to verification; still no candidate.
    const confirmed = await call('post', `/imports/${id}/confirm`, { version: batch.version });
    expect(confirmed.status).toBe(200);
    const search = async (q: string) =>
      ((await call('get', `/candidates?search=${q}`)).body.data as Page<CandidateListItem>).items;
    expect(await search(pA)).toEqual([]);

    // 5. Verify all three waiting rows at once.
    const waiting = (
      (await call('get', `/verification?batchId=${id}&pageSize=100`)).body
        .data as Page<VerificationItem>
    ).items;
    expect(waiting.map((w) => w.fullName).sort()).toEqual(
      [`Asha ${tag}`, `Asha R ${tag}`, `Bharat ${tag}`].sort(),
    );
    const bulk = await call('post', '/verification/bulk', {
      decision: 'APPROVE',
      rows: waiting.map((w) => ({ id: w.id, version: w.version })),
    });
    expect((bulk.body.data as BulkResult[]).every((r) => r.ok)).toBe(true);

    // 6. Recruitment data: two people (the repeat joined Asha), never the left-out row.
    const [asha] = await search(pA);
    expect(asha).toMatchObject({ fullName: `Asha ${tag}`, origin: 'IMPORT', applications: 2 });
    expect(await search(pJ)).toEqual([]);
    expect((await search(pB))[0]).toMatchObject({ origin: 'IMPORT', applications: 1 });
    const after = (await call('get', '/candidates/summary')).body.data as CandidateSummary;
    expect(after.total - before.total).toBe(2);
    expect(after.imported - before.imported).toBe(2);

    // 7. The candidate page: both applications, both rows of the file, screening, timeline.
    const detail = (await call('get', `/candidates/${asha!.id}`)).body.data as CandidateDetail;
    expect(detail.applications.map((a) => a.jobRole).sort()).toEqual(['Analyst', 'Tester']);
    expect(detail.importRows).toHaveLength(2);
    expect(detail.applications.find((a) => a.jobRole === 'Analyst')!.screenings[0]).toMatchObject({
      status: 'SELECTED',
    });
    expect(detail.timeline.length).toBeGreaterThanOrEqual(3);
    expect(detail.receivedDate).toBe('2024-11-25');

    // 8. The import now shows where its rows went.
    const done = (await call('get', `/imports/${id}`)).body.data as ImportBatch;
    expect(done.verification.PENDING).toBe(0);
    expect(done.verification.APPROVED + done.verification.DUPLICATE_LINKED).toBe(3);

    // 9. In the export.
    const file = await request(app)
      .get(`/api/v1/candidates/export?search=${tag}`)
      .set('X-Dev-User', HR)
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      });
    expect(file.status).toBe(200);
    expect((file.body as Buffer).subarray(0, 2).toString()).toBe('PK');
  });
});

describe('who may use Module 2 and 3 (one table)', () => {
  const ZERO = '00000000-0000-4000-8000-000000000000';
  const endpoints: [string, string, string[]][] = [
    // [method path, who gets in, roles that must be refused]
    ['get /imports', 'HR', ['DEV-0001', 'DEV-0003', 'DEV-0004']],
    ['get /verification', 'HR', ['DEV-0001', 'DEV-0003', 'DEV-0004']],
    ['get /candidates', 'HR', ['DEV-0001', 'DEV-0003', 'DEV-0004']],
    ['get /candidates/summary', 'HR', ['DEV-0001', 'DEV-0003', 'DEV-0004']],
    ['get /candidates/export', 'HR', ['DEV-0001', 'DEV-0003', 'DEV-0004']],
    ['get /referrals/manage', 'HR', ['DEV-0001', 'DEV-0003', 'DEV-0004']],
    ['get /referrals/timeline', 'HR and Admin', ['DEV-0003', 'DEV-0004']],
    ['get /referrals/timeline/export', 'HR', ['DEV-0001', 'DEV-0003', 'DEV-0004']],
    [`post /imports/${ZERO}/rows/decide`, 'HR', ['DEV-0001', 'DEV-0003', 'DEV-0004']],
  ];
  it.each(endpoints)('%s: %s only', async (endpoint, _who, refused) => {
    const [method, path] = endpoint.split(' ') as ['get' | 'post', string];
    for (const code of refused) {
      expect(
        (await call(method, path, method === 'post' ? {} : undefined, code)).status,
        code,
      ).toBe(403);
    }
  });
});
