/** D5A — tidying a large old file: same person, clear what can't be read (made-up people). */
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import type {
  BulkResult,
  ImportBatch,
  ImportColumns,
  ImportRow,
  ImportRowDetail,
  ImportTidyResult,
  Page,
} from '@hr/shared';
import { buildTestApp, testPrisma as prisma } from '../http/helpers';
import { COMPANY_HEADERS, makeXlsx, type TestCell } from './make-xlsx';

const { app } = buildTestApp();
const HR = 'DEV-0002';
const call = (method: 'get' | 'post' | 'patch', path: string, body?: object, code = HR) => {
  const r = request(app)[method](`/api/v1${path}`).set('X-Dev-User', code);
  return body ? r.send(body) : r;
};
let n = 0;
const phone = () => `6${String(300_000_000 + ++n * 104_729).slice(-9)}`;
const mail = () => `tidy.${randomUUID().slice(0, 8)}@example.com`;

/** Uploads and checks a file of the company's columns; returns the import and its rows. */
async function checked(rows: Record<string, TestCell>[]) {
  const cells = rows.map((v) => COMPANY_HEADERS.map((h) => v[h] ?? null));
  const up = await request(app)
    .post('/api/v1/imports')
    .set('X-Dev-User', HR)
    .attach('file', makeXlsx({ S: [COMPANY_HEADERS, ...cells] }), { filename: 'tidy.xlsx' });
  const id = (up.body.data as ImportBatch).id;
  const cols = (await call('get', `/imports/${id}/columns`)).body.data as ImportColumns;
  const columns = Object.fromEntries(
    cols.columns.flatMap((c) => (c.suggested ? [[String(c.index), c.suggested]] : [])),
  );
  const res = await call('put' as 'post', `/imports/${id}/mapping`, {
    version: 1,
    sheet: cols.sheet,
    headerRow: cols.headerRow,
    columns,
  });
  expect(res.status).toBe(200);
  return { id, ...(await state(id)) };
}
async function state(id: string) {
  const batch = (await call('get', `/imports/${id}`)).body.data as ImportBatch;
  const rows = (
    (await call('get', `/imports/${id}/rows?pageSize=100`)).body.data as Page<ImportRow>
  ).items;
  const byName = (name: string) => rows.find((r) => r.mapped.fullName === name)!;
  return { batch, rows, byName };
}
const rowDetail = async (id: string, rowId: string) =>
  (await call('get', `/imports/${id}/rows/${rowId}`)).body.data as ImportRowDetail;

let hrId: string;
let linkedIn: string;
beforeAll(async () => {
  hrId = (await prisma.user.findUniqueOrThrow({ where: { employeeCode: HR } })).id;
  linkedIn = (await prisma.candidateSource.findUniqueOrThrow({ where: { code: 'LINKEDIN' } })).id;
});

// ---------------------------------------------------------------------------
describe('same person: repeats inside one file', () => {
  it('groups rows by phone or email, leaves out groups known outside the file, marks the rest in one step', async () => {
    const [p1, p2, p3] = [phone(), phone(), phone()];
    const e1 = mail();
    // Someone outside the file already has p3: those rows need HR one by one.
    await prisma.candidate.create({
      data: {
        candidateNo: `CAN-TD-${randomUUID().slice(0, 6)}`,
        fullName: 'Known Outside',
        phone: p3,
        phoneNormalized: `91${p3}`,
        sourceId: linkedIn,
        receivedDate: new Date('2026-01-01'),
        createdById: hrId,
      },
    });
    const file = await checked([
      { 'Candidate Name': 'Viral Pankaj Rana', Phone: p1 },
      { 'Candidate Name': 'Viral Rana', Phone: p1 },
      { 'Candidate Name': 'Meera One', Email: e1 },
      { 'Candidate Name': 'Meera Two', Email: e1, Phone: p2 },
      { 'Candidate Name': 'Meera Three', Phone: p2 },
      { 'Candidate Name': 'Outside One', Phone: p3 },
      { 'Candidate Name': 'Outside Two', Phone: p3 },
      { 'Candidate Name': 'Only Once', Phone: phone() },
    ]);
    expect(file.batch.repeats).toEqual({ people: 2, rows: 5, open: 2 });
    expect(file.batch.openDuplicates).toBe(7);

    const res = await call('post', `/imports/${file.id}/same-person`, {
      version: file.batch.version,
    });
    expect(res.status).toBe(200);
    const done = res.body.data as ImportTidyResult;
    expect(done.rows).toBe(5);
    expect(done.batch.repeats.open).toBe(0);
    expect(done.batch.openDuplicates).toBe(2); // only the two known outside the file

    const after = await state(file.id);
    const first = after.byName('Viral Pankaj Rana');
    expect(first).toMatchObject({ decided: true, sameAs: null, action: 'CREATE' });
    expect(after.byName('Viral Rana').sameAs).toEqual({ id: first.id, rowNumber: first.rowNumber });
    const meera = after.byName('Meera One');
    for (const name of ['Meera Two', 'Meera Three']) {
      expect(after.byName(name).sameAs?.rowNumber, name).toBe(meera.rowNumber);
    }
    expect(after.byName('Outside One')).toMatchObject({ decided: false, sameAs: null });

    const history = await prisma.importVerificationHistory.findFirstOrThrow({
      where: { importRecordId: after.byName('Viral Rana').id },
      orderBy: { decidedAt: 'desc' },
    });
    expect(history.changes).toEqual({ samePersonAs: { row: first.rowNumber } });
    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { action: 'import.same_person', entityId: file.id },
    });
    expect(audit.changes).toEqual({ rows: 5 });

    // Again: nothing left; and an old version is refused.
    const again = await call('post', `/imports/${file.id}/same-person`, {
      version: done.batch.version,
    });
    expect(again.status).toBe(422);
    const stale = await call('post', `/imports/${file.id}/same-person`, {
      version: file.batch.version,
    });
    expect(stale.status).toBe(409);
  });

  it('never overrides what HR already decided on a row; a decision on the row replaces "same as"', async () => {
    const p = phone();
    const file = await checked([
      { 'Candidate Name': 'Twin A', Phone: p },
      { 'Candidate Name': 'Twin B', Phone: p },
      { 'Candidate Name': 'Twin C', Phone: p },
    ]);
    const b = file.byName('Twin B');
    await call('patch', `/imports/${file.id}/rows/${b.id}`, {
      version: b.version,
      action: 'CREATE',
    });
    const v = (await state(file.id)).batch.version;
    const res = await call('post', `/imports/${file.id}/same-person`, { version: v });
    expect(res.body.data.rows).toBe(2); // Twin A (first) and Twin C
    const after = await state(file.id);
    expect(after.byName('Twin B').sameAs).toBeNull();
    const c = after.byName('Twin C');
    expect(c.sameAs?.rowNumber).toBe(after.byName('Twin A').rowNumber);
    // Correcting keeps "same as"; leaving out replaces it.
    const corrected = await call('patch', `/imports/${file.id}/rows/${c.id}`, {
      version: c.version,
      corrections: { currentLocation: 'Pune' },
    });
    expect((corrected.body.data as ImportRowDetail).sameAs).not.toBeNull();
    const skipped = await call('patch', `/imports/${file.id}/rows/${c.id}`, {
      version: (corrected.body.data as ImportRowDetail).version,
      action: 'SKIP',
    });
    expect((skipped.body.data as ImportRowDetail).sameAs).toBeNull();
  });

  it('in verification the repeats are linked to the candidate made from the first row', async () => {
    const p = phone();
    const file = await checked([
      { 'Candidate Name': 'Repeat First', Phone: p, 'Job Role': 'Analyst' },
      { 'Candidate Name': 'Repeat Second', Phone: p, 'Job Role': 'Tester' },
      { 'Candidate Name': 'Repeat Third', Phone: p },
    ]);
    const marked = await call('post', `/imports/${file.id}/same-person`, {
      version: file.batch.version,
    });
    const v = (marked.body.data as ImportTidyResult).batch.version;
    expect((await call('post', `/imports/${file.id}/confirm`, { version: v })).status).toBe(200);
    const rows = (await state(file.id)).rows;
    const [first, second, third] = ['Repeat First', 'Repeat Second', 'Repeat Third'].map((name) =>
      rows.find((r) => r.mapped.fullName === name)!,
    );

    // A repeat before its first row: refused, with the row to verify first.
    const early = await call('post', `/verification/${third!.id}`, {
      version: third!.version,
      decision: 'APPROVE',
    });
    expect(early.status).toBe(422);
    expect(early.body.error.message).toBe(
      `Same person as row ${first!.rowNumber}: verify row ${first!.rowNumber} first.`,
    );

    // Several at once, in any order: the first row is decided first.
    const bulk = await call('post', '/verification/bulk', {
      decision: 'APPROVE',
      rows: [second, third, first].map((r) => ({ id: r!.id, version: r!.version })),
    });
    const results = bulk.body.data as BulkResult[];
    expect(results.map((r) => r.ok)).toEqual([true, true, true]);
    const byId = new Map(results.map((r) => [r.id, r]));
    expect(byId.get(first!.id)).toMatchObject({ status: 'APPROVED' });
    expect(byId.get(second!.id)).toMatchObject({ status: 'DUPLICATE_LINKED' });
    expect(byId.get(third!.id)).toMatchObject({ status: 'DUPLICATE_LINKED' });
    const no = (byId.get(first!.id) as { candidateNo: string }).candidateNo;
    expect(new Set(results.map((r) => (r as { candidateNo: string }).candidateNo))).toEqual(
      new Set([no]),
    );
    const candidate = await prisma.candidate.findUniqueOrThrow({
      where: { candidateNo: no },
      include: { applications: true },
    });
    expect(candidate.applications.map((a) => a.legacyJobRole).sort()).toEqual([
      'Analyst',
      'Tester',
      null,
    ]);
  });
});

// ---------------------------------------------------------------------------
describe('clear what cannot be read in one column', () => {
  it('empties only the unreadable values; the original row keeps them; recorded', async () => {
    const file = await checked([
      { 'Candidate Name': 'Salary Words', Phone: phone(), 'Current Salary': 'about twenty' },
      { 'Candidate Name': 'Salary Text', Phone: phone(), 'Current Salary': 'ask him' },
      { 'Candidate Name': 'Salary Fine', Phone: phone(), 'Current Salary': '20k' },
    ]);
    expect(file.batch.errorFields).toMatchObject({ currentSalary: 2 });
    const res = await call('post', `/imports/${file.id}/clear-field`, {
      version: file.batch.version,
      field: 'currentSalary',
    });
    expect(res.status).toBe(200);
    expect((res.body.data as ImportTidyResult).rows).toBe(2);
    expect((res.body.data as ImportTidyResult).batch.errorFields.currentSalary).toBeUndefined();

    const after = await state(file.id);
    const words = await rowDetail(file.id, after.byName('Salary Words').id);
    expect(words.corrections).toEqual({ currentSalary: null });
    expect(words.mapped.currentSalary).toBeNull();
    expect(words.issues.some((i) => i.field === 'currentSalary')).toBe(false);
    expect(words.source.some((c) => c.value === 'about twenty')).toBe(true);
    expect(after.byName('Salary Fine')).toMatchObject({ corrections: {} });
    expect(after.byName('Salary Fine').mapped.currentSalary).toBe(20000);

    const history = await prisma.importVerificationHistory.findFirstOrThrow({
      where: { importRecordId: words.id },
      orderBy: { decidedAt: 'desc' },
    });
    expect(history.changes).toEqual({
      corrected: { currentSalary: { from: null, to: null } },
      clearedUnreadable: true,
    });
    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { action: 'import.field_cleared', entityId: file.id },
    });
    expect(audit.changes).toEqual({ field: 'currentSalary', rows: 2 });
  });

  it('refuses the name, a column with nothing to clear, and an old version', async () => {
    // One name too long to keep: a real problem in the name column, still never emptied.
    const file = await checked([
      { 'Candidate Name': 'Fine Row', Phone: phone() },
      { 'Candidate Name': 'X'.repeat(151), Phone: phone() },
    ]);
    expect(file.batch.errorFields.fullName).toBe(1);
    const v = file.batch.version;
    const name = await call('post', `/imports/${file.id}/clear-field`, {
      version: v,
      field: 'fullName',
    });
    expect(name.status).toBe(422);
    expect(name.body.error.message).toBe(
      'The name cannot be emptied: correct it, or leave the row out.',
    );
    const none = await call('post', `/imports/${file.id}/clear-field`, {
      version: v,
      field: 'email',
    });
    expect(none.status).toBe(422);
    const stale = await call('post', `/imports/${file.id}/clear-field`, {
      version: v - 1,
      field: 'email',
    });
    expect(stale.status).toBe(409);
  });

  it('employees and admins may not tidy imports', async () => {
    const file = await checked([{ 'Candidate Name': 'Not Yours', Phone: phone() }]);
    for (const code of ['DEV-0004', 'DEV-0001']) {
      for (const path of ['same-person', 'clear-field']) {
        const res = await call(
          'post',
          `/imports/${file.id}/${path}`,
          { version: file.batch.version, field: 'email' },
          code,
        );
        expect(res.status, `${code} ${path}`).toBe(403);
      }
    }
  });
});
