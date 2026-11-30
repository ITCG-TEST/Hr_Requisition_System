/** D3 — correct rows, decide, confirm, cancel, history (test database; made-up people). */
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import type {
  ImportBatch,
  ImportCheckResult,
  ImportColumns,
  ImportRow,
  ImportRowDetail,
  Page,
} from '@hr/shared';
import { buildTestApp, testPrisma as prisma } from '../http/helpers';
import { COMPANY_HEADERS, makeXlsx, type TestCell } from './make-xlsx';

const { app } = buildTestApp();
const HR = 'DEV-0002';
type Method = 'get' | 'put' | 'post' | 'patch';
const call = (method: Method, path: string, body?: object, code = HR) => {
  const r = request(app)[method](`/api/v1/imports${path}`).set('X-Dev-User', code);
  return body ? r.send(body) : r;
};
const auditOf = (res: request.Response) =>
  prisma.auditLog.findMany({ where: { requestId: String(res.headers['x-request-id']) } });

let n = 0;
const phone = () => `93${String(50_000_000 + ++n)}`;
function row(values: Partial<Record<string, TestCell>>): TestCell[] {
  const filled: Record<string, TestCell> = { 'Candidate Name': 'Made Up', Phone: phone() };
  return COMPANY_HEADERS.map((h) => (h in values ? values[h]! : (filled[h] ?? null)));
}
const file = (rows: TestCell[][], headers = COMPANY_HEADERS) => makeXlsx({ S: [headers, ...rows] });

/** Uploads and checks a file; returns the import and its rows. */
async function imported(rows: TestCell[][], headers?: string[]) {
  const up = await request(app)
    .post('/api/v1/imports')
    .set('X-Dev-User', HR)
    .attach('file', file(rows, headers), { filename: 'old.xlsx' });
  expect(up.status).toBe(201);
  const batch = up.body.data as ImportBatch;
  const cols = (await call('get', `/${batch.id}/columns`)).body.data as ImportColumns;
  const columns = Object.fromEntries(
    cols.columns.flatMap((c) => (c.suggested ? [[String(c.index), c.suggested]] : [])),
  );
  const mapping = { version: 1, sheet: cols.sheet, headerRow: cols.headerRow, columns };
  const checked = await call('put', `/${batch.id}/mapping`, mapping);
  expect(checked.status).toBe(200);
  return {
    id: batch.id,
    mapping,
    result: checked.body.data as ImportCheckResult,
    rows: await rowsOf(batch.id),
  };
}
const rowsOf = async (id: string, filter = 'all') =>
  ((await call('get', `/${id}/rows?pageSize=100&filter=${filter}`)).body.data as Page<ImportRow>)
    .items;
const batchOf = async (id: string) => (await call('get', `/${id}`)).body.data as ImportBatch;
const change = (id: string, r: ImportRow, body: object, code = HR) =>
  call('patch', `/${id}/rows/${r.id}`, { version: r.version, ...body }, code);

let hrId: string;
let sourceId: string;
beforeAll(async () => {
  hrId = (await prisma.user.findUniqueOrThrow({ where: { employeeCode: HR } })).id;
  sourceId = (await prisma.candidateSource.findUniqueOrThrow({ where: { code: 'LINKEDIN' } })).id;
});
const candidate = (contact: { phone?: string; email?: string }) =>
  prisma.candidate.create({
    data: {
      candidateNo: `CAN-D3-${randomUUID().slice(0, 6)}`,
      fullName: 'Existing Person',
      phone: contact.phone ?? null,
      phoneNormalized: contact.phone ? `91${contact.phone}` : null,
      email: contact.email ?? null,
      emailNormalized: contact.email ?? null,
      expectedSalary: 31337,
      salaryPeriod: 'MONTH',
      sourceId,
      receivedDate: new Date('2026-01-01'),
      createdById: hrId,
    },
  });

/** A user with only the given permissions. */
async function userWith(code: string, permissions: string[]) {
  const role = await prisma.role.create({ data: { code: `T_${code}`, name: `Test ${code}` } });
  for (const p of permissions) {
    const permission = await prisma.permission.findUniqueOrThrow({ where: { code: p } });
    await prisma.rolePermission.create({ data: { roleId: role.id, permissionId: permission.id } });
  }
  const user = await prisma.user.create({
    data: { employeeCode: code, fullName: code, email: `${code.toLowerCase()}@example.com` },
  });
  await prisma.userRole.create({ data: { userId: user.id, roleId: role.id } });
}

// ---------------------------------------------------------------------------
describe('who may', () => {
  it.each(['DEV-0004', 'DEV-0003', 'DEV-0001', 'DEV-0007'])(
    '%s gets 403 on every D3 action; nothing changes',
    async (code) => {
      const { id, rows } = await imported([row({})]);
      const r = rows[0]!;
      for (const res of [
        call('get', '', undefined, code),
        call('get', `/${id}/rows/${r.id}`, undefined, code),
        change(id, r, { action: 'SKIP' }, code),
        call('post', `/${id}/confirm`, { version: 2 }, code),
        call('post', `/${id}/cancel`, { version: 2 }, code),
        call('get', `/${id}/file`, undefined, code),
      ]) {
        expect((await res).status).toBe(403);
      }
      expect(await batchOf(id)).toMatchObject({ status: 'VALIDATED', version: 2 });
      expect((await rowsOf(id))[0]).toMatchObject({ version: 1, action: 'CREATE' });
    },
  );

  it('importing without the right to manage candidates: no candidate details, and no linking', async () => {
    await userWith('T-D3', ['import.manage', 'candidate.view_confidential']);
    const p = phone();
    const known = await candidate({ phone: p });
    const { id, rows } = await imported([row({ Phone: p })]);
    const detail = await call('get', `/${id}/rows/${rows[0]!.id}`, undefined, 'T-D3');
    expect(detail.status).toBe(200);
    expect(detail.body.data.possibleDuplicate).toBe(true);
    expect(JSON.stringify(detail.body.data.matches)).not.toContain(known.candidateNo);
    const link = await change(id, rows[0]!, { action: 'LINK', linkCandidateId: known.id }, 'T-D3');
    expect(link.status).toBe(403);
    expect((await auditOf(link)).map((a) => a.action)).toContain('import.link_denied');
    expect((await change(id, rows[0]!, { action: 'SKIP' }, 'T-D3')).status).toBe(200);
  });

  it('unknown imports and rows, and a row of another import, are 404', async () => {
    const a = await imported([row({})]);
    const b = await imported([row({})]);
    expect((await call('get', `/${a.id}/rows/${b.rows[0]!.id}`)).status).toBe(404);
    expect((await change(a.id, b.rows[0]!, { action: 'SKIP' })).status).toBe(404);
    expect((await call('get', `/${a.id}/rows/abc`)).status).toBe(404);
    expect((await call('post', `/${randomUUID()}/confirm`, { version: 1 })).status).toBe(404);
  });
});

// ---------------------------------------------------------------------------
describe('one row and its possible duplicates', () => {
  it('shows candidates, referrals and rows of other imports, with what matched; no salaries', async () => {
    const p = phone();
    const mail = `${randomUUID().slice(0, 8)}@example.com`;
    const known = await candidate({ phone: p });
    const earlier = await imported([row({ Email: mail })]);
    const { id, rows } = await imported([row({ Phone: `+91 ${p}`, Email: mail.toUpperCase() })]);
    const res = await call('get', `/${id}/rows/${rows[0]!.id}`);
    const detail = res.body.data as ImportRowDetail;
    expect(detail.possibleDuplicate).toBe(true);
    expect(detail.matches).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: 'candidate',
          id: known.id,
          reference: known.candidateNo,
          matchedOn: ['phone'],
        }),
        expect.objectContaining({
          kind: 'import',
          id: earlier.rows[0]!.id,
          reference: 'old.xlsx, row 2',
          matchedOn: ['email'],
        }),
      ]),
    );
    expect(JSON.stringify(res.body)).not.toContain('31337');
  });
});

// ---------------------------------------------------------------------------
describe('correcting a row', () => {
  it('is checked again by the same rules; the original stays; recorded with old and new value', async () => {
    const { id, rows } = await imported([
      row({ Email: 'not-an-email', Date: '31-02-2024' }),
      row({}),
    ]);
    expect(await batchOf(id)).toMatchObject({ validRows: 1, errorRows: 1 });
    const r = rows[0]!;
    const res = await change(id, r, {
      corrections: { email: 'Made.Up@Example.com', receivedDate: '29-02-2024' },
    });
    expect(res.status).toBe(200);
    const fixed = res.body.data as ImportRowDetail;
    expect(fixed).toMatchObject({
      version: 2,
      issues: [],
      corrections: { email: 'Made.Up@Example.com', receivedDate: '29-02-2024' },
      mapped: { email: 'Made.Up@Example.com', receivedDate: '2024-02-29' },
    });
    expect(fixed.source).toEqual(r.source); // the original is untouched
    expect(fixed.source).toContainEqual({ column: 'F', header: 'Email', value: 'not-an-email' });
    expect(await batchOf(id)).toMatchObject({ validRows: 2, errorRows: 0 });
    const stored = await prisma.importRecord.findUniqueOrThrow({ where: { id: r.id } });
    expect(stored.emailNormalized).toBe('made.up@example.com');
    const history = await prisma.importVerificationHistory.findMany({
      where: { importRecordId: r.id },
    });
    expect(history).toEqual([
      expect.objectContaining({
        decision: 'EDITED',
        previousStatus: 'PENDING',
        newStatus: 'PENDING',
        actorId: hrId,
        changes: {
          corrected: {
            email: { from: null, to: 'Made.Up@Example.com' },
            receivedDate: { from: null, to: '29-02-2024' },
          },
        },
      }),
    ]);
    const audit = await auditOf(res);
    expect(audit.map((a) => a.action)).toEqual(['import.row_changed']);
    expect(JSON.stringify(audit)).not.toContain('Made.Up');
  });

  it('a wrong correction is still an error; an emptied field is empty; corrections can be undone', async () => {
    const { id, rows } = await imported([row({ Email: 'x@example.com' })]);
    let r = (await change(id, rows[0]!, { corrections: { email: 'still wrong' } })).body.data;
    expect(r.issues.map((i: { field: string }) => i.field)).toEqual(['email']);
    r = (await change(id, r, { corrections: { email: null } })).body.data;
    expect(r).toMatchObject({ issues: [], mapped: { email: null } });
    r = (await change(id, r, { corrections: {} })).body.data;
    expect(r).toMatchObject({ corrections: {}, mapped: { email: 'x@example.com' } });
  });

  it('a field the file has no column for can be filled in', async () => {
    const headers = ['Candidate Name', 'Phone'];
    const { id, rows } = await imported([['Made Up', phone()]], headers);
    const res = await change(id, rows[0]!, {
      corrections: { email: 'new@example.com', source: 'LinkedIn' },
    });
    expect(res.body.data.mapped).toMatchObject({ email: 'new@example.com', sourceId });
  });

  it('an unknown word can be corrected to a word in the list', async () => {
    const { id, rows } = await imported([row({ Source: 'Job fair' })]);
    expect(rows[0]!.issues[0]!.field).toBe('source');
    const res = await change(id, rows[0]!, { corrections: { source: 'linkedin' } });
    expect(res.body.data).toMatchObject({ issues: [], mapped: { sourceId } });
  });

  it.each([
    ['an unknown field', { corrections: { salaryOfBoss: '1' } }],
    ['too long a value', { corrections: { fullName: 'x'.repeat(2001) } }],
    ['nothing', {}],
    ['a link without a candidate', { action: 'LINK' }],
    ['a candidate without LINK', { action: 'SKIP', linkCandidateId: randomUUID() }],
  ])('refuses %s', async (_label, body) => {
    const { id, rows } = await imported([row({})]);
    expect((await change(id, rows[0]!, body)).status).toBe(400);
  });

  it('two HR users correct different rows of one import at the same moment: both are saved', async () => {
    const { id, rows } = await imported([row({ Email: 'bad' }), row({ Email: 'bad' })]);
    const { pending } = await prisma.$transaction(
      async (tx) => {
        // Holds the import, so both changes are waiting at the same time.
        await tx.$queryRaw`SELECT 1 FROM import_batches WHERE id = ${id}::uuid FOR UPDATE`;
        const started = rows.map((r) => change(id, r, { corrections: { email: null } }).then());
        for (let waiting = 0; waiting < 2;) {
          await new Promise((done) => setTimeout(done, 50));
          const [w] = await tx.$queryRaw<{ n: number }[]>`
            SELECT count(*)::int AS n FROM pg_locks WHERE NOT granted`;
          waiting = w?.n ?? 0;
        }
        return { pending: started };
      },
      { timeout: 30_000 },
    );
    expect((await Promise.all(pending)).map((x) => x.status)).toEqual([200, 200]);
    expect(await batchOf(id)).toMatchObject({ validRows: 2, errorRows: 0 });
  }, 60_000);

  it('two HR users correct the same row at the same moment: exactly one wins', async () => {
    const { id, rows } = await imported([row({ Email: 'bad' })]);
    const r = rows[0]!;
    const { pending } = await prisma.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT 1 FROM import_records WHERE id = ${r.id}::uuid FOR UPDATE`;
        const started = [
          change(id, r, { corrections: { email: 'first@example.com' } }).then(),
          change(id, r, { corrections: { email: 'second@example.com' } }).then(),
        ];
        for (let waiting = 0; waiting < 2;) {
          await new Promise((done) => setTimeout(done, 50));
          const [w] = await tx.$queryRaw<{ n: number }[]>`
            SELECT count(*)::int AS n FROM pg_locks WHERE NOT granted`;
          waiting = w?.n ?? 0;
        }
        return { pending: started };
      },
      { timeout: 30_000 },
    );
    expect((await Promise.all(pending)).map((x) => x.status).sort()).toEqual([200, 409]);
    expect(await prisma.importVerificationHistory.count({ where: { importRecordId: r.id } })).toBe(
      1,
    );
  }, 60_000);

  it('an old screen is refused', async () => {
    const { id, rows } = await imported([row({})]);
    await change(id, rows[0]!, { action: 'SKIP' });
    expect((await change(id, rows[0]!, { action: 'CREATE' })).status).toBe(409);
  });
});

// ---------------------------------------------------------------------------
describe('deciding', () => {
  it('leave out: no longer counted, listed separately, can be taken back', async () => {
    const { id, rows } = await imported([row({ Email: 'bad' }), row({})]);
    const skipped = (await change(id, rows[0]!, { action: 'SKIP' })).body.data as ImportRow;
    expect(skipped).toMatchObject({ action: 'SKIP', decided: true });
    expect(await batchOf(id)).toMatchObject({ validRows: 1, errorRows: 0, skippedRows: 1 });
    expect((await rowsOf(id, 'skipped')).map((r) => r.id)).toEqual([rows[0]!.id]);
    expect((await rowsOf(id, 'errors')).map((r) => r.id)).toEqual([]);
    await change(id, skipped, { action: 'CREATE' });
    expect(await batchOf(id)).toMatchObject({ errorRows: 1, skippedRows: 0 });
  });

  it('link to an existing candidate, who is never changed', async () => {
    const p = phone();
    const known = await candidate({ phone: p });
    const { id, rows } = await imported([row({ Phone: p, 'Candidate Name': 'Other Spelling' })]);
    const res = await change(id, rows[0]!, { action: 'LINK', linkCandidateId: known.id });
    expect(res.body.data).toMatchObject({
      action: 'LINK',
      linkCandidate: { id: known.id, candidateNo: known.candidateNo },
    });
    expect(await prisma.candidate.findUniqueOrThrow({ where: { id: known.id } })).toEqual(known);
    const bad = await change(id, res.body.data, { action: 'LINK', linkCandidateId: randomUUID() });
    expect(bad.status).toBe(400);
  });

  it('checking again from another heading row: a corrected row that is no longer included is left out, with its history', async () => {
    const { id, rows, mapping } = await imported([row({ Email: 'bad' }), row({})]);
    await change(id, rows[0]!, { corrections: { email: null } });
    const version = (await batchOf(id)).version;
    // Heading row 2: the first data row (row 2) becomes the headings.
    const res = await call('put', `/${id}/mapping`, {
      ...mapping,
      version,
      headerRow: 2,
      columns: { 1: 'fullName' },
      discardRowChanges: true,
    });
    expect(res.status).toBe(200);
    const skipped = await rowsOf(id, 'skipped');
    expect(skipped.map((r) => r.rowNumber)).toEqual([2]);
    expect(skipped[0]!.issues[0]!.message).toContain('Not part of the rows');
    expect(skipped[0]!.mapped.fullName).toBe('Made Up');
    expect((await rowsOf(id)).map((r) => r.rowNumber)).toEqual([2, 3]);
    const history = await prisma.importVerificationHistory.findMany({
      where: { importRecordId: rows[0]!.id },
      orderBy: { decidedAt: 'asc' },
    });
    expect(history.map((h) => h.changes)).toEqual([
      expect.objectContaining({ corrected: expect.anything() }),
      { checkedAgain: true, correctionsDiscarded: true },
    ]);
  });

  it('checking the columns again throws away corrections only when HR says so', async () => {
    const { id, rows, mapping } = await imported([row({ Email: 'bad' })]);
    await change(id, rows[0]!, { corrections: { email: null } });
    const version = (await batchOf(id)).version;
    const again = await call('put', `/${id}/mapping`, { ...mapping, version });
    expect(again.status).toBe(409);
    expect(again.body.error.message).toContain('1 row was corrected');
    const discard = await call('put', `/${id}/mapping`, {
      ...mapping,
      version,
      discardRowChanges: true,
    });
    expect(discard.status).toBe(200);
    expect((await rowsOf(id))[0]).toMatchObject({ corrections: {}, mapped: { email: null } });
    expect((await rowsOf(id))[0]!.issues.map((i) => i.field)).toEqual(['email']);
  });
});

// ---------------------------------------------------------------------------
describe('confirming', () => {
  const confirm = async (id: string) =>
    call('post', `/${id}/confirm`, { version: (await batchOf(id)).version });

  it('rows go to verification; no candidate is created; recorded', async () => {
    const people = await prisma.candidate.count();
    const { id, rows } = await imported([row({}), row({}), row({ Email: 'bad' })]);
    await change(id, rows[2]!, { action: 'SKIP' });
    const res = await confirm(id);
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      status: 'IMPORTED',
      importedRows: 2,
      skippedRows: 1,
      confirmedBy: 'Dev HR',
      verification: { PENDING: 2, APPROVED: 0, DUPLICATE_LINKED: 0, REJECTED: 0 },
    });
    expect(await prisma.candidate.count()).toBe(people);
    const stored = await prisma.importRecord.findMany({ where: { batchId: id } });
    expect(stored.every((r) => r.verificationStatus === 'PENDING' && !r.resultingCandidateId)).toBe(
      true,
    );
    expect((await auditOf(res)).map((a) => a.action)).toEqual(['import.confirmed']);
  });

  it('afterwards nothing in the import can change', async () => {
    const { id, rows, mapping } = await imported([row({})]);
    await confirm(id);
    const version = (await batchOf(id)).version;
    expect((await change(id, rows[0]!, { action: 'SKIP' })).status).toBe(409);
    expect(
      (await call('put', `/${id}/mapping`, { ...mapping, version, discardRowChanges: true }))
        .status,
    ).toBe(409);
    expect((await call('post', `/${id}/cancel`, { version })).status).toBe(409);
    expect((await call('post', `/${id}/confirm`, { version })).status).toBe(409);
  });

  it.each([
    ['rows with problems', [row({ Email: 'bad' }), row({})], /1 row still has problems/],
    ['only left-out rows', [row({})], /nothing to import/],
  ])('is refused with %s', async (_label, cells, message) => {
    const { id, rows } = await imported(cells as TestCell[][]);
    if (rows.length === 1) await change(id, rows[0]!, { action: 'SKIP' });
    const res = await confirm(id);
    expect(res.status).toBe(422);
    expect(res.body.error.message).toMatch(message);
    expect(await batchOf(id)).toMatchObject({ status: 'VALIDATED' });
  });

  it('a possible duplicate needs a decision first; "new person" is a decision too', async () => {
    const p = phone();
    await candidate({ phone: p });
    const { id, rows } = await imported([row({ Phone: p })]);
    expect(await batchOf(id)).toMatchObject({ openDuplicates: 1 });
    const res = await confirm(id);
    expect(res.status).toBe(422);
    expect(res.body.error.message).toContain('1 row may be a person already known');
    await change(id, rows[0]!, { action: 'CREATE' });
    expect(await batchOf(id)).toMatchObject({ openDuplicates: 0, duplicateRows: 1 });
    expect((await confirm(id)).status).toBe(200);
  });

  it('not before the columns are checked; an old screen is refused', async () => {
    const up = await request(app)
      .post('/api/v1/imports')
      .set('X-Dev-User', HR)
      .attach('file', file([row({})]), { filename: 'old.xlsx' });
    expect((await call('post', `/${up.body.data.id}/confirm`, { version: 1 })).status).toBe(422);
    const { id } = await imported([row({})]);
    expect((await call('post', `/${id}/confirm`, { version: 1 })).status).toBe(409);
  });

  it('confirming while a row is corrected: never confirmed with an error left', async () => {
    const { id, rows } = await imported([row({ Email: 'bad' })]);
    const version = (await batchOf(id)).version;
    const { pending } = await prisma.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT 1 FROM import_batches WHERE id = ${id}::uuid FOR UPDATE`;
        const started = [
          change(id, rows[0]!, { corrections: { email: null } }).then(),
          call('post', `/${id}/confirm`, { version }).then(),
        ];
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
    const [corrected, confirmed] = await Promise.all(pending);
    const batch = await batchOf(id);
    if (confirmed!.status === 200) {
      expect(corrected!.status).toBe(200); // the correction came first
      expect(batch.status).toBe('IMPORTED');
    } else {
      expect(confirmed!.status).toBe(422);
      expect(batch.status).toBe('VALIDATED');
    }
    const stored = await prisma.importRecord.findFirstOrThrow({ where: { batchId: id } });
    if (batch.status === 'IMPORTED') expect(stored.validationErrors).toEqual([]);
  }, 60_000);
});

// ---------------------------------------------------------------------------
describe('cancelling', () => {
  it('keeps the file and rows for the record; they are no longer possible duplicates', async () => {
    const p = phone();
    const first = await imported([row({ Phone: p })]);
    const second = await imported([row({ Phone: p })]);
    expect((await rowsOf(second.id))[0]!.possibleDuplicate).toBe(true);
    const res = await call('post', `/${first.id}/cancel`, {
      version: (await batchOf(first.id)).version,
      reason: 'Wrong file',
    });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ status: 'CANCELLED', cancelReason: 'Wrong file' });
    expect(await rowsOf(first.id)).toHaveLength(1);
    expect((await rowsOf(second.id))[0]!.possibleDuplicate).toBe(false);
    expect(
      (await call('post', `/${first.id}/confirm`, { version: res.body.data.version })).status,
    ).toBe(409);
    expect((await auditOf(res)).map((a) => a.action)).toEqual(['import.cancelled']);
  });
});

// ---------------------------------------------------------------------------
describe('history and the file', () => {
  it('newest first, with the numbers and who did what', async () => {
    const a = await imported([row({}), row({ Email: 'bad' })]);
    const b = await imported([row({})]);
    await call('post', `/${b.id}/confirm`, { version: (await batchOf(b.id)).version });
    const res = await call('get', '?pageSize=2');
    expect(res.status).toBe(200);
    expect(res.body.data.items.map((i: ImportBatch) => i.id)).toEqual([b.id, a.id]);
    expect(res.body.data.items[0]).toMatchObject({ status: 'IMPORTED', confirmedBy: 'Dev HR' });
    expect(res.body.data.items[1]).toMatchObject({
      status: 'VALIDATED',
      totalRows: 2,
      errorRows: 1,
    });
    expect((await call('get', '?pageSize=101')).status).toBe(400);
  });

  it('the file is exactly what was uploaded, always saved, never cached, audited', async () => {
    const content = file([row({})]);
    const up = await request(app)
      .post('/api/v1/imports')
      .set('X-Dev-User', HR)
      .attach('file', content, { filename: 'old.xlsx' });
    const res = await call('get', `/${up.body.data.id}/file`)
      .buffer(true)
      .parse((stream, done) => {
        const chunks: Buffer[] = [];
        stream.on('data', (c: Buffer) => chunks.push(c));
        stream.on('end', () => done(null, Buffer.concat(chunks)));
      });
    expect(res.status).toBe(200);
    expect((res.body as Buffer).equals(content)).toBe(true);
    expect(res.headers['content-disposition']).toMatch(
      /^attachment; filename="import_\d{8}_old\.xlsx"$/,
    );
    expect(res.headers['cache-control']).toBe('private, no-store');
    expect((await auditOf(res)).map((a) => a.action)).toEqual(['import.file_downloaded']);
  });
});
