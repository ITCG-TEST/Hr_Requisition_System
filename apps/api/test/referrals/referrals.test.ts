/** R2 — open opportunities, submitting a referral, my referrals (test database). */
import { createHash, randomUUID } from 'node:crypto';
import { readdirSync } from 'node:fs';
import request from 'supertest';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { MyReferralDetail, Opportunity, ReferralInput } from '@hr/shared';
import type { FileStorage } from '../../src/storage/storage';
import { buildTestApp, testPrisma as prisma, testStorage, testStorageRoot } from '../http/helpers';

const { app, rawLogs } = buildTestApp();
const as = (code: string) => ({ 'X-Dev-User': code });
const EMPLOYEE = 'DEV-0004';
const OTHER = 'DEV-0006';
const HR = 'DEV-0002';
const PDF = Buffer.from('%PDF-1.7\nresume of a test person');
const SECRET = 'SECRET-HR-NOTE';

let ids: Record<
  | 'jobRole'
  | 'location'
  | 'location2'
  | 'domain'
  | 'employmentType'
  | 'dept'
  | 'manager'
  | 'employee'
  | 'hr',
  string
>;

beforeAll(async () => {
  const user = async (employeeCode: string) =>
    (await prisma.user.findUniqueOrThrow({ where: { employeeCode } })).id;
  const location2 = await prisma.location.create({
    data: { code: 'T_R2', name: 'Test R2 office' },
  });
  ids = {
    jobRole: (await prisma.designation.findUniqueOrThrow({ where: { code: 'SOFTWARE_ENGINEER' } }))
      .id,
    location: (await prisma.location.findUniqueOrThrow({ where: { code: 'DEV_HQ' } })).id,
    location2: location2.id,
    domain: (await prisma.domain.findUniqueOrThrow({ where: { code: 'DEV_SOFTWARE' } })).id,
    employmentType: (
      await prisma.employmentType.findUniqueOrThrow({ where: { code: 'FULL_TIME' } })
    ).id,
    dept: (await prisma.department.findUniqueOrThrow({ where: { code: 'DEV-ENG' } })).id,
    manager: await user('DEV-0003'),
    employee: await user(EMPLOYEE),
    hr: await user(HR),
  };
});

/** A requisition that is open for referrals unless overridden. */
async function vacancy(overrides: object = {}) {
  return prisma.requisition.create({
    data: {
      requestNo: `T-${randomUUID().slice(0, 8)}`,
      requesterId: ids.employee,
      departmentId: ids.dept,
      managerId: ids.manager,
      requisitionDate: new Date('2026-11-24'),
      jobRoleId: ids.jobRole,
      locationId: ids.location,
      domainId: ids.domain,
      employmentTypeId: ids.employmentType,
      hiringType: 'NEW_POSITION',
      priority: 'HIGH',
      vacancyCount: 2,
      minExperienceYears: 1,
      maxExperienceYears: 3,
      salaryBudgetMin: 777111,
      salaryBudgetMax: 777222,
      reasonForHiring: SECRET,
      jobDescription: 'Build the portal',
      requiredSkills: ['TypeScript'],
      remarks: SECRET,
      recruitmentRemarks: SECRET,
      managerStatus: 'APPROVED',
      hrStatus: 'APPROVED',
      recruitmentStatus: 'IN_PROGRESS',
      recruiterId: ids.hr,
      isPublished: true,
      publishedAt: new Date(),
      publishedById: ids.hr,
      ...overrides,
    },
  });
}

let n = 0;
/** A different person every time, so the duplicate warning only appears where a test wants it. */
const input = (overrides: Partial<ReferralInput> = {}): ReferralInput => ({
  category: 'GENERAL',
  candidateName: 'Anil Kumar',
  phone: `98${String(10_000_000 + ++n)}`,
  email: `anil${n}@example.com`,
  domainId: ids.domain,
  currentDesignation: 'Tester',
  experienceYears: 2.5,
  preferredLocationIds: [ids.location, ids.location2],
  skills: ['Testing', 'testing', 'SQL'],
  remarks: 'Worked with Anil before',
  consent: true,
  consentVersion: 'v1',
  ...overrides,
});

function submit(
  data: object,
  file: { content: Buffer; name: string; type?: string } | null = { content: PDF, name: 'cv.pdf' },
  code = EMPLOYEE,
  target = app,
) {
  const req = request(target)
    .post('/api/v1/referrals')
    .set(as(code))
    .field('data', JSON.stringify(data));
  return file
    ? req.attach('resume', file.content, {
        filename: file.name,
        contentType: file.type ?? 'application/pdf',
      })
    : req;
}
async function submitted(overrides: Partial<ReferralInput> = {}, code = EMPLOYEE) {
  const res = await submit(input(overrides), undefined, code);
  expect(res.body.error?.details ?? res.body.error).toBeUndefined();
  expect(res.status).toBe(201);
  return res.body.data as MyReferralDetail;
}
const get = (path: string, code = EMPLOYEE) => request(app).get(`/api/v1${path}`).set(as(code));
const folders = () => {
  try {
    return readdirSync(`${testStorageRoot}/Referrals`).sort();
  } catch {
    return [];
  }
};
const paths = (res: request.Response) =>
  (res.body.error.details as { path: string }[]).map((d) => d.path);

// ---------------------------------------------------------------------------
describe('open opportunities', () => {
  it('lists a published vacancy with safe fields only', async () => {
    const v = await vacancy({ positionsCancelled: 1, cancellationReason: SECRET });
    const res = await get('/opportunities');
    expect(res.status).toBe(200);
    const item = (res.body.data as Opportunity[]).find((o) => o.id === v.id);
    expect(item).toEqual({
      id: v.id,
      requestNo: null,
      jobRole: 'Software Engineer',
      domain: 'Software Development (DEV)',
      location: expect.any(String),
      employmentType: 'Full-time',
      openPositions: 1,
      minExperienceYears: 1,
      maxExperienceYears: 3,
      requiredSkills: ['TypeScript'],
      jobDescription: 'Build the portal',
    });
    expect(JSON.stringify(res.body)).not.toMatch(/SECRET|777111|777222/);
    expect((await get(`/opportunities/${v.id}`)).body.data).toEqual(item);
    expect((await get(`/opportunities/${v.id}`, HR)).body.data.requestNo).toBe(v.requestNo);
  });

  it.each([
    ['not published', { isPublished: false }],
    ['on hold', { recruitmentStatus: 'ON_HOLD' }],
    ['not started', { recruitmentStatus: 'APPROVED_FOR_RECRUITMENT', recruiterId: null }],
    ['completed', { recruitmentStatus: 'COMPLETED', positionsFilled: 2 }],
    ['full', { positionsFilled: 2 }],
    [
      'not approved by HR',
      {
        hrStatus: 'PENDING',
        recruitmentStatus: 'NOT_STARTED',
        isPublished: false,
        recruiterId: null,
      },
    ],
  ])('hides a vacancy that is %s, and nobody can refer to it', async (_label, state) => {
    const v = await vacancy(state);
    const list = (await get('/opportunities')).body.data as Opportunity[];
    expect(list.map((o) => o.id)).not.toContain(v.id);
    expect((await get(`/opportunities/${v.id}`)).status).toBe(404);
    const before = folders();
    const res = await submit(input({ category: 'ACTIVE_VACANCY', requisitionId: v.id }));
    expect(res.status).toBe(400);
    expect(paths(res)).toEqual(['requisitionId']);
    expect(folders()).toEqual(before);
  });

  it('seeing an opportunity does not open the requisition itself', async () => {
    const v = await vacancy();
    expect((await get(`/requisitions/${v.id}`, OTHER)).status).toBe(404);
  });

  it('needs sign-in', async () => {
    expect((await request(app).get('/api/v1/opportunities')).status).toBe(401);
    expect((await request(app).post('/api/v1/referrals')).status).toBe(401);
  });
});

// ---------------------------------------------------------------------------
describe('submitting a referral', () => {
  it('general: saves everything, the resume, and tells HR', async () => {
    const r = await submitted({ candidateName: 'Helee Patel', currentDesignation: '' });
    expect(r.referralNo).toMatch(/^REF-\d{4}-\d{4}$/);
    expect(r).toMatchObject({
      status: 'SUBMITTED',
      position: null,
      skills: ['Testing', 'SQL'],
      preferredLocations: expect.arrayContaining(['Test R2 office']),
      resumeFileName: 'cv.pdf',
      canWithdraw: true,
      timeline: [{ status: 'SUBMITTED', at: expect.any(String) }],
    });
    const row = await prisma.referral.findUniqueOrThrow({
      where: { id: r.id },
      include: { documents: true, preferredLocations: true },
    });
    expect(row.phoneNormalized).toMatch(/^9198\d{8}$/);
    expect(row.consentText).toMatch(/I confirm that I have permission/);
    expect(row.preferredLocations).toHaveLength(2);
    expect(row.linkedCandidateId).toBeNull();
    const doc = row.documents[0]!;
    expect(doc).toMatchObject({
      documentType: 'REFERRAL_RESUME',
      storageFolder: `Referrals/${r.referralNo}`,
      storedFileName: 'heleepatel_fresher.pdf',
      mimeType: 'application/pdf',
      sha256: createHash('sha256').update(PDF).digest('hex'),
    });
    expect((await testStorage.read(doc.storageItemId)).equals(PDF)).toBe(true);

    const emails = await prisma.notificationOutbox.findMany({ where: { relatedEntityId: r.id } });
    expect(emails.map((e) => e.recipientEmail)).toContain('hr@dev.example.com');
    expect(emails.every((e) => e.templateCode === 'REFERRAL_SUBMITTED')).toBe(true);
    expect(JSON.stringify(emails.map((e) => e.payload))).not.toContain(r.email); // no contact details
    const audit = await prisma.auditLog.findFirst({ where: { entityId: r.id } });
    expect(audit?.action).toBe('referral.submitted');
  });

  it('a referral never creates a candidate (BR-014)', async () => {
    const before = await prisma.candidate.count();
    await submitted();
    expect(await prisma.candidate.count()).toBe(before);
  });

  it('for a vacancy: linked to it', async () => {
    const v = await vacancy();
    const r = await submitted({ category: 'ACTIVE_VACANCY', requisitionId: v.id });
    expect(r.position).toBe('Software Engineer');
  });

  it('managers and HR can refer too', async () => {
    for (const code of ['DEV-0003', HR, 'DEV-0001', 'DEV-0007']) await submitted({}, code);
  });

  it('10 at the same moment get 10 consecutive numbers', async () => {
    const all = await Promise.all(Array.from({ length: 10 }, () => submitted()));
    const numbers = all.map((r) => Number(r.referralNo.slice(-4))).sort((a, b) => a - b);
    expect(numbers[9]! - numbers[0]!).toBe(9);
    expect(new Set(numbers).size).toBe(10);
  });

  it('lists every missing field', async () => {
    const res = await submit({});
    expect(res.status).toBe(400);
    for (const p of [
      'category',
      'candidateName',
      'phone',
      'email',
      'domainId',
      'skills',
      'consent',
    ]) {
      expect(paths(res)).toContain(p);
    }
  });

  it.each([
    ['no consent', { consent: false as never }, 'consent'],
    ['a bad phone', { phone: '123' }, 'phone'],
    ['a bad email', { email: 'x@' }, 'email'],
    ['no location', { preferredLocationIds: [] }, 'preferredLocationIds'],
    ['an unknown location', { preferredLocationIds: [randomUUID()] }, 'preferredLocationIds'],
    ['an unknown domain', { domainId: randomUUID() }, 'domainId'],
    ['a vacancy type without a vacancy', { category: 'ACTIVE_VACANCY' as const }, 'requisitionId'],
    ['a general one naming a vacancy', { requisitionId: randomUUID() }, 'requisitionId'],
    [
      'an unknown vacancy',
      { category: 'ACTIVE_VACANCY' as const, requisitionId: randomUUID() },
      'requisitionId',
    ],
  ])('400 for %s', async (_label, overrides, path) => {
    const res = await submit(input(overrides));
    expect(res.status).toBe(400);
    expect(paths(res)).toContain(path);
  });

  it('what the browser must not set is ignored', async () => {
    const res = await submit({
      ...input(),
      status: 'JOINED',
      referralNo: 'REF-1',
      referrerId: ids.hr,
      hrRemarks: 'x',
      consentText: 'nothing',
    });
    expect(res.status).toBe(201);
    const row = await prisma.referral.findUniqueOrThrow({ where: { id: res.body.data.id } });
    expect(row).toMatchObject({ status: 'SUBMITTED', referrerId: ids.employee, hrRemarks: null });
    expect(row.consentText).toMatch(/permission/);
  });
});

// ---------------------------------------------------------------------------
describe('the resume', () => {
  it.each([
    ['missing', null],
    ['empty', { content: Buffer.alloc(0), name: 'cv.pdf' }],
    ['a program renamed to .pdf', { content: Buffer.from('MZ program'), name: 'cv.pdf' }],
    ['a web page claiming to be a PDF', { content: Buffer.from('<script>'), name: 'cv.pdf' }],
    ['a PDF named .exe', { content: PDF, name: 'cv.exe' }],
    ['a PDF named .docx', { content: PDF, name: 'cv.docx' }],
  ])('refused when %s; nothing is kept', async (_label, file) => {
    const before = { folders: folders(), count: await prisma.referral.count() };
    const res = await submit(input(), file);
    expect(res.status).toBe(400);
    expect(paths(res)).toEqual(['resume']);
    expect({ folders: folders(), count: await prisma.referral.count() }).toEqual(before);
  });

  it('refused above the size limit', async () => {
    const big = Buffer.concat([PDF, Buffer.alloc(10 * 1024 * 1024)]);
    const res = await submit(input(), { content: big, name: 'cv.pdf' });
    expect(res.status).toBe(413);
    expect(res.body.error.message).toMatch(/10 MB/);
  });

  it('a path in the file name is dropped; other alphabets are kept', async () => {
    const res = await submit(input(), { content: PDF, name: '..\\..\\रिज्यूमे.pdf' });
    expect(res.status).toBe(201);
    expect(res.body.data.resumeFileName).toBe('रिज्यूमे.pdf');
  });

  it('a second file or extra parts are refused', async () => {
    const res = await submit(input()).attach('resume', PDF, 'two.pdf');
    expect(res.status).toBe(400);
  });

  it('broken form data is a clear 400', async () => {
    const res = await request(app)
      .post('/api/v1/referrals')
      .set(as(EMPLOYEE))
      .field('data', '{oops')
      .attach('resume', PDF, 'cv.pdf');
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_JSON');
  });

  it('if saving fails after the file was stored, the file is removed and the number given back', async () => {
    const broken: FileStorage = {
      provider: 'BOGUS' as never, // makes the document row invalid
      save: (f) => testStorage.save(f),
      read: (i) => testStorage.read(i),
      remove: (i) => testStorage.remove(i),
    };
    const { app: brokenApp } = buildTestApp({ storage: broken });
    const first = await submitted();
    const res = await submit(input(), undefined, EMPLOYEE, brokenApp);
    expect(res.status).toBe(500);
    const next = await submitted();
    expect(Number(next.referralNo.slice(-4))).toBe(Number(first.referralNo.slice(-4)) + 1);
    const files = readdirSync(`${testStorageRoot}/Referrals/${next.referralNo}`);
    expect(files).toEqual(['anilkumar_tester.pdf']); // not _2: the orphan is gone
  });

  it('if the file cannot be stored, nothing is saved', async () => {
    const { app: brokenApp } = buildTestApp({
      storage: { ...broken(), save: () => Promise.reject(new Error('disk full')) },
    });
    const count = await prisma.referral.count();
    const res = await submit(input(), undefined, EMPLOYEE, brokenApp);
    expect(res.status).toBe(500);
    expect(JSON.stringify(res.body)).not.toContain('disk full');
    expect(await prisma.referral.count()).toBe(count);
  });
  const broken = (): FileStorage => ({
    provider: 'LOCAL',
    save: (f) => testStorage.save(f),
    read: (i) => testStorage.read(i),
    remove: (i) => testStorage.remove(i),
  });

  it('contact details and resume content never reach the log', async () => {
    const r = await submitted();
    expect(rawLogs()).not.toContain(r.email);
    expect(rawLogs()).not.toContain('resume of a test person');
  });
});

// ---------------------------------------------------------------------------
describe('settings', () => {
  const set = (key: string, value: boolean | string) =>
    prisma.systemSetting.update({ where: { key }, data: { value } });
  afterEach(async () => {
    await set('referral.enabled', true);
    await set('referral.consent_version', 'v1');
  });

  it('referrals can be switched off', async () => {
    await set('referral.enabled', false);
    expect((await get('/referrals/form-options')).body.data.enabled).toBe(false);
    expect((await submit(input())).status).toBe(422);
  });

  it('agreeing to an outdated consent wording is refused', async () => {
    await set('referral.consent_version', 'v2');
    const res = await submit(input());
    expect(res.status).toBe(409);
    expect(res.body.error.message).toMatch(/consent wording has changed/);
  });
});

// ---------------------------------------------------------------------------
describe('duplicates (privacy)', () => {
  it('warns only about my OWN earlier referral; I may confirm', async () => {
    const mine = await submitted();
    const again = input({ phone: `+91 ${mine.phone}`, email: 'different@example.com' });
    const warned = await submit(again);
    expect(warned.status).toBe(409);
    expect(warned.body.error.code).toBe('DUPLICATE_WARNING');
    expect(warned.body.error.message).toContain(mine.referralNo);
    const confirmed = await submit({ ...again, confirmDuplicate: true });
    expect(confirmed.status).toBe(201);
    expect(confirmed.body.data.referralNo).not.toBe(mine.referralNo);
  });

  it('same email in capitals is recognised', async () => {
    const mine = await submitted();
    const res = await submit(input({ email: mine.email.toUpperCase() }));
    expect(res.body.error.code).toBe('DUPLICATE_WARNING');
  });

  it('never reveals that someone else referred the person, or that they are a candidate', async () => {
    const theirs = await submitted({}, OTHER);
    await prisma.candidate.create({
      data: {
        candidateNo: `CAN-T-${randomUUID().slice(0, 6)}`,
        fullName: 'Existing',
        email: theirs.email,
        emailNormalized: theirs.email,
        sourceId: (await prisma.candidateSource.findFirstOrThrow()).id,
        receivedDate: new Date('2026-01-01'),
        createdById: ids.hr,
      },
    });
    const res = await submit(input({ phone: theirs.phone, email: theirs.email }));
    expect(res.status).toBe(201);
    expect(JSON.stringify(res.body)).not.toContain(theirs.referralNo);
    expect(JSON.stringify(res.body)).not.toMatch(/CAN-T|Existing/);
  });

  it('a withdrawn referral no longer warns', async () => {
    const mine = await submitted();
    await request(app)
      .post(`/api/v1/referrals/mine/${mine.id}/withdraw`)
      .set(as(EMPLOYEE))
      .send({ version: mine.version });
    expect((await submit(input({ phone: mine.phone }))).status).toBe(201);
  });
});

// ---------------------------------------------------------------------------
describe('my referrals', () => {
  it('lists only mine, newest first, with counts', async () => {
    const before = (await get('/referrals/mine/summary')).body.data;
    const theirs = await submitted({}, OTHER);
    const mine = await submitted();
    const list = (await get('/referrals/mine?pageSize=100')).body.data;
    const listed = list.items.map((r: { id: string }) => r.id);
    expect(listed[0]).toBe(mine.id);
    expect(listed).not.toContain(theirs.id);
    const after = (await get('/referrals/mine/summary')).body.data;
    expect(after.total).toBe(before.total + 1);
    expect(after.submitted).toBe(before.submitted + 1);
    expect(after.total).toBe(list.total);
  });

  it('someone else’s is 404 for everyone (HR too, on this page), and audited', async () => {
    const r = await submitted();
    for (const code of [OTHER, 'DEV-0003', HR, 'DEV-0001', 'DEV-0007']) {
      const res = await get(`/referrals/mine/${r.id}`, code);
      expect(res.status).toBe(404);
      const audit = await prisma.auditLog.findFirst({
        where: { requestId: String(res.headers['x-request-id']) },
      });
      expect(audit).toMatchObject({ action: 'referral.view_denied', outcome: 'DENIED' });
    }
    expect((await get(`/referrals/mine/${randomUUID()}`)).status).toBe(404);
    expect((await get('/referrals/mine/abc')).status).toBe(404);
  });

  it('never shows HR’s remarks, hidden history, or who changed the status', async () => {
    const r = await submitted();
    await prisma.referral.update({
      where: { id: r.id },
      data: { hrRemarks: SECRET, status: 'HR_REVIEW' },
    });
    await prisma.referralStatusHistory.createMany({
      data: [
        {
          referralId: r.id,
          fromStatus: 'SUBMITTED',
          toStatus: 'HR_REVIEW',
          changedById: ids.hr,
          remarks: SECRET,
        },
        {
          referralId: r.id,
          fromStatus: 'HR_REVIEW',
          toStatus: 'HR_REVIEW',
          remarks: SECRET,
          visibleToReferrer: false,
        },
      ],
    });
    const res = await get(`/referrals/mine/${r.id}`);
    expect(res.body.data.timeline.map((t: { status: string }) => t.status)).toEqual([
      'SUBMITTED',
      'HR_REVIEW',
    ]);
    const text = JSON.stringify(res.body) + JSON.stringify((await get('/referrals/mine')).body);
    expect(text).not.toContain(SECRET);
    expect(text).not.toContain(ids.hr);
    expect(text).not.toMatch(/storageItemId|storedFileName|linkedCandidate|changedBy/);
  });
});

// ---------------------------------------------------------------------------
describe('withdrawing', () => {
  const withdraw = (id: string, version: number, code = EMPLOYEE) =>
    request(app).post(`/api/v1/referrals/mine/${id}/withdraw`).set(as(code)).send({ version });

  it('allowed until HR shortlists, recorded in the timeline', async () => {
    const r = await submitted();
    const res = await withdraw(r.id, r.version);
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ status: 'WITHDRAWN', canWithdraw: false, version: 2 });
    expect(res.body.data.timeline.at(-1).status).toBe('WITHDRAWN');
    expect((await withdraw(r.id, 2)).status).toBe(409);
  });

  it.each(['SHORTLISTED', 'INTERVIEW', 'SELECTED', 'JOINED', 'REJECTED'] as const)(
    'refused when %s',
    async (status) => {
      const r = await submitted();
      await prisma.referral.update({ where: { id: r.id }, data: { status } });
      expect((await withdraw(r.id, r.version)).status).toBe(409);
    },
  );

  it('not someone else’s, not from an old screen, and only once at the same moment', async () => {
    const r = await submitted();
    expect((await withdraw(r.id, r.version, OTHER)).status).toBe(404);
    expect((await withdraw(r.id, r.version + 1)).status).toBe(409);
    const both = await Promise.all([withdraw(r.id, r.version), withdraw(r.id, r.version)]);
    expect(both.map((x) => x.status).sort()).toEqual([200, 409]);
    expect(
      await prisma.referralStatusHistory.count({
        where: { referralId: r.id, toStatus: 'WITHDRAWN' },
      }),
    ).toBe(1);
  });
});
