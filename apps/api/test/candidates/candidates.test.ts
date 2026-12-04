/** D7 — candidate search, details, tiles and export (test database; made-up people). */
import { randomUUID } from 'node:crypto';
import { strFromU8, unzipSync } from 'fflate';
import readXlsxFile from 'read-excel-file/node';
import type { Request } from 'express';
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { CANDIDATE_EXPORT_LIMIT } from '@hr/shared';
import type {
  CandidateDetail,
  CandidateListItem,
  CandidateSummary,
  ImportBatch,
  ImportColumns,
  ImportRow,
  Page,
} from '@hr/shared';
import { createCandidateService } from '../../src/candidates/candidate-service';
import { buildTestApp, testPrisma as prisma } from '../http/helpers';
import { COMPANY_HEADERS, makeXlsx, type TestCell } from '../imports/make-xlsx';

const { app } = buildTestApp();
const HR = 'DEV-0002';
const call = (method: 'get' | 'put' | 'post' | 'patch', path: string, body?: object, code = HR) => {
  const r = request(app)[method](`/api/v1${path}`).set('X-Dev-User', code);
  return body ? r.send(body) : r;
};
const binary = (path: string, code = HR) =>
  call('get', path, undefined, code)
    .buffer(true)
    .parse((res, done) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => done(null, Buffer.concat(chunks)));
    });
const list = async (query: string) =>
  (await call('get', `/candidates?${query}`)).body.data as Page<CandidateListItem>;
const tiles = async () => (await call('get', '/candidates/summary')).body.data as CandidateSummary;

let hrId: string;
let linkedIn: string;
let walkIn: string;
const uid = () => randomUUID().slice(0, 6);
let n = 0;
const phone = () => `7${String(100_000_000 + ++n * 7919).slice(-9)}`;

beforeAll(async () => {
  hrId = (await prisma.user.findUniqueOrThrow({ where: { employeeCode: HR } })).id;
  linkedIn = (await prisma.candidateSource.findUniqueOrThrow({ where: { code: 'LINKEDIN' } })).id;
  walkIn = (await prisma.candidateSource.findFirstOrThrow({ where: { NOT: { id: linkedIn } } })).id;
});

function candidate(fullName: string, extra: Record<string, unknown> = {}) {
  const p = (extra['phone'] as string | undefined) ?? phone();
  return prisma.candidate.create({
    data: {
      candidateNo: `CAN-T7-${uid()}`,
      fullName,
      phone: p,
      phoneNormalized: `91${p}`,
      sourceId: linkedIn,
      receivedDate: new Date('2026-01-10'),
      createdById: hrId,
      ...extra,
    },
  });
}

/**
 * Uploads and checks a file of the company's 35 columns; leaves out the rows numbered in
 * `skip` (0 = first) and confirms unless told not to. Returns its rows.
 */
async function confirmed(
  rows: Record<string, TestCell>[],
  options: { skip?: number[]; confirm?: boolean } = {},
) {
  const cells = rows.map((v) => COMPANY_HEADERS.map((h) => v[h] ?? null));
  const up = await request(app)
    .post('/api/v1/imports')
    .set('X-Dev-User', HR)
    .attach('file', makeXlsx({ S: [COMPANY_HEADERS, ...cells] }), { filename: 'd7.xlsx' });
  const id = (up.body.data as ImportBatch).id;
  const cols = (await call('get', `/imports/${id}/columns`)).body.data as ImportColumns;
  const columns = Object.fromEntries(
    cols.columns.flatMap((c) => (c.suggested ? [[String(c.index), c.suggested]] : [])),
  );
  const checked = await call('put', `/imports/${id}/mapping`, {
    version: 1,
    sheet: cols.sheet,
    headerRow: cols.headerRow,
    columns,
  });
  expect(checked.status).toBe(200);
  const before = (
    (await call('get', `/imports/${id}/rows?pageSize=100`)).body.data as Page<ImportRow>
  ).items;
  for (const i of options.skip ?? []) {
    const r = before[i]!;
    await call('patch', `/imports/${id}/rows/${r.id}`, { version: r.version, action: 'SKIP' });
  }
  if (options.confirm !== false) {
    const v = (await call('get', `/imports/${id}`)).body.data.version;
    expect((await call('post', `/imports/${id}/confirm`, { version: v })).status).toBe(200);
  }
  return ((await call('get', `/imports/${id}/rows?pageSize=100`)).body.data as Page<ImportRow>)
    .items;
}

/** A user with exactly these permissions. */
async function userWith(...permissions: string[]) {
  const code = `T7-${uid()}`;
  const role = await prisma.role.create({ data: { code: code.replaceAll('-', '_'), name: code } });
  for (const p of permissions) {
    const permission = await prisma.permission.findUniqueOrThrow({ where: { code: p } });
    await prisma.rolePermission.create({ data: { roleId: role.id, permissionId: permission.id } });
  }
  const user = await prisma.user.create({
    data: { employeeCode: code, fullName: code, email: `${code.toLowerCase()}@example.com` },
  });
  await prisma.userRole.create({ data: { userId: user.id, roleId: role.id } });
  return code;
}

// ---------------------------------------------------------------------------
describe('who may', () => {
  it.each(['DEV-0004', 'DEV-0003', 'DEV-0001', 'DEV-0007'])(
    '%s gets 403 everywhere',
    async (code) => {
      const c = await candidate('Nobody May See');
      for (const path of ['/candidates', '/candidates/summary', `/candidates/${c.id}`]) {
        expect((await call('get', path, undefined, code)).status, path).toBe(403);
      }
      expect((await binary('/candidates/export', code)).status).toBe(403);
    },
  );

  it('candidates without the confidential right: no salaries, no remarks; no export without its right', async () => {
    const code = await userWith('candidate.manage');
    const c = await candidate('Salary Hidden', {
      currentSalary: 20000,
      expectedSalary: 25000,
      salaryPeriod: 'MONTH',
    });
    const app1 = await prisma.candidateRequisition.create({
      data: { candidateId: c.id, isLegacy: true, legacyJobRole: 'Tester', createdById: hrId },
    });
    await prisma.screening.create({
      data: {
        applicationId: app1.id,
        status: 'SELECTED',
        screenedOn: new Date('2026-01-11'),
        remarks: 'Strong',
      },
    });
    const seen = (await call('get', `/candidates/${c.id}`, undefined, code)).body
      .data as CandidateDetail;
    expect(seen.salary).toBeNull();
    expect(seen.salaryHidden).toBe(true);
    expect(seen.applications[0]!.screenings[0]).toMatchObject({
      status: 'SELECTED',
      remarks: null,
    });
    expect((await binary('/candidates/export', code)).status).toBe(403);

    const hr = (await call('get', `/candidates/${c.id}`)).body.data as CandidateDetail;
    expect(hr.salary).toEqual({
      current: 20000,
      expected: 25000,
      currency: 'INR',
      period: 'MONTH',
    });
    expect(hr.salaryHidden).toBe(false);
    expect(hr.applications[0]!.screenings[0]!.remarks).toBe('Strong');
  });
});

// ---------------------------------------------------------------------------
describe('search and filters', () => {
  it('finds by name, number, email (any case) and phone digits', async () => {
    const tag = `Qx${uid()}`;
    const p = phone();
    const c = await candidate(`Meera ${tag}`, {
      phone: p,
      phoneNormalized: `91${p}`,
      email: `Meera.${tag}@Example.com`,
      emailNormalized: `meera.${tag.toLowerCase()}@example.com`,
    });
    await candidate(`Other ${uid()}`);
    for (const s of [
      tag.toLowerCase(),
      c.candidateNo,
      `MEERA.${tag.toUpperCase()}@`,
      `${p.slice(0, 5)} ${p.slice(5)}`,
    ]) {
      const found = await list(`search=${encodeURIComponent(s)}`);
      expect(
        found.items.map((i) => i.id),
        s,
      ).toEqual([c.id]);
    }
  });

  it('filters by origin, source, decision and received dates; sorts; pages', async () => {
    const tag = `Fz${uid()}`;
    const a = await candidate(`A ${tag}`, { receivedDate: new Date('2025-03-01') });
    const b = await candidate(`B ${tag}`, {
      receivedDate: null,
      origin: 'IMPORT',
      sourceId: walkIn,
    });
    const c = await candidate(`C ${tag}`, { receivedDate: new Date('2025-06-01') });
    await prisma.candidateRequisition.create({
      data: {
        candidateId: c.id,
        isLegacy: true,
        legacyJobRole: 'Sales Executive',
        finalDecision: 'JOINED',
        createdById: hrId,
      },
    });
    const ids = async (q: string) => (await list(`search=${tag}&${q}`)).items.map((i) => i.id);

    expect(await ids('')).toEqual([c.id, a.id, b.id]); // newest received first, unknown last
    expect(await ids('sort=oldest')).toEqual([b.id, a.id, c.id]);
    expect(await ids('sort=name')).toEqual([a.id, b.id, c.id]);
    expect(await ids('origin=IMPORT')).toEqual([b.id]);
    expect(await ids(`sourceId=${walkIn}`)).toEqual([b.id]);
    expect(await ids('finalDecision=JOINED')).toEqual([c.id]);
    expect(await ids('receivedFrom=2025-01-01&receivedTo=2025-04-30')).toEqual([a.id]);
    const page2 = await list(`search=${tag}&pageSize=2&page=2`);
    expect(page2).toMatchObject({ total: 3, page: 2, pageSize: 2 });
    expect(page2.items.map((i) => i.id)).toEqual([b.id]);

    const item = (await list(`search=${tag}&finalDecision=JOINED`)).items[0]!;
    expect(item).toMatchObject({
      applications: 1,
      latest: { job: 'Sales Executive', decision: 'JOINED' },
      receivedDate: '2025-06-01',
      source: 'LinkedIn',
    });

    const bad = await call('get', '/candidates?receivedFrom=2025-05-01&receivedTo=2025-01-01');
    expect(bad.status).toBe(400);
    expect(bad.body.error.details[0].message).toBe('The end date is before the start date');
    expect((await call('get', '/candidates?pageSize=500')).status).toBe(400);
  });
});

// ---------------------------------------------------------------------------
describe('the tiles', () => {
  it('count candidates by origin and import rows by verification', async () => {
    const before = await tiles();
    await candidate('Tile Direct');
    await candidate('Tile Import', { origin: 'IMPORT' });
    const existing = await candidate('Tile Existing');
    const rows = await confirmed(
      [
        { 'Candidate Name': 'Tile Row One', Phone: phone() },
        { 'Candidate Name': 'Tile Row Two', Phone: phone() },
        { 'Candidate Name': 'Tile Row Three', Phone: phone() },
        { 'Candidate Name': 'Tile Left Out', Phone: phone() },
      ],
      { skip: [3] },
    );
    // Neither a left-out row nor a file that is not confirmed yet waits for verification.
    await confirmed([{ 'Candidate Name': 'Tile Not Confirmed', Phone: phone() }], {
      confirm: false,
    });
    const mid = await tiles();
    expect(mid.total - before.total).toBe(3);
    expect(mid.newRecords - before.newRecords).toBe(2);
    expect(mid.imported - before.imported).toBe(1);
    expect(mid.pendingVerification - before.pendingVerification).toBe(3);

    const decide = (r: ImportRow, body: object) =>
      call('post', `/verification/${r.id}`, { version: r.version, ...body });
    expect((await decide(rows[0]!, { decision: 'APPROVE' })).status).toBe(200);
    expect((await decide(rows[1]!, { decision: 'LINK', candidateId: existing.id })).status).toBe(
      200,
    );
    expect((await decide(rows[2]!, { decision: 'REJECT', remarks: 'Test row' })).status).toBe(200);
    const after = await tiles();
    expect(after.pendingVerification - before.pendingVerification).toBe(0);
    expect(after.verified - before.verified).toBe(1);
    expect(after.duplicates - before.duplicates).toBe(1);
    expect(after.imported - before.imported).toBe(2);
  });
});

// ---------------------------------------------------------------------------
describe('one candidate', () => {
  it('has every step of each application and one timeline, newest first', async () => {
    const c = await candidate('Timeline Person', {
      receivedDate: new Date('2024-11-25'),
      origin: 'IMPORT',
      qualification: 'BBA',
      totalExperienceYears: 3.5,
    });
    const a = await prisma.candidateRequisition.create({
      data: {
        candidateId: c.id,
        isLegacy: true,
        legacyJobRole: 'Executive',
        legacyRecruiterName: 'R One',
        finalDecision: 'JOINED',
        createdById: hrId,
      },
    });
    await prisma.screening.create({
      data: { applicationId: a.id, status: 'SELECTED', screenedOn: new Date('2024-11-26') },
    });
    await prisma.interview.create({
      data: {
        applicationId: a.id,
        roundNumber: 1,
        isLegacy: true,
        timeUnknown: true,
        scheduledAt: new Date('2024-11-28T00:00:00+05:30'),
        externalInterviewerName: 'Int A',
        status: 'COMPLETED',
        result: 'SELECTED',
        remarks: 'good',
        createdById: hrId,
      },
    });
    await prisma.followUp.create({
      data: {
        applicationId: a.id,
        contactedAt: new Date('2024-12-02T00:00:00+05:30'),
        timeUnknown: true,
        contactedByName: 'R One',
      },
    });
    await prisma.candidateJoining.create({
      data: {
        applicationId: a.id,
        status: 'JOINED',
        joiningDate: new Date('2024-12-15'),
        recordedById: hrId,
      },
    });

    const d = (await call('get', `/candidates/${c.id}`)).body.data as CandidateDetail;
    expect(d).toMatchObject({
      candidateNo: c.candidateNo,
      origin: 'IMPORT',
      qualification: 'BBA',
      totalExperienceYears: 3.5,
      receivedDate: '2024-11-25',
      createdBy: 'Dev HR',
      salary: null,
      salaryHidden: false,
    });
    const app0 = d.applications[0]!;
    expect(app0).toMatchObject({
      isLegacy: true,
      jobRole: 'Executive',
      recruiter: 'R One',
      finalDecision: 'JOINED',
      requisition: null,
    });
    expect(app0.interviews[0]).toMatchObject({
      round: 1,
      timeUnknown: true,
      interviewer: 'Int A',
      result: 'SELECTED',
      remarks: 'good',
    });
    expect(app0.joining).toMatchObject({
      status: 'JOINED',
      joiningDate: '2024-12-15',
      dateUnknown: false,
    });
    expect(d.timeline.map((e) => e.kind)).toEqual([
      'created',
      'joining',
      'follow_up',
      'interview',
      'screening',
    ]);
    expect(d.timeline.find((e) => e.kind === 'interview')).toMatchObject({
      dateOnly: true,
      text: 'Interview round 1 for Executive: Selected',
      by: 'Int A',
    });
  });

  it('a verified import row: the file, the row and who verified it', async () => {
    const [r] = await confirmed([
      { 'Candidate Name': 'From The File', Phone: phone(), 'Job Role': 'Analyst' },
    ]);
    const res = await call('post', `/verification/${r!.id}`, {
      version: r!.version,
      decision: 'APPROVE',
    });
    const no = res.body.data.candidateNo as string;
    const id = (await prisma.candidate.findUniqueOrThrow({ where: { candidateNo: no } })).id;
    const d = (await call('get', `/candidates/${id}`)).body.data as CandidateDetail;
    expect(d.importRows).toEqual([
      expect.objectContaining({
        fileName: 'd7.xlsx',
        rowNumber: 2,
        status: 'APPROVED',
        verifiedBy: 'Dev HR',
      }),
    ]);
    expect(d.applications[0]!.fromImport).toMatchObject({ fileName: 'd7.xlsx', rowNumber: 2 });
    expect(
      d.timeline.some((e) => e.kind === 'import' && e.text === 'Row 2 of d7.xlsx approved'),
    ).toBe(true);
  });

  it('unknown or malformed id: 404', async () => {
    expect((await call('get', `/candidates/${randomUUID()}`)).status).toBe(404);
    expect((await call('get', '/candidates/not-an-id')).status).toBe(404);
  });
});

// ---------------------------------------------------------------------------
describe('export', () => {
  it('an Excel file of the filtered list: no salaries, formulas made harmless, recorded', async () => {
    const tag = `Ex${uid()}`;
    await candidate(`Plain ${tag}`, {
      currentSalary: 987654,
      salaryPeriod: 'MONTH',
      qualification: 'MBA',
    });
    await candidate(`=HYPERLINK("http://bad") ${tag}`);
    const res = await binary(`/candidates/export?search=${tag}&sort=name`);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('spreadsheetml');
    expect(res.headers['content-disposition']).toMatch(
      /^attachment; filename="candidates_\d{4}-\d{2}-\d{2}\.xlsx"$/,
    );

    const file = res.body as Buffer;
    const [sheet] = await readXlsxFile(file);
    const [head, ...rows] = sheet!.data;
    expect(head).toEqual([
      'Candidate no',
      'Name',
      'Phone',
      'Email',
      'Location',
      'Source',
      'Department / Domain',
      'Experience band',
      'Experience (years)',
      'Company',
      'Designation',
      'Qualification',
      'Notice period (days)',
      'Received date',
      'Origin',
      'Applications',
      'Latest job',
      'Latest decision',
    ]);
    expect(rows.map((r) => r[1])).toEqual([`=HYPERLINK("http://bad") ${tag}`, `Plain ${tag}`]);
    expect(rows[1]![11]).toBe('MBA');
    const xml = strFromU8(unzipSync(new Uint8Array(file))['xl/worksheets/sheet1.xml']!);
    expect(xml).not.toContain('987654');
    expect(xml).not.toContain('<f>');
    expect(xml).toMatch(/<c r="B2" t="inlineStr" s="2">/); // quote prefix: text, never a formula

    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { action: 'candidate.exported', requestId: String(res.headers['x-request-id']) },
    });
    expect(audit.changes).toMatchObject({ rows: 2, filters: { search: tag } });
  });

  it('more than the limit matching: refused, asks to narrow the filters; the limit is 5,000', async () => {
    expect(CANDIDATE_EXPORT_LIMIT).toBe(5000);
    const tag = `Bk${uid()}`;
    for (const i of [1, 2, 3]) await candidate(`Bulk ${tag} ${i}`);
    // The same service with a limit of 2, so the test needs 3 people, not 5,001.
    const small = createCandidateService(prisma, { exportLimit: 2 });
    await expect(small.exportFile({} as Request, { search: tag })).rejects.toThrow(
      '3 candidates match; at most 2 can be exported at once. Narrow the filters.',
    );
    const two = await binary(`/candidates/export?search=${encodeURIComponent(`Bulk ${tag} 1`)}`);
    expect(two.status).toBe(200);
  });
});

describe('filter options (D8)', () => {
  it('sources, domains and bands in list order, hidden ones marked; HR only', async () => {
    const hidden = await prisma.candidateSource.create({
      data: {
        code: `HID_${randomUUID().slice(0, 6)}`,
        name: `Hidden ${randomUUID().slice(0, 6)}`,
        isActive: false,
        sortOrder: 9999,
      },
    });
    const res = await call('get', '/candidates/options');
    expect(res.status).toBe(200);
    const data = res.body.data as {
      sources: { id: string; name: string; hidden: boolean }[];
      domains: unknown[];
      experienceBands: { name: string }[];
    };
    expect(data.sources.find((s) => s.id === hidden.id)).toMatchObject({ hidden: true });
    expect(data.sources[0]).toMatchObject({ name: 'LinkedIn', hidden: false });
    expect(data.domains.length).toBeGreaterThan(0);
    expect(data.experienceBands.length).toBeGreaterThan(0);
    for (const code of ['DEV-0004', 'DEV-0001']) {
      expect((await call('get', '/candidates/options', undefined, code)).status).toBe(403);
    }
  });
});
