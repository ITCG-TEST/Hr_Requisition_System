/** R4 — HR's referral management (test database). */
import { randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import type { HrReferral, HrReferralDetail, MyReferralDetail, ReferralInput } from '@hr/shared';
import { buildTestApp, testPrisma as prisma, testStorageRoot } from '../http/helpers';

const { app } = buildTestApp();
const as = (code: string) => ({ 'X-Dev-User': code });
const EMPLOYEE = 'DEV-0004';
const HR = 'DEV-0002';
const PDF = Buffer.from('%PDF-1.7 the submitted resume');

let ids: Record<
  | 'location'
  | 'domain'
  | 'jobRole'
  | 'employmentType'
  | 'dept'
  | 'manager'
  | 'employee'
  | 'hr'
  | 'source',
  string
>;

beforeAll(async () => {
  const user = async (employeeCode: string) =>
    (await prisma.user.findUniqueOrThrow({ where: { employeeCode } })).id;
  ids = {
    location: (await prisma.location.findUniqueOrThrow({ where: { code: 'DEV_HQ' } })).id,
    domain: (await prisma.domain.findUniqueOrThrow({ where: { code: 'DEV_SOFTWARE' } })).id,
    jobRole: (await prisma.designation.findUniqueOrThrow({ where: { code: 'SOFTWARE_ENGINEER' } }))
      .id,
    employmentType: (
      await prisma.employmentType.findUniqueOrThrow({ where: { code: 'FULL_TIME' } })
    ).id,
    dept: (await prisma.department.findUniqueOrThrow({ where: { code: 'DEV-ENG' } })).id,
    manager: await user('DEV-0003'),
    employee: await user(EMPLOYEE),
    hr: await user(HR),
    source: (await prisma.candidateSource.findFirstOrThrow()).id,
  };
});

let n = 0;
async function refer(overrides: Partial<ReferralInput> = {}, code = EMPLOYEE) {
  const data: ReferralInput = {
    category: 'GENERAL',
    candidateName: 'Meera Shah',
    phone: `97${String(20_000_000 + ++n)}`,
    email: `meera${n}@example.com`,
    domainId: ids.domain,
    currentDesignation: 'Tester',
    experienceYears: 2,
    preferredLocationIds: [ids.location],
    skills: ['SQL'],
    remarks: 'Good colleague',
    consent: true,
    consentVersion: 'v1',
    confirmDuplicate: true,
    ...overrides,
  };
  const res = await request(app)
    .post('/api/v1/referrals')
    .set(as(code))
    .field('data', JSON.stringify(data))
    .attach('resume', PDF, { filename: 'cv.pdf', contentType: 'application/pdf' });
  expect(res.status).toBe(201);
  return res.body.data as MyReferralDetail;
}
async function requisition(overrides: object = {}) {
  return prisma.requisition.create({
    data: {
      requestNo: `T4-${randomUUID().slice(0, 8)}`,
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
      reasonForHiring: 'x',
      jobDescription: 'x',
      requiredSkills: ['x'],
      managerStatus: 'APPROVED',
      hrStatus: 'APPROVED',
      recruitmentStatus: 'IN_PROGRESS',
      ...overrides,
    },
  });
}
const candidate = (contact: { email?: string; phone?: string }) =>
  prisma.candidate.create({
    data: {
      candidateNo: `CAN-T4-${randomUUID().slice(0, 6)}`,
      fullName: 'Existing Candidate',
      email: contact.email ?? null,
      emailNormalized: contact.email ?? null,
      phone: contact.phone ?? null,
      phoneNormalized: contact.phone ? `91${contact.phone}` : null,
      expectedSalary: 987654,
      sourceId: ids.source,
      receivedDate: new Date('2026-01-01'),
      createdById: ids.hr,
    },
  });

const get = (path: string, code = HR) =>
  request(app).get(`/api/v1/referrals/manage${path}`).set(as(code));
const post = (path: string, body: object, code = HR) =>
  request(app).post(`/api/v1/referrals/manage${path}`).set(as(code)).send(body);
const open = async (id: string) => (await get(`/${id}`)).body.data as HrReferralDetail;
async function move(id: string, ...statuses: string[]) {
  let r = await open(id);
  for (const status of statuses) {
    const res = await post(`/${id}/status`, { status, remarks: 'r', version: r.version });
    expect(res.status).toBe(200);
    r = res.body.data as HrReferralDetail;
  }
  return r;
}

// ---------------------------------------------------------------------------
describe('only HR', () => {
  it.each([
    ['the employee who referred', EMPLOYEE],
    ['manager', 'DEV-0003'],
    ['admin', 'DEV-0001'],
    ['super admin', 'DEV-0007'],
  ])('%s gets 403 on everything, audited; nothing changes', async (_who, code) => {
    const r = await refer();
    const before = await prisma.referral.findUniqueOrThrow({ where: { id: r.id } });
    const calls = [
      get('', code),
      get('/requisition-options', code),
      get(`/${r.id}`, code),
      get(`/${r.id}/resume`, code),
      post(`/${r.id}/status`, { status: 'JOINED', version: 1 }, code),
      post(`/${r.id}/notes`, { note: 'x', version: 1 }, code),
      post(`/${r.id}/link-requisition`, { requisitionId: null, version: 1 }, code),
    ];
    for (const call of calls) {
      const res = await call;
      expect(res.status).toBe(403);
      expect(res.headers['content-type']).toMatch(/json/);
      expect(JSON.stringify(res.body)).not.toContain(r.email);
      const audit = await prisma.auditLog.findFirst({
        where: { requestId: String(res.headers['x-request-id']), outcome: 'DENIED' },
      });
      expect(audit?.action).toBe('auth.access_denied');
    }
    expect(await prisma.referral.findUniqueOrThrow({ where: { id: r.id } })).toEqual(before);
  });

  it('needs sign-in; unknown ids are 404', async () => {
    expect((await request(app).get('/api/v1/referrals/manage')).status).toBe(401);
    expect((await get(`/${randomUUID()}`)).status).toBe(404);
    expect((await get('/abc')).status).toBe(404);
    expect((await get(`/${randomUUID()}/resume`)).status).toBe(404);
  });
});

// ---------------------------------------------------------------------------
describe('a referral HR submitted themselves', () => {
  it('cannot be handled by them (audited); nothing changes; another HR user can', async () => {
    const r = await refer({}, HR);
    const q = await requisition();
    const before = await prisma.referral.findUniqueOrThrow({ where: { id: r.id } });
    for (const [path, body] of [
      ['status', { status: 'HR_REVIEW', version: 1 }],
      ['status', { status: 'REJECTED', remarks: 'x', version: 1 }],
      ['notes', { note: 'x', version: 1 }],
      ['link-requisition', { requisitionId: q.id, version: 1 }],
    ] as [string, object][]) {
      const res = await post(`/${r.id}/${path}`, body);
      expect(res.status).toBe(403);
      const audit = await prisma.auditLog.findFirst({
        where: { requestId: String(res.headers['x-request-id']) },
      });
      expect(audit).toMatchObject({ action: 'referral.own_handling_denied', outcome: 'DENIED' });
    }
    expect(await prisma.referral.findUniqueOrThrow({ where: { id: r.id } })).toEqual(before);
    expect(await prisma.referralStatusHistory.count({ where: { referralId: r.id } })).toBe(1);

    const code = `T5-${randomUUID().slice(0, 6)}`;
    const other = await prisma.user.create({
      data: { employeeCode: code, fullName: 'Second HR', email: `${code}@example.com` },
    });
    const hrRole = await prisma.role.findUniqueOrThrow({ where: { code: 'HR' } });
    await prisma.userRole.create({ data: { userId: other.id, roleId: hrRole.id } });
    expect((await get(`/${r.id}`, code)).body.data).toMatchObject({ isOwn: false });
    const note = await post(`/${r.id}/notes`, { note: 'SECRET-NOTE', version: 1 }, code);
    expect(note.status).toBe(200);
    const moved = await post(
      `/${r.id}/status`,
      { status: 'REJECTED', remarks: 'SECRET-REASON', version: 2 },
      code,
    );
    expect(moved.status).toBe(200);

    // The referrer may look, but sees no notes or reasons, and no actions.
    const mine = await get(`/${r.id}`);
    expect(mine.body.data).toMatchObject({
      isOwn: true,
      status: 'REJECTED',
      nextStatuses: [],
      canLinkRequisition: false,
    });
    expect(JSON.stringify(mine.body)).not.toContain('SECRET');
    expect(mine.body.data.history).toHaveLength(2);
  });

  it('offers no actions while still open', async () => {
    const r = await refer({}, HR);
    expect(await open(r.id)).toMatchObject({
      isOwn: true,
      nextStatuses: [],
      canLinkRequisition: false,
    });
  });
});

// ---------------------------------------------------------------------------
describe('list', () => {
  const items = async (query: string) => {
    const res = await get(`?pageSize=100&${query}`);
    expect(res.status).toBe(200);
    return (res.body.data.items as HrReferral[]).map((i) => i.id);
  };

  it('search finds by name, number, email, referrer and phone in any format', async () => {
    const r = await refer(
      { candidateName: 'Zubin Unusualname', phone: '9123456780', email: 'zubin.x@example.com' },
      'DEV-0006',
    );
    for (const s of [
      'zubin',
      'UNUSUAL',
      r.referralNo.toLowerCase(),
      'Zubin.X@',
      '91234 56780',
      '+91 91234-56780',
      'without manager',
    ]) {
      expect(await items(`search=${encodeURIComponent(s)}`), s).toContain(r.id);
    }
    expect(await items('search=nobody-like-this')).toEqual([]);
    expect(await items('search=%27%3B%20DROP%20TABLE')).toEqual([]);
  });

  it('filters by status, type and domain; sorts; pages', async () => {
    const general = await refer();
    const reviewed = await refer();
    await move(reviewed.id, 'HR_REVIEW');
    expect(await items('status=HR_REVIEW')).toContain(reviewed.id);
    expect(await items('status=HR_REVIEW')).not.toContain(general.id);
    expect(await items('category=ACTIVE_VACANCY')).not.toContain(general.id);
    expect(await items(`domainId=${ids.domain}`)).toContain(general.id);
    expect(await items(`domainId=${randomUUID()}`)).toEqual([]);
    const newest = await items('sort=newest');
    expect((await items('sort=oldest')).slice().reverse()).toEqual(newest);
    const p = (await get('?pageSize=1&page=2')).body.data;
    expect(p.items).toHaveLength(1);
    expect(p.items[0].id).toBe(newest[1]);
    expect((await get('?pageSize=1000')).status).toBe(400);
    expect((await get('?status=NOPE')).status).toBe(400);
  });
});

// ---------------------------------------------------------------------------
describe('possible duplicates', () => {
  it('shows matching candidates and referrals, with what matched; nothing is merged or created', async () => {
    const a = await refer();
    const b = await refer({ phone: `+91 ${a.phone}` }, 'DEV-0006');
    const c = await candidate({ email: a.email });
    const count = await prisma.candidate.count();

    const d = await open(a.id);
    expect(d.possibleDuplicate).toBe(true);
    expect(d.matches.candidates).toEqual([
      expect.objectContaining({ id: c.id, candidateNo: c.candidateNo, matchedOn: ['email'] }),
    ]);
    expect(d.matches.referrals).toEqual([
      expect.objectContaining({
        id: b.id,
        referrerName: 'Dev Employee Without Manager',
        matchedOn: ['phone'],
      }),
    ]);
    expect(JSON.stringify(d)).not.toContain('987654'); // no salary
    expect(await prisma.candidate.count()).toBe(count);
    const listed = (await get(`?search=${a.referralNo}`)).body.data.items[0] as HrReferral;
    expect(listed.possibleDuplicate).toBe(true);
  });

  it('no false alarm for an unrelated person, or a withdrawn or rejected referral', async () => {
    const alone = await refer();
    expect((await open(alone.id)).possibleDuplicate).toBe(false);
    const gone = await refer();
    await move(gone.id, 'REJECTED');
    const again = await refer({ phone: gone.phone, email: gone.email });
    const d = await open(again.id);
    expect(d.possibleDuplicate).toBe(false);
    expect(d.matches.referrals.map((m) => m.id)).toEqual([gone.id]); // still shown as history
    expect((await get(`?search=${again.referralNo}`)).body.data.items[0].possibleDuplicate).toBe(
      false,
    );
  });

  it('someone allowed to manage referrals but not candidates sees no candidates', async () => {
    const role = await prisma.role.create({ data: { code: 'T4_REF', name: 'Test referral desk' } });
    const permission = await prisma.permission.findUniqueOrThrow({
      where: { code: 'referral.manage' },
    });
    await prisma.rolePermission.create({ data: { roleId: role.id, permissionId: permission.id } });
    const desk = await prisma.user.create({
      data: { employeeCode: 'T4-DESK', fullName: 'Referral Desk', email: 't4.desk@example.com' },
    });
    await prisma.userRole.create({ data: { userId: desk.id, roleId: role.id } });
    const r = await refer();
    const c = await candidate({ phone: r.phone });
    const res = await get(`/${r.id}`, 'T4-DESK');
    expect(res.status).toBe(200);
    expect(res.body.data.matches.candidates).toEqual([]);
    expect(JSON.stringify(res.body)).not.toContain(c.candidateNo);
    const listed = (await get(`?search=${r.referralNo}`, 'T4-DESK')).body.data.items[0];
    expect(listed.possibleDuplicate).toBe(false);
  });
});

// ---------------------------------------------------------------------------
describe('status', () => {
  it('moves forward step by step to Joined; every change recorded, the referrer emailed each time', async () => {
    const r = await refer();
    const d = await move(r.id, 'HR_REVIEW', 'SHORTLISTED', 'INTERVIEW', 'SELECTED', 'JOINED');
    expect(d.nextStatuses).toEqual([]);
    const history = await prisma.referralStatusHistory.findMany({
      where: { referralId: r.id },
      orderBy: { changedAt: 'asc' },
    });
    expect(history.slice(1).map((h) => `${h.fromStatus}>${h.toStatus}`)).toEqual([
      'SUBMITTED>HR_REVIEW',
      'HR_REVIEW>SHORTLISTED',
      'SHORTLISTED>INTERVIEW',
      'INTERVIEW>SELECTED',
      'SELECTED>JOINED',
    ]);
    expect(history.slice(1).every((h) => h.changedById === ids.hr && h.remarks === 'r')).toBe(true);
    const emails = await prisma.notificationOutbox.findMany({
      where: { relatedEntityId: r.id, templateCode: 'REFERRAL_STATUS_UPDATED' },
    });
    expect(emails).toHaveLength(5);
    expect(emails.every((e) => e.recipientEmail === 'employee@dev.example.com')).toBe(true);
  });

  it.each([
    ['skipping a step', 'SUBMITTED', 'SHORTLISTED'],
    ['going back', 'HR_REVIEW', 'SUBMITTED'],
    ['to the same status', 'HR_REVIEW', 'HR_REVIEW'],
    ['reopening a rejected one', 'REJECTED', 'HR_REVIEW'],
    ['after joining', 'JOINED', 'REJECTED'],
  ] as const)('refuses %s', async (_label, from, to) => {
    const r = await refer();
    await prisma.referral.update({ where: { id: r.id }, data: { status: from } });
    const res = await post(`/${r.id}/status`, { status: to, remarks: 'x', version: 1 });
    expect(res.status).toBe(409);
  });

  it('rejecting needs a reason; the employee sees the status but never the reason', async () => {
    const r = await refer();
    const missing = await post(`/${r.id}/status`, { status: 'REJECTED', version: 1 });
    expect(missing.status).toBe(400);
    const SECRET = 'SECRET-REASON';
    const res = await post(`/${r.id}/status`, { status: 'REJECTED', remarks: SECRET, version: 1 });
    expect(res.status).toBe(200);
    const mine = await request(app).get(`/api/v1/referrals/mine/${r.id}`).set(as(EMPLOYEE));
    expect(mine.body.data.status).toBe('REJECTED');
    expect(JSON.stringify(mine.body)).not.toContain(SECRET);
    const emails = await prisma.notificationOutbox.findMany({ where: { relatedEntityId: r.id } });
    expect(JSON.stringify(emails)).not.toContain(SECRET);
  });

  it.each(['SUBMITTED', 'HR_REVIEW', 'SHORTLISTED', 'INTERVIEW', 'SELECTED'] as const)(
    'HR can reject or record a withdrawal from %s; then it is closed',
    async (from) => {
      for (const status of ['REJECTED', 'WITHDRAWN'] as const) {
        const r = await refer();
        await prisma.referral.update({ where: { id: r.id }, data: { status: from } });
        const res = await post(`/${r.id}/status`, { status, remarks: 'x', version: 1 });
        expect(res.status).toBe(200);
        expect(res.body.data).toMatchObject({ status, nextStatuses: [] });
      }
    },
  );

  it('an old screen is refused', async () => {
    const r = await refer();
    expect((await post(`/${r.id}/status`, { status: 'HR_REVIEW', version: 9 })).status).toBe(409);
    expect((await post(`/${r.id}/notes`, { note: 'x', version: 9 })).status).toBe(409);
  });

  /** Holds the row until every request is waiting to save it, so they truly collide. */
  async function collide(referralId: string, bodies: [string, object][]) {
    return prisma
      .$transaction(
        async (tx) => {
          await tx.$queryRaw`SELECT 1 FROM referrals WHERE id = ${referralId}::uuid FOR UPDATE`;
          const pending = bodies.map(([path, body]) => post(`/${referralId}/${path}`, body).then());
          for (let waiting = 0; waiting < bodies.length;) {
            await new Promise((done) => setTimeout(done, 50));
            const [row] = await tx.$queryRaw<{ n: number }[]>`
            SELECT count(*)::int AS n FROM pg_stat_activity
            WHERE datname = current_database() AND wait_event_type = 'Lock'`;
            waiting = row?.n ?? 0;
          }
          return { pending };
        },
        { timeout: 15_000 },
      )
      .then(({ pending }) => Promise.all(pending));
  }

  it.each([
    [
      'two status changes',
      ['status', { status: 'HR_REVIEW', version: 1 }],
      ['status', { status: 'REJECTED', remarks: 'x', version: 1 }],
    ],
    ['two notes', ['notes', { note: 'a', version: 1 }], ['notes', { note: 'b', version: 1 }]],
    [
      'two links',
      ['link-requisition', { requisitionId: 'Q1', version: 1 }],
      ['link-requisition', { requisitionId: 'Q2', version: 1 }],
    ],
  ] as [string, [string, object], [string, object]][])(
    'two HR users at the same moment (%s): exactly one wins',
    async (_label, first, second) => {
      const r = await refer();
      const q = { Q1: (await requisition()).id, Q2: (await requisition()).id };
      const real = ([path, body]: [string, object]): [string, object] => {
        const requisitionId = (body as { requisitionId?: 'Q1' | 'Q2' }).requisitionId;
        return [path, requisitionId ? { ...body, requisitionId: q[requisitionId] } : body];
      };
      const results = await collide(r.id, [real(first), real(second)]);
      expect(results.map((x) => x.status).sort()).toEqual([200, 409]);
      expect(await prisma.referralStatusHistory.count({ where: { referralId: r.id } })).toBe(2);
    },
  );

  it('the employee withdrawing first makes HR reload', async () => {
    const r = await refer();
    await request(app)
      .post(`/api/v1/referrals/mine/${r.id}/withdraw`)
      .set(as(EMPLOYEE))
      .send({ version: 1 });
    expect((await post(`/${r.id}/status`, { status: 'HR_REVIEW', version: 1 })).status).toBe(409);
  });
});

// ---------------------------------------------------------------------------
describe('internal notes', () => {
  it('are all kept, and the employee sees no trace of them', async () => {
    const r = await refer();
    const before = (await request(app).get(`/api/v1/referrals/mine/${r.id}`).set(as(EMPLOYEE))).body
      .data;
    let d = await open(r.id);
    for (const note of ['First note', 'Second note']) {
      const res = await post(`/${r.id}/notes`, { note, version: d.version });
      expect(res.status).toBe(200);
      d = res.body.data;
    }
    expect(d.history.filter((h) => h.isNote).map((h) => h.remarks)).toEqual([
      'First note',
      'Second note',
    ]);
    expect(d.status).toBe('SUBMITTED');
    const after = (await request(app).get(`/api/v1/referrals/mine/${r.id}`).set(as(EMPLOYEE))).body
      .data;
    expect({ ...after, version: 0 }).toEqual({ ...before, version: 0 });
    expect((await post(`/${r.id}/notes`, { note: '  ', version: d.version })).status).toBe(400);
  });
});

// ---------------------------------------------------------------------------
describe('linking a general referral to a requisition', () => {
  it('keeps what the employee submitted; can be changed and removed; recorded', async () => {
    const r = await refer();
    const q = await requisition();
    const linked = await post(`/${r.id}/link-requisition`, { requisitionId: q.id, version: 1 });
    expect(linked.status).toBe(200);
    expect(linked.body.data).toMatchObject({
      category: 'GENERAL',
      requestNo: q.requestNo,
      referrerName: 'Dev Employee',
    });
    const row = await prisma.referral.findUniqueOrThrow({ where: { id: r.id } });
    expect(row).toMatchObject({
      category: 'GENERAL',
      requisitionId: null,
      linkedRequisitionId: q.id,
      referrerId: ids.employee,
    });
    const mine = await request(app).get(`/api/v1/referrals/mine/${r.id}`).set(as(EMPLOYEE));
    expect(mine.body.data.position).toBeNull(); // not shown to the employee
    expect(JSON.stringify(mine.body)).not.toContain(q.requestNo);

    expect(
      (await post(`/${r.id}/link-requisition`, { requisitionId: q.id, version: 2 })).status,
    ).toBe(422);
    const removed = await post(`/${r.id}/link-requisition`, { requisitionId: null, version: 2 });
    expect(removed.body.data.linkedRequisition).toBeNull();
    expect(removed.body.data.history.map((h: { remarks: string }) => h.remarks)).toEqual(
      expect.arrayContaining([`Linked to ${q.requestNo}`, 'Link to requisition removed']),
    );
  });

  it.each([
    ['not approved', { hrStatus: 'PENDING', recruitmentStatus: 'NOT_STARTED' }],
    ['completed', { recruitmentStatus: 'COMPLETED', positionsFilled: 2 }],
    [
      'cancelled',
      { recruitmentStatus: 'CANCELLED', positionsCancelled: 2, cancellationReason: 'x' },
    ],
  ])('refuses a requisition that is %s', async (_label, state) => {
    const r = await refer();
    const q = await requisition(state);
    const res = await post(`/${r.id}/link-requisition`, { requisitionId: q.id, version: 1 });
    expect(res.status).toBe(400);
    const options = (await get('/requisition-options')).body.data as { id: string }[];
    expect(options.map((o) => o.id)).not.toContain(q.id);
  });

  it('not for a vacancy referral, nor a closed one', async () => {
    const q = await requisition({ isPublished: true, recruiterId: ids.hr });
    const forVacancy = await refer({ category: 'ACTIVE_VACANCY', requisitionId: q.id });
    expect((await open(forVacancy.id)).canLinkRequisition).toBe(false);
    expect(
      (await post(`/${forVacancy.id}/link-requisition`, { requisitionId: q.id, version: 1 }))
        .status,
    ).toBe(422);
    const closed = await refer();
    const d = await move(closed.id, 'REJECTED');
    expect(
      (await post(`/${closed.id}/link-requisition`, { requisitionId: q.id, version: d.version }))
        .status,
    ).toBe(409);
  });
});

// ---------------------------------------------------------------------------
describe('resume download', () => {
  it('is exactly the submitted file, always saved, never cached, and audited', async () => {
    const r = await refer({ candidateName: 'Meera "x" Shah' });
    const res = await get(`/${r.id}/resume`)
      .buffer(true)
      .parse((stream, done) => {
        const chunks: Buffer[] = [];
        stream.on('data', (c: Buffer) => chunks.push(c));
        stream.on('end', () => done(null, Buffer.concat(chunks)));
      });
    expect(res.status).toBe(200);
    expect((res.body as Buffer).equals(PDF)).toBe(true);
    expect(res.headers['content-type']).toBe('application/pdf');
    expect(res.headers['content-disposition']).toBe('attachment; filename="meeraxshah_tester.pdf"');
    expect(res.headers['cache-control']).toBe('private, no-store');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    const audit = await prisma.auditLog.findFirst({
      where: { requestId: String(res.headers['x-request-id']) },
    });
    expect(audit).toMatchObject({
      action: 'referral.resume_downloaded',
      entityId: r.id,
      actorId: ids.hr,
    });
  });

  it('a file changed behind the system’s back is not handed out, and is reported', async () => {
    const r = await refer();
    const doc = await prisma.document.findFirstOrThrow({ where: { referralId: r.id } });
    writeFileSync(`${testStorageRoot}/${doc.storageItemId}`, '%PDF-1.7 something else');
    const res = await get(`/${r.id}/resume`);
    expect(res.status).toBe(409);
    const audit = await prisma.auditLog.findFirst({
      where: { requestId: String(res.headers['x-request-id']) },
    });
    expect(audit).toMatchObject({ action: 'referral.resume_tampered', outcome: 'FAILED' });
  });

  it('a missing file is a clear 404 without internal paths', async () => {
    const r = await refer();
    await prisma.document.updateMany({
      where: { referralId: r.id },
      data: { storageItemId: 'Referrals/none/x.pdf' },
    });
    const res = await get(`/${r.id}/resume`);
    expect(res.status).toBe(404);
    expect(JSON.stringify(res.body)).not.toMatch(/Referrals|hr-test-storage|\\\\/);
  });
});
