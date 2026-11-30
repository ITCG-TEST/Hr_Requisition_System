/** D4 — verifying imported rows (test database; made-up people). */
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import type {
  BulkResult,
  ImportBatch,
  ImportColumns,
  ImportRow,
  ImportRowDetail,
  Page,
  VerificationItem,
} from '@hr/shared';
import { buildTestApp, testPrisma as prisma } from '../http/helpers';
import { COMPANY_HEADERS, makeXlsx, type TestCell } from './make-xlsx';

const { app } = buildTestApp();
const HR = 'DEV-0002';
const call = (method: 'get' | 'put' | 'post' | 'patch', path: string, body?: object, code = HR) => {
  const r = request(app)[method](`/api/v1${path}`).set('X-Dev-User', code);
  return body ? r.send(body) : r;
};
const auditOf = (res: request.Response) =>
  prisma.auditLog.findMany({ where: { requestId: String(res.headers['x-request-id']) } });

let n = 0;
const phone = () => `91${String(60_000_000 + ++n)}`.slice(2).padStart(10, '9');
function row(values: Partial<Record<string, TestCell>>): TestCell[] {
  const filled: Record<string, TestCell> = { 'Candidate Name': 'Made Up', Phone: phone() };
  return COMPANY_HEADERS.map((h) => (h in values ? values[h]! : (filled[h] ?? null)));
}

/** Uploads, checks and (unless told not to) confirms a file. Returns its rows. */
async function confirmed(rows: TestCell[][], options: { confirm?: boolean } = {}) {
  const up = await request(app)
    .post('/api/v1/imports')
    .set('X-Dev-User', HR)
    .attach('file', makeXlsx({ S: [COMPANY_HEADERS, ...rows] }), { filename: 'old.xlsx' });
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
  let items = ((await call('get', `/imports/${id}/rows?pageSize=100`)).body.data as Page<ImportRow>)
    .items;
  // Possible duplicates need a decision before confirming: "new person".
  for (const r of items.filter((i) => i.possibleDuplicate)) {
    await call('patch', `/imports/${id}/rows/${r.id}`, { version: r.version, action: 'CREATE' });
  }
  if (options.confirm !== false) {
    const v = (await call('get', `/imports/${id}`)).body.data.version;
    expect((await call('post', `/imports/${id}/confirm`, { version: v })).status).toBe(200);
  }
  items = ((await call('get', `/imports/${id}/rows?pageSize=100`)).body.data as Page<ImportRow>)
    .items;
  return { id, rows: items };
}
const decide = (r: { id: string; version: number }, body: object, code = HR) =>
  call('post', `/verification/${r.id}`, { version: r.version, ...body }, code);
const detail = async (id: string) =>
  (await call('get', `/verification/${id}`)).body.data as ImportRowDetail;

let hrId: string;
let linkedInId: string;
beforeAll(async () => {
  hrId = (await prisma.user.findUniqueOrThrow({ where: { employeeCode: HR } })).id;
  linkedInId = (await prisma.candidateSource.findUniqueOrThrow({ where: { code: 'LINKEDIN' } })).id;
});
const existing = (contact: { phone?: string; email?: string }, extra: object = {}) =>
  prisma.candidate.create({
    data: {
      candidateNo: `CAN-D4-${randomUUID().slice(0, 6)}`,
      fullName: 'Existing Person',
      phone: contact.phone ?? null,
      phoneNormalized: contact.phone ? `91${contact.phone}` : null,
      email: contact.email ?? null,
      emailNormalized: contact.email ?? null,
      sourceId: linkedInId,
      receivedDate: new Date('2026-01-01'),
      createdById: hrId,
      ...extra,
    },
  });

// ---------------------------------------------------------------------------
describe('who may', () => {
  it.each(['DEV-0004', 'DEV-0003', 'DEV-0001', 'DEV-0007'])(
    '%s gets 403; nothing changes',
    async (code) => {
      const { rows } = await confirmed([row({})]);
      const r = rows[0]!;
      for (const res of [
        call('get', '/verification', undefined, code),
        call('get', `/verification/${r.id}`, undefined, code),
        decide(r, { decision: 'APPROVE' }, code),
        call('post', '/verification/bulk', { decision: 'APPROVE', rows: [r] }, code),
      ]) {
        expect((await res).status).toBe(403);
      }
      expect((await detail(r.id)).verification.status).toBe('PENDING');
    },
  );

  it.each([
    ['import.manage', 'candidate.view_confidential'],
    ['candidate.manage', 'candidate.view_confidential'],
    ['import.manage', 'candidate.manage'],
  ])('%s + %s is not enough', async (a, b) => {
    const code = `T-D4-${a.slice(0, 3)}${b.slice(10, 13)}`;
    const role = await prisma.role.create({
      data: { code: code.replaceAll('-', '_'), name: code },
    });
    for (const p of [a, b]) {
      const permission = await prisma.permission.findUniqueOrThrow({ where: { code: p } });
      await prisma.rolePermission.create({
        data: { roleId: role.id, permissionId: permission.id },
      });
    }
    const user = await prisma.user.create({
      data: { employeeCode: code, fullName: code, email: `${code.toLowerCase()}@example.com` },
    });
    await prisma.userRole.create({ data: { userId: user.id, roleId: role.id } });
    expect((await call('get', '/verification', undefined, code)).status).toBe(403);
  });
});

// ---------------------------------------------------------------------------
describe('the list', () => {
  it('shows waiting rows of confirmed imports only; left-out rows never', async () => {
    const draft = await confirmed([row({ 'Candidate Name': 'Not Confirmed Yet' })], {
      confirm: false,
    });
    const done = await confirmed(
      [row({ 'Candidate Name': 'Waiting One' }), row({ Email: 'bad' })],
      {
        confirm: false,
      },
    );
    await call('patch', `/imports/${done.id}/rows/${done.rows[1]!.id}`, {
      version: done.rows[1]!.version,
      action: 'SKIP',
    });
    const v = (await call('get', `/imports/${done.id}`)).body.data.version;
    await call('post', `/imports/${done.id}/confirm`, { version: v });
    const res = await call('get', `/verification?batchId=${done.id}`);
    const items = res.body.data.items as VerificationItem[];
    expect(items.map((i) => i.fullName)).toEqual(['Waiting One']);
    expect(items[0]).toMatchObject({ fileName: 'old.xlsx', rowNumber: 2, status: 'PENDING' });
    const draftList = await call('get', `/verification?batchId=${draft.id}`);
    expect(draftList.body.data.total).toBe(0);
  });

  it('finds by name, email and phone; other statuses on request', async () => {
    const p = phone();
    const { id, rows } = await confirmed([
      row({ 'Candidate Name': 'Zainab Unusual', Phone: p, Email: 'zainab.u@example.com' }),
    ]);
    for (const s of ['zainab', 'ZAINAB.U@', p.slice(-6)]) {
      const found = await call(
        'get',
        `/verification?search=${encodeURIComponent(s)}&batchId=${id}`,
      );
      expect(
        found.body.data.items.map((i: VerificationItem) => i.id),
        s,
      ).toEqual([rows[0]!.id]);
    }
    await decide(rows[0]!, { decision: 'REJECT', remarks: 'Test' });
    expect((await call('get', `/verification?batchId=${id}`)).body.data.total).toBe(0);
    const rejected = await call('get', `/verification?batchId=${id}&status=REJECTED`);
    expect(rejected.body.data.items[0]).toMatchObject({
      status: 'REJECTED',
      remarks: 'Test',
      verifiedBy: 'Dev HR',
    });
  });
});

// ---------------------------------------------------------------------------
describe('approving', () => {
  it('creates the candidate and everything the row says, nothing invented; recorded', async () => {
    const p = phone();
    const cells = row({
      Date: '25-11-2024',
      'Candidate Name': '  Asha   Made-Up ',
      Source: 'linkedin',
      'Recruiter Name': 'Old Recruiter',
      Phone: p,
      Email: 'Asha.MadeUp@Example.com',
      Location: 'Surat',
      'Job Role': 'Executive',
      'Department / Domain': 'Sales',
      'Experience Band': '2-5 years',
      'Last/ Current Company': 'Old Co',
      'Last/Current Designation': 'Executive',
      Qualification: 'BBA',
      'Current Salary': 20000,
      'Expected Salary': '25,000',
      'Notice Period': '30 days',
      'Reason for job change': 'Growth',
      'HR Screening': 'Shortlisted',
      'Screening Remarks': 'Good',
      'Intervuew 1 Date': '28-11-2024',
      'Last Contacted': '02-12-2024',
      'Contacted by': 'Old Recruiter',
      'Final Decision': 'Joined',
      'Resume/Linkedin': 'linkedin.com/in/asha-made-up',
    });
    // "Interview Result" appears three times: only the first interview's (column V).
    cells[COMPANY_HEADERS.indexOf('Interview Result')] = 'Selected';
    const { rows } = await confirmed([cells]);
    const res = await decide(rows[0]!, { decision: 'APPROVE', remarks: 'Checked by phone' });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      status: 'APPROVED',
      candidateNo: expect.stringMatching(/^CAN-\d{4}-\d{4}$/),
    });
    const c = await prisma.candidate.findUniqueOrThrow({
      where: { candidateNo: res.body.data.candidateNo },
      include: {
        applications: {
          include: {
            screenings: true,
            interviews: true,
            followUps: true,
            joining: true,
            decisions: true,
          },
        },
        domain: true,
        experienceBand: true,
      },
    });
    expect(c).toMatchObject({
      fullName: 'Asha Made-Up',
      email: 'Asha.MadeUp@Example.com',
      emailNormalized: 'asha.madeup@example.com',
      phoneNormalized: `91${p}`,
      currentLocation: 'Surat',
      currentCompany: 'Old Co',
      qualification: 'BBA',
      salaryPeriod: 'MONTH',
      noticePeriodDays: 30,
      linkedinUrl: 'https://linkedin.com/in/asha-made-up',
      sourceId: linkedInId,
      origin: 'IMPORT',
      createdById: hrId,
    });
    expect(c.currentSalary?.toNumber()).toBe(20000);
    expect(c.expectedSalary?.toNumber()).toBe(25000);
    expect(c.receivedDate?.toISOString().slice(0, 10)).toBe('2024-11-25');
    expect(c.domain?.name).toBe('Sales');
    expect(c.experienceBand?.code).toBe('BAND_2_5');
    const [a] = c.applications;
    expect(a).toMatchObject({
      isLegacy: true,
      requisitionId: null,
      legacyJobRole: 'Executive',
      legacyRecruiterName: 'Old Recruiter',
      finalDecision: 'JOINED',
      importRecordId: rows[0]!.id,
    });
    expect(a!.decisions).toEqual([]); // nobody decided anything today
    expect(a!.screenings).toEqual([
      expect.objectContaining({ status: 'SELECTED', remarks: 'Good', screenedById: null }),
    ]);
    expect(a!.interviews).toEqual([
      expect.objectContaining({
        roundNumber: 1,
        isLegacy: true,
        timeUnknown: true,
        status: 'COMPLETED',
        result: 'SELECTED',
        interviewerId: null,
        externalInterviewerName: null,
      }),
    ]);
    expect(a!.interviews[0]!.scheduledAt?.toISOString()).toBe('2024-11-28T06:30:00.000Z');
    expect(a!.followUps).toEqual([
      expect.objectContaining({
        timeUnknown: true,
        contactedByName: 'Old Recruiter',
        contactedById: null,
      }),
    ]);
    expect(a!.joining).toMatchObject({ status: 'JOINED', joiningDate: null, dateUnknown: true });

    const stored = await prisma.importRecord.findUniqueOrThrow({ where: { id: rows[0]!.id } });
    expect(stored).toMatchObject({
      verificationStatus: 'APPROVED',
      verifiedById: hrId,
      verificationRemarks: 'Checked by phone',
      resultingCandidateId: c.id,
    });
    const history = await prisma.importVerificationHistory.findMany({
      where: { importRecordId: rows[0]!.id },
    });
    expect(history.at(-1)).toMatchObject({
      decision: 'APPROVED',
      previousStatus: 'PENDING',
      newStatus: 'APPROVED',
      bulkOperationId: null,
    });
    expect((await auditOf(res)).map((x) => x.action).sort()).toEqual([
      'candidate.created',
      'import.row_verified',
    ]);
  });

  it('a bare row: unknown date and source, not recorded decision, no records made up', async () => {
    const { rows } = await confirmed([row({})]);
    const res = await decide(rows[0]!, { decision: 'APPROVE' });
    const c = await prisma.candidate.findUniqueOrThrow({
      where: { candidateNo: res.body.data.candidateNo },
      include: {
        source: true,
        applications: {
          include: { screenings: true, interviews: true, followUps: true, joining: true },
        },
      },
    });
    expect(c).toMatchObject({
      receivedDate: null,
      salaryPeriod: null,
      source: { code: 'NOT_RECORDED_OLD_DATA' },
    });
    expect(c.applications[0]).toMatchObject({
      finalDecision: 'NOT_RECORDED',
      screenings: [],
      interviews: [],
      followUps: [],
      joining: null,
    });
  });

  const requisition = async (approved: boolean) => {
    const user = async (employeeCode: string) =>
      (await prisma.user.findUniqueOrThrow({ where: { employeeCode } })).id;
    return prisma.requisition.create({
      data: {
        requestNo: `HR-D4-${randomUUID().slice(0, 6)}`,
        requesterId: await user('DEV-0004'),
        departmentId: (await prisma.department.findUniqueOrThrow({ where: { code: 'DEV-ENG' } }))
          .id,
        managerId: await user('DEV-0003'),
        requisitionDate: new Date('2026-11-24'),
        jobRoleId: (await prisma.designation.findFirstOrThrow()).id,
        locationId: (await prisma.location.findFirstOrThrow()).id,
        domainId: (await prisma.domain.findFirstOrThrow()).id,
        employmentTypeId: (await prisma.employmentType.findFirstOrThrow()).id,
        hiringType: 'NEW_POSITION',
        priority: 'LOW',
        vacancyCount: 1,
        minExperienceYears: 1,
        maxExperienceYears: 2,
        reasonForHiring: 'x',
        jobDescription: 'x',
        requiredSkills: ['x'],
        ...(approved
          ? { managerStatus: 'APPROVED', hrStatus: 'APPROVED', recruitmentStatus: 'IN_PROGRESS' }
          : {}),
      },
    });
  };
  /** Approves a row after correcting its request number. */
  async function approveWithRequest(
    requestNo: string,
    values: Partial<Record<string, TestCell>> = {},
  ) {
    const { id, rows } = await confirmed([row(values)]);
    const r = await detail(rows[0]!.id);
    const corrected = await call('patch', `/imports/${id}/rows/${r.id}`, {
      version: r.version,
      corrections: { requestId: requestNo },
    });
    return decide(corrected.body.data, { decision: 'APPROVE' });
  }

  it('a request number that is not approved is kept as text only', async () => {
    const q = await requisition(false);
    const res = await approveWithRequest(q.requestNo);
    expect(res.status).toBe(200);
    const app = await prisma.candidateRequisition.findFirstOrThrow({
      where: { candidate: { candidateNo: res.body.data.candidateNo } },
    });
    expect(app).toMatchObject({ requisitionId: null, legacyRequestRef: q.requestNo });
  });

  it('"not joined" gets the old-data reason; an approved request number is linked as history only', async () => {
    const q = await requisition(true);
    const before = { filled: q.positionsFilled, status: q.recruitmentStatus };
    const res = await approveWithRequest(q.requestNo.toLowerCase(), {
      'Final Decision': 'Not joined',
    });
    const c = await prisma.candidate.findUniqueOrThrow({
      where: { candidateNo: res.body.data.candidateNo },
      include: { applications: { include: { joining: { include: { nonJoiningReason: true } } } } },
    });
    expect(c.applications[0]).toMatchObject({
      requisitionId: q.id,
      isLegacy: true,
      legacyRequestRef: q.requestNo.toLowerCase(),
    });
    expect(c.applications[0]!.joining).toMatchObject({
      status: 'NOT_JOINED',
      remarks: 'Not recorded in the imported file',
      nonJoiningReason: { code: 'NOT_RECORDED_OLD_DATA' },
    });
    const after = await prisma.requisition.findUniqueOrThrow({ where: { id: q.id } });
    expect({ filled: after.positionsFilled, status: after.recruitmentStatus }).toEqual(before);
  });

  it('a candidate with the same phone appeared meanwhile: asks first', async () => {
    const p = phone();
    const { rows } = await confirmed([row({ Phone: p })]);
    const known = await existing({ phone: p });
    const people = await prisma.candidate.count();
    const res = await decide(rows[0]!, { decision: 'APPROVE' });
    expect(res.status).toBe(409);
    expect(res.body.error).toMatchObject({ code: 'DUPLICATE_WARNING' });
    expect(res.body.error.message).toContain(known.candidateNo);
    expect(await prisma.candidate.count()).toBe(people);
    const again = await decide(rows[0]!, { decision: 'APPROVE', confirmNewPerson: true });
    expect(again.status).toBe(200);
    const audit = await auditOf(again);
    expect(audit.find((x) => x.action === 'candidate.created')?.changes).toMatchObject({
      sameContactAs: known.candidateNo,
    });
  });

  it('a row with a problem cannot be approved until it is corrected', async () => {
    const { id, rows } = await confirmed([row({})]);
    const r = await detail(rows[0]!.id);
    const broken = await call('patch', `/imports/${id}/rows/${r.id}`, {
      version: r.version,
      corrections: { email: 'still wrong' },
    });
    expect(broken.status).toBe(200);
    const refused = await decide(broken.body.data, { decision: 'APPROVE' });
    expect(refused.status).toBe(422);
    const fixed = await call('patch', `/imports/${id}/rows/${r.id}`, {
      version: broken.body.data.version,
      corrections: { email: 'fixed@example.com' },
    });
    expect((await decide(fixed.body.data, { decision: 'APPROVE' })).status).toBe(200);
    const c = await prisma.candidate.findFirstOrThrow({
      where: { importResultRows: { some: { id: r.id } } },
    });
    expect(c.email).toBe('fixed@example.com');
  });
});

// ---------------------------------------------------------------------------
describe('linking', () => {
  it('adds the old application to the existing candidate, who is not changed', async () => {
    const p = phone();
    const known = await existing({ phone: p }, { currentCompany: 'Their Current Co' });
    const { rows } = await confirmed([
      row({ Phone: p, 'Last/ Current Company': 'Old Co', Email: 'other@example.com' }),
    ]);
    const res = await decide(rows[0]!, { decision: 'LINK', candidateId: known.id });
    expect(res.body.data).toMatchObject({
      status: 'DUPLICATE_LINKED',
      candidateNo: known.candidateNo,
    });
    expect(await prisma.candidate.findUniqueOrThrow({ where: { id: known.id } })).toEqual(known);
    const apps = await prisma.candidateRequisition.findMany({ where: { candidateId: known.id } });
    expect(apps).toEqual([
      expect.objectContaining({ importRecordId: rows[0]!.id, isLegacy: true }),
    ]);
  });

  it('copies only chosen fields, only where the candidate has nothing; salary with its period', async () => {
    const p = phone();
    const known = await existing({ phone: p }, { currentCompany: 'Keep This' });
    const { rows } = await confirmed([
      row({
        Phone: p,
        Email: 'Copy.Me@Example.com',
        'Last/ Current Company': 'Not This',
        Qualification: 'MBA',
        'Current Salary': 20000,
        Location: 'Not chosen',
      }),
    ]);
    const res = await decide(rows[0]!, {
      decision: 'LINK',
      candidateId: known.id,
      copyEmpty: ['email', 'currentCompany', 'qualification', 'salary'],
    });
    expect(res.status).toBe(200);
    const after = await prisma.candidate.findUniqueOrThrow({ where: { id: known.id } });
    expect(after).toMatchObject({
      email: 'Copy.Me@Example.com',
      emailNormalized: 'copy.me@example.com',
      currentCompany: 'Keep This',
      qualification: 'MBA',
      salaryPeriod: 'MONTH',
      currentLocation: null,
      version: known.version + 1,
    });
    expect(after.currentSalary?.toNumber()).toBe(20000);
    const audit = await auditOf(res);
    expect(audit.find((a) => a.action === 'candidate.filled_from_import')?.changes).toEqual({
      fields: ['email', 'qualification', 'salary'],
    });
  });

  it('refuses an unknown candidate; copying is only for linking', async () => {
    const { rows } = await confirmed([row({})]);
    expect((await decide(rows[0]!, { decision: 'LINK', candidateId: randomUUID() })).status).toBe(
      400,
    );
    expect((await decide(rows[0]!, { decision: 'APPROVE', copyEmpty: ['email'] })).status).toBe(
      400,
    );
    expect((await decide(rows[0]!, { decision: 'LINK' })).status).toBe(400);
  });
});

// ---------------------------------------------------------------------------
describe('rejecting and the rules for every decision', () => {
  it('rejecting needs a reason; no candidate', async () => {
    const people = await prisma.candidate.count();
    const { rows } = await confirmed([row({ Email: 'bad' })], { confirm: false });
    expect(rows[0]!.verification.status).toBe('PENDING');
    const { rows: ok } = await confirmed([row({})]);
    expect((await decide(ok[0]!, { decision: 'REJECT' })).status).toBe(400);
    const res = await decide(ok[0]!, { decision: 'REJECT', remarks: 'Not a real applicant' });
    expect(res.body.data).toMatchObject({ status: 'REJECTED', candidateNo: null });
    expect(await prisma.candidate.count()).toBe(people);
  });

  it('only once; old screen refused; not before confirming; not for left-out rows', async () => {
    const { rows } = await confirmed([row({})]);
    expect((await decide({ ...rows[0]!, version: 9 }, { decision: 'APPROVE' })).status).toBe(409);
    expect((await decide(rows[0]!, { decision: 'APPROVE' })).status).toBe(200);
    expect(
      (await decide(await detail(rows[0]!.id), { decision: 'REJECT', remarks: 'x' })).status,
    ).toBe(409);
    const draft = await confirmed([row({})], { confirm: false });
    expect((await decide(draft.rows[0]!, { decision: 'APPROVE' })).status).toBe(422);
    const mixed = await confirmed([row({}), row({})], { confirm: false });
    const skipped = (
      await call('patch', `/imports/${mixed.id}/rows/${mixed.rows[1]!.id}`, {
        version: mixed.rows[1]!.version,
        action: 'SKIP',
      })
    ).body.data;
    const v = (await call('get', `/imports/${mixed.id}`)).body.data.version;
    await call('post', `/imports/${mixed.id}/confirm`, { version: v });
    expect((await decide(skipped, { decision: 'APPROVE' })).status).toBe(422);
  });

  it('a waiting row can still be corrected, but its decision is made here', async () => {
    const { id, rows } = await confirmed([row({})]);
    const r = rows[0]!;
    const res = await call('patch', `/imports/${id}/rows/${r.id}`, {
      version: r.version,
      action: 'SKIP',
    });
    expect(res.status).toBe(409);
    expect(res.body.error.message).toContain('verification');
    await decide(r, { decision: 'REJECT', remarks: 'x' });
    const late = await call('patch', `/imports/${id}/rows/${r.id}`, {
      version: (await detail(r.id)).version,
      corrections: { email: 'x@example.com' },
    });
    expect(late.status).toBe(409);
  });

  it('the import shows where its rows are', async () => {
    const { id, rows } = await confirmed([row({}), row({}), row({})]);
    await decide(rows[0]!, { decision: 'APPROVE' });
    await decide(rows[1]!, { decision: 'REJECT', remarks: 'x' });
    expect((await call('get', `/imports/${id}`)).body.data.verification).toEqual({
      PENDING: 1,
      APPROVED: 1,
      DUPLICATE_LINKED: 0,
      REJECTED: 1,
    });
  });
});

// ---------------------------------------------------------------------------
describe('several at once', () => {
  it('each row on its own, with its own history; one that cannot be decided does not stop the rest', async () => {
    const p = phone();
    await existing({ phone: p });
    const { rows } = await confirmed([row({}), row({ Phone: p }), row({})]);
    const res = await call('post', '/verification/bulk', {
      decision: 'APPROVE',
      rows: rows.map((r) => ({ id: r.id, version: r.version })),
    });
    expect(res.status).toBe(200);
    const results = res.body.data as BulkResult[];
    expect(results.map((r) => r.ok)).toEqual([true, false, true]);
    expect(results[1]).toMatchObject({
      ok: false,
      message: expect.stringContaining('already exists'),
    });
    const history = await prisma.importVerificationHistory.findMany({
      where: { importRecordId: { in: rows.map((r) => r.id) }, decision: 'APPROVED' },
    });
    expect(history).toHaveLength(2);
    expect(new Set(history.map((h) => h.bulkOperationId)).size).toBe(1);
    expect(history[0]!.bulkOperationId).not.toBeNull();
  });

  it.each([
    ['no rows', { decision: 'APPROVE', rows: [] }],
    [
      'a row twice',
      {
        decision: 'APPROVE',
        rows: [
          { id: '00000000-0000-4000-8000-000000000001', version: 1 },
          { id: '00000000-0000-4000-8000-000000000001', version: 1 },
        ],
      },
    ],
    [
      'rejecting without a reason',
      { decision: 'REJECT', rows: [{ id: '00000000-0000-4000-8000-000000000001', version: 1 }] },
    ],
    [
      'linking several',
      { decision: 'LINK', rows: [{ id: '00000000-0000-4000-8000-000000000001', version: 1 }] },
    ],
    [
      'too many',
      {
        decision: 'APPROVE',
        rows: Array.from({ length: 101 }, () => ({ id: randomUUID(), version: 1 })),
      },
    ],
  ])('refuses %s', async (_label, body) => {
    expect((await call('post', '/verification/bulk', body)).status).toBe(400);
  });

  it('an unknown row is reported, not fatal', async () => {
    const { rows } = await confirmed([row({})]);
    const res = await call('post', '/verification/bulk', {
      decision: 'REJECT',
      remarks: 'x',
      rows: [
        { id: randomUUID(), version: 1 },
        { id: rows[0]!.id, version: rows[0]!.version },
      ],
    });
    expect((res.body.data as BulkResult[]).map((r) => r.ok)).toEqual([false, true]);
  });
});

// ---------------------------------------------------------------------------
describe('at the same moment', () => {
  async function collide(
    lockSql: (tx: Parameters<Parameters<typeof prisma.$transaction>[0]>[0]) => Promise<unknown>,
    calls: (() => Promise<request.Response>)[],
  ) {
    const { pending } = await prisma.$transaction(
      async (tx) => {
        await lockSql(tx);
        const started = calls.map((c) => c());
        for (let waiting = 0; waiting < calls.length;) {
          await new Promise((done) => setTimeout(done, 50));
          const [w] = await tx.$queryRaw<
            { n: number }[]
          >`SELECT count(*)::int AS n FROM pg_locks WHERE NOT granted`;
          waiting = w?.n ?? 0;
        }
        return { pending: started };
      },
      { timeout: 30_000 },
    );
    return (await Promise.all(pending)).map((r) => r.status).sort();
  }

  it('two HR users decide the same row: exactly one candidate', async () => {
    const { rows } = await confirmed([row({})]);
    const r = rows[0]!;
    const statuses = await collide(
      (tx) => tx.$queryRaw`SELECT 1 FROM import_records WHERE id = ${r.id}::uuid FOR UPDATE`,
      [
        () => decide(r, { decision: 'APPROVE' }).then(),
        () => decide(r, { decision: 'APPROVE' }).then(),
      ],
    );
    expect(statuses).toEqual([200, 409]);
    expect(await prisma.candidateRequisition.count({ where: { importRecordId: r.id } })).toBe(1);
  }, 60_000);

  it('two HR users both confirm "a different person" for the same row: still one candidate', async () => {
    const p = phone();
    await existing({ phone: p });
    const { rows } = await confirmed([row({ Phone: p })]);
    const r = rows[0]!;
    const body = { decision: 'APPROVE', confirmNewPerson: true };
    const statuses = await collide(
      (tx) => tx.$queryRaw`SELECT 1 FROM import_records WHERE id = ${r.id}::uuid FOR UPDATE`,
      [() => decide(r, body).then(), () => decide(r, body).then()],
    );
    expect(statuses).toEqual([200, 409]);
    expect(await prisma.candidateRequisition.count({ where: { importRecordId: r.id } })).toBe(1);
    expect(await prisma.candidate.count({ where: { phoneNormalized: `91${p}` } })).toBe(2);
  }, 60_000);

  it('two rows of one new person approved at once: one candidate, the other is asked', async () => {
    const p = phone();
    const { rows } = await confirmed([row({ Phone: p }), row({ Phone: p })]);
    const statuses = await collide(
      (tx) =>
        tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`candidate:91${p}`}, 0))`,
      rows.map((r) => () => decide(r, { decision: 'APPROVE' }).then()),
    );
    expect(statuses).toEqual([200, 409]);
    expect(await prisma.candidate.count({ where: { phoneNormalized: `91${p}` } })).toBe(1);
  }, 60_000);
});
