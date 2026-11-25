/** R6 — linking a referral to a candidate and adding it to recruitment (test database). */
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import type { HrReferralDetail } from '@hr/shared';
import { Prisma } from '../../src/generated/prisma/client';
import { buildTestApp, testPrisma as prisma } from '../http/helpers';

const { app } = buildTestApp();
const EMPLOYEE = 'DEV-0004';
const HR = 'DEV-0002';

let ids: Record<
  | 'location'
  | 'domain'
  | 'jobRole'
  | 'employmentType'
  | 'dept'
  | 'manager'
  | 'employee'
  | 'hr'
  | 'linkedIn'
  | 'referralSource',
  string
>;
beforeAll(async () => {
  const user = async (employeeCode: string) =>
    (await prisma.user.findUniqueOrThrow({ where: { employeeCode } })).id;
  const source = async (code: string) =>
    (await prisma.candidateSource.findUniqueOrThrow({ where: { code } })).id;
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
    linkedIn: await source('LINKEDIN'),
    referralSource: await source('EMPLOYEE_REFERRAL'),
  };
});

const requisition = (overrides: object = {}) =>
  prisma.requisition.create({
    data: {
      requestNo: `T6-${randomUUID().slice(0, 8)}`,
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
      recruiterId: ids.hr,
      ...overrides,
    },
  });

let n = 0;
/** A general referral under review, linked to a requisition (unless overridden). */
async function referral(overrides: Partial<Prisma.ReferralUncheckedCreateInput> = {}) {
  n += 1;
  return prisma.referral.create({
    data: {
      referralNo: `T6R-${randomUUID().slice(0, 8)}`,
      category: 'GENERAL',
      linkedRequisitionId:
        overrides.category === 'ACTIVE_VACANCY' ? null : (await requisition()).id,
      referrerId: ids.employee,
      candidateName: `Person ${n}`,
      phone: `96${String(30_000_000 + n)}`,
      phoneNormalized: `9196${String(30_000_000 + n)}`,
      email: `Person.Six${n}@example.com`,
      emailNormalized: `person.six${n}@example.com`,
      domainId: ids.domain,
      currentDesignation: 'Tester',
      experienceYears: 2,
      skills: ['SQL'],
      consentGiven: true,
      consentText: 'I have permission',
      consentTextVersion: 'v1',
      consentAt: new Date(),
      status: 'HR_REVIEW',
      ...overrides,
      statusHistory: { create: { toStatus: 'SUBMITTED', changedById: ids.employee } },
    },
  });
}
const candidate = (c: { emailNormalized?: string | null; phoneNormalized?: string | null } = {}) =>
  prisma.candidate.create({
    data: {
      candidateNo: `CAN-T6-${randomUUID().slice(0, 6)}`,
      fullName: 'Existing Candidate',
      emailNormalized: c.emailNormalized ?? null,
      phoneNormalized: c.phoneNormalized ?? null,
      expectedSalary: 987654,
      sourceId: ids.linkedIn,
      receivedDate: new Date('2026-01-01'),
      createdById: ids.hr,
    },
  });

const get = (path: string, code = HR) =>
  request(app).get(`/api/v1/referrals/manage${path}`).set('X-Dev-User', code);
const post = (path: string, body: object, code = HR) =>
  request(app).post(`/api/v1/referrals/manage${path}`).set('X-Dev-User', code).send(body);
const open = async (id: string) => (await get(`/${id}`)).body.data as HrReferralDetail;
const applications = (referralId: string) =>
  prisma.candidateRequisition.findMany({
    where: { referralId },
    include: { candidate: true, requisition: true },
  });
const unchanged = async (id: string) => {
  expect((await prisma.referral.findUniqueOrThrow({ where: { id } })).version).toBe(1);
  expect(await applications(id)).toEqual([]);
};

/** Holds a lock until every request waits for it, so they truly collide. */
async function collide(
  lock: (tx: Prisma.TransactionClient) => Promise<unknown>,
  calls: (() => request.Test)[],
) {
  const { pending } = await prisma.$transaction(
    async (tx) => {
      await lock(tx);
      const pending_ = calls.map((call) => call().then());
      for (let waiting = 0; waiting < calls.length;) {
        await new Promise((done) => setTimeout(done, 50));
        const [row] = await tx.$queryRaw<{ n: number }[]>`
          SELECT count(*)::int AS n FROM pg_stat_activity
          WHERE datname = current_database() AND wait_event_type = 'Lock'`;
        waiting = row?.n ?? 0;
      }
      return { pending: pending_ };
    },
    { timeout: 15_000 },
  );
  return Promise.all(pending);
}

// ---------------------------------------------------------------------------
describe('who may', () => {
  it.each([EMPLOYEE, 'DEV-0003', 'DEV-0001', 'DEV-0007'])(
    '%s gets 403 on everything; nothing changes',
    async (code) => {
      const r = await referral();
      const c = await candidate();
      for (const call of [
        get('/candidate-options?search=Existing', code),
        post(`/${r.id}/link-candidate`, { candidateId: c.id, version: 1 }, code),
        post(`/${r.id}/process`, { version: 1 }, code),
      ]) {
        const res = await call;
        expect(res.status).toBe(403);
        expect(JSON.stringify(res.body)).not.toContain(c.candidateNo);
      }
      await unchanged(r.id);
    },
  );

  it('someone with referral.manage but not candidate.manage: refused, and shown no candidate', async () => {
    const role = await prisma.role.create({ data: { code: 'T6_REF', name: 'Test desk R6' } });
    const permission = await prisma.permission.findUniqueOrThrow({
      where: { code: 'referral.manage' },
    });
    await prisma.rolePermission.create({ data: { roleId: role.id, permissionId: permission.id } });
    const desk = await prisma.user.create({
      data: { employeeCode: 'T6-DESK', fullName: 'Desk', email: 't6.desk@example.com' },
    });
    await prisma.userRole.create({ data: { userId: desk.id, roleId: role.id } });
    const c = await candidate();
    const r = await referral({ linkedCandidateId: c.id });
    for (const call of [
      get('/candidate-options?search=Existing', 'T6-DESK'),
      post(`/${r.id}/link-candidate`, { candidateId: null, version: 1 }, 'T6-DESK'),
      post(`/${r.id}/process`, { version: 1 }, 'T6-DESK'),
    ]) {
      expect((await call).status).toBe(403);
    }
    await unchanged(r.id);
    const before = await get(`/${r.id}`, 'T6-DESK');
    expect(before.body.data).toMatchObject({ linkedCandidate: null, canProcess: false });
    await post(`/${r.id}/process`, { version: 1 });
    const after = await get(`/${r.id}`, 'T6-DESK');
    expect(after.body.data).toMatchObject({ application: null, canLinkRequisition: false });
    expect(JSON.stringify(after.body.data.matches)).not.toContain(c.candidateNo);
  });

  it('not for a referral HR submitted themselves', async () => {
    const r = await referral({ referrerId: ids.hr });
    const c = await candidate();
    expect((await post(`/${r.id}/link-candidate`, { candidateId: c.id, version: 1 })).status).toBe(
      403,
    );
    expect((await post(`/${r.id}/process`, { version: 1 })).status).toBe(403);
    expect(await open(r.id)).toMatchObject({ canProcess: false, processBlocked: null });
    await unchanged(r.id);
  });
});

// ---------------------------------------------------------------------------
describe('finding and linking a candidate', () => {
  it('finds by name, number, email and phone in any format; no salary; not everyone at once', async () => {
    const c = await candidate({
      emailNormalized: 'zoya.q@example.com',
      phoneNormalized: '919111222333',
    });
    for (const s of [c.candidateNo.toLowerCase(), 'ZOYA.Q@', '91112 22333', 'existing cand']) {
      const res = await get(`/candidate-options?search=${encodeURIComponent(s)}`);
      expect(res.status).toBe(200);
      if (s !== 'existing cand') {
        expect(res.body.data.map((x: { id: string }) => x.id)).toEqual([c.id]);
      }
      expect(JSON.stringify(res.body)).not.toContain('987654');
      expect(res.body.data.length).toBeLessThanOrEqual(20);
    }
    for (const s of ['', ' ', 'a']) {
      expect((await get(`/candidate-options?search=${s}`)).status).toBe(400);
    }
  });

  it('links, changes and removes; recorded; the candidate and the submission stay as they were', async () => {
    const r = await referral();
    const c = await candidate();
    const linked = await post(`/${r.id}/link-candidate`, { candidateId: c.id, version: 1 });
    expect(linked.status).toBe(200);
    expect(linked.body.data).toMatchObject({
      linkedCandidate: { id: c.id, candidateNo: c.candidateNo },
      application: null,
    });
    const row = await prisma.referral.findUniqueOrThrow({ where: { id: r.id } });
    expect(row).toMatchObject({
      linkedCandidateId: c.id,
      linkedById: ids.hr,
      candidateName: r.candidateName,
      referrerId: ids.employee,
    });
    expect(row.linkedAt).not.toBeNull();
    expect(await prisma.candidate.findUniqueOrThrow({ where: { id: c.id } })).toEqual(c);

    const same = await post(`/${r.id}/link-candidate`, { candidateId: c.id, version: 2 });
    expect(same.status).toBe(422);
    const removed = await post(`/${r.id}/link-candidate`, { candidateId: null, version: 2 });
    expect(removed.body.data.linkedCandidate).toBeNull();
    expect(await prisma.referral.findUniqueOrThrow({ where: { id: r.id } })).toMatchObject({
      linkedById: null,
      linkedAt: null,
    });
    expect(
      await prisma.auditLog.count({
        where: { entityId: r.id, action: 'referral.candidate_linked' },
      }),
    ).toBe(2);
  });

  it('refuses an unknown candidate, an old screen and a closed referral', async () => {
    const r = await referral();
    const c = await candidate();
    const unknown = await post(`/${r.id}/link-candidate`, {
      candidateId: randomUUID(),
      version: 1,
    });
    expect(unknown.status).toBe(400);
    expect((await post(`/${r.id}/link-candidate`, { candidateId: c.id, version: 5 })).status).toBe(
      409,
    );
    await unchanged(r.id);
    const closed = await referral({ status: 'REJECTED' });
    expect(
      (await post(`/${closed.id}/link-candidate`, { candidateId: c.id, version: 1 })).status,
    ).toBe(409);
  });
});

// ---------------------------------------------------------------------------
describe('adding to recruitment', () => {
  it('a new person: candidate, application and link are created together, from what was submitted', async () => {
    const r = await referral({ createdAt: new Date('2026-11-20T20:00:00Z') }); // 21 Nov in India
    const res = await post(`/${r.id}/process`, { version: 1 });
    expect(res.status).toBe(200);
    const [a, ...more] = await applications(r.id);
    expect(more).toEqual([]);
    expect(a).toMatchObject({
      requisitionId: r.linkedRequisitionId,
      referralId: r.id,
      sourceId: ids.referralSource,
      recruiterId: ids.hr,
      createdById: ids.hr,
      finalDecision: 'IN_PROGRESS',
      isLegacy: false,
    });
    expect(a!.candidate).toMatchObject({
      fullName: r.candidateName,
      email: r.email,
      emailNormalized: r.emailNormalized,
      phone: r.phone,
      phoneNormalized: r.phoneNormalized,
      domainId: ids.domain,
      currentDesignation: 'Tester',
      sourceId: ids.referralSource,
      origin: 'REFERRAL',
      createdById: ids.hr,
    });
    expect(a!.candidate.candidateNo).toMatch(/^CAN-\d{4}-\d{4}$/);
    expect(a!.candidate.totalExperienceYears?.toNumber()).toBe(2);
    expect(a!.candidate.receivedDate!.toISOString().slice(0, 10)).toBe('2026-11-21');
    const band = await prisma.experienceBand.findUniqueOrThrow({
      where: { id: a!.candidate.experienceBandId! },
    });
    expect(band.code).toBe('BAND_2_5');

    expect(res.body.data).toMatchObject({
      linkedCandidate: { id: a!.candidateId },
      application: {
        requestNo: a!.requisition!.requestNo,
        candidateNo: a!.candidate.candidateNo,
      },
      canProcess: false,
      canLinkRequisition: false,
    });
    const audit = await prisma.auditLog.findMany({
      where: { requestId: String(res.headers['x-request-id']) },
    });
    expect(audit.map((x) => x.action).sort()).toEqual(['application.created', 'candidate.created']);
    // The referral itself is as submitted; its status is HR's decision, not automatic.
    expect(await prisma.referral.findUniqueOrThrow({ where: { id: r.id } })).toMatchObject({
      status: 'HR_REVIEW',
      referrerId: ids.employee,
      category: 'GENERAL',
      requisitionId: null,
    });
  });

  it('a linked candidate is used, never changed; no second candidate', async () => {
    const c = await candidate();
    const r = await referral({ linkedCandidateId: c.id });
    const count = await prisma.candidate.count();
    expect((await post(`/${r.id}/process`, { version: 1 })).status).toBe(200);
    expect((await applications(r.id)).map((a) => a.candidateId)).toEqual([c.id]);
    expect(await prisma.candidate.count()).toBe(count);
    expect(await prisma.candidate.findUniqueOrThrow({ where: { id: c.id } })).toEqual(c);
  });

  it('a vacancy referral goes to the vacancy the employee chose', async () => {
    const q = await requisition();
    const r = await referral({ category: 'ACTIVE_VACANCY', requisitionId: q.id });
    expect((await post(`/${r.id}/process`, { version: 1 })).status).toBe(200);
    expect((await applications(r.id))[0]!.requisitionId).toBe(q.id);
  });

  it.each(['phone', 'email'] as const)(
    'same %s as a candidate: warns and changes nothing; HR may confirm it is someone else',
    async (on) => {
      const r = await referral();
      const c = await candidate(
        on === 'phone'
          ? { phoneNormalized: r.phoneNormalized }
          : { emailNormalized: r.emailNormalized },
      );
      const warned = await post(`/${r.id}/process`, { version: 1 });
      expect(warned.status).toBe(409);
      expect(warned.body.error.code).toBe('DUPLICATE_WARNING');
      expect(warned.body.error.message).toContain(c.candidateNo);
      await unchanged(r.id);
      const confirmed = await post(`/${r.id}/process`, { version: 1, confirmNewPerson: true });
      expect(confirmed.status).toBe(200);
      expect((await applications(r.id))[0]!.candidateId).not.toBe(c.id);
    },
  );

  it.each([
    ['not reviewed yet', { status: 'SUBMITTED' }, 422, 'Start the HR review first.'],
    [
      'without a requisition',
      { linkedRequisitionId: null },
      422,
      'Link this referral to a requisition first.',
    ],
    ['rejected', { status: 'REJECTED' }, 409, null],
    ['withdrawn', { status: 'WITHDRAWN' }, 409, null],
    ['joined', { status: 'JOINED' }, 409, null],
  ] as const)('refuses one %s, and says why', async (_label, state, status, reason) => {
    const r = await referral(state);
    expect((await open(r.id)).processBlocked).toBe(reason);
    expect((await post(`/${r.id}/process`, { version: 1 })).status).toBe(status);
    await unchanged(r.id);
  });

  it.each([
    ['not approved by HR', { hrStatus: 'PENDING', recruitmentStatus: 'NOT_STARTED' }],
    ['completed', { recruitmentStatus: 'COMPLETED', positionsFilled: 2 }],
    [
      'cancelled',
      { recruitmentStatus: 'CANCELLED', positionsCancelled: 2, cancellationReason: 'x' },
    ],
  ])('refuses a requisition that is %s', async (_label, state) => {
    const q = await requisition({ recruiterId: null, ...state });
    const r = await referral({ linkedRequisitionId: q.id });
    const people = await prisma.candidate.count();
    expect((await open(r.id)).processBlocked).toMatch(/no longer recruiting/);
    expect((await post(`/${r.id}/process`, { version: 1 })).status).toBe(422);
    await unchanged(r.id);
    expect(await prisma.candidate.count()).toBe(people);
  });

  it('only once; after that the links are fixed, but status and notes still work', async () => {
    const r = await referral();
    const q2 = await requisition();
    const c = await candidate();
    expect((await post(`/${r.id}/process`, { version: 1 })).status).toBe(200);
    for (const [path, body] of [
      ['process', { version: 2 }],
      ['link-candidate', { candidateId: c.id, version: 2 }],
      ['link-candidate', { candidateId: null, version: 2 }],
      ['link-requisition', { requisitionId: q2.id, version: 2 }],
      ['link-requisition', { requisitionId: null, version: 2 }],
    ] as [string, object][]) {
      expect((await post(`/${r.id}/${path}`, body)).status).toBe(409);
    }
    expect(await applications(r.id)).toHaveLength(1);
    expect((await post(`/${r.id}/notes`, { note: 'x', version: 2 })).status).toBe(200);
    expect((await post(`/${r.id}/status`, { status: 'SHORTLISTED', version: 3 })).status).toBe(200);
  });

  it('a candidate already on that requisition is refused; nothing is left behind', async () => {
    const q = await requisition();
    const c = await candidate();
    const first = await referral({ linkedRequisitionId: q.id, linkedCandidateId: c.id });
    const second = await referral({ linkedRequisitionId: q.id, linkedCandidateId: c.id });
    expect((await post(`/${first.id}/process`, { version: 1 })).status).toBe(200);
    const res = await post(`/${second.id}/process`, { version: 1 });
    expect(res.status).toBe(422);
    expect(res.body.error.message).toContain('already being considered');
    await unchanged(second.id);
  });

  it('the employee sees no trace of it, and gets no email', async () => {
    const r = await referral();
    const mine = async () =>
      (await request(app).get(`/api/v1/referrals/mine/${r.id}`).set('X-Dev-User', EMPLOYEE)).body
        .data;
    const before = await mine();
    const res = await post(`/${r.id}/process`, { version: 1 });
    const { candidateNo, requestNo } = (res.body.data as HrReferralDetail).application!;
    const after = await mine();
    expect({ ...after, version: 0 }).toEqual({ ...before, version: 0 });
    expect(JSON.stringify(after)).not.toContain(candidateNo);
    expect(JSON.stringify(after)).not.toContain(requestNo);
    expect(await prisma.notificationOutbox.count({ where: { relatedEntityId: r.id } })).toBe(0);
  });
});

// ---------------------------------------------------------------------------
describe('at the same moment', () => {
  it('two HR users add one referral (both confirming a new person): exactly one application and one candidate', async () => {
    const r = await referral();
    const results = await collide(
      (tx) => tx.$queryRaw`SELECT 1 FROM referrals WHERE id = ${r.id}::uuid FOR UPDATE`,
      [
        () => post(`/${r.id}/process`, { version: 1, confirmNewPerson: true }),
        () => post(`/${r.id}/process`, { version: 1, confirmNewPerson: true }),
      ],
    );
    expect(results.map((x) => x.status).sort()).toEqual([200, 409]);
    expect(await applications(r.id)).toHaveLength(1);
    expect(await prisma.candidate.count({ where: { phoneNormalized: r.phoneNormalized } })).toBe(1);
  });

  it('two referrals of one new person: one candidate; the other is warned', async () => {
    const a = await referral();
    const b = await referral({ phoneNormalized: a.phoneNormalized });
    const results = await collide(
      (tx) =>
        tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`candidate:${a.phoneNormalized}`}, 0))`,
      [
        () => post(`/${a.id}/process`, { version: 1 }),
        () => post(`/${b.id}/process`, { version: 1 }),
      ],
    );
    expect(results.map((x) => x.status).sort()).toEqual([200, 409]);
    expect(await prisma.candidate.count({ where: { phoneNormalized: a.phoneNormalized } })).toBe(1);
  });

  it('two referrals of one linked candidate to one requisition: the second is refused clearly', async () => {
    const q = await requisition();
    const c = await candidate();
    const a = await referral({ linkedRequisitionId: q.id, linkedCandidateId: c.id });
    const b = await referral({ linkedRequisitionId: q.id, linkedCandidateId: c.id });
    const results = await collide(
      (tx) => tx.$queryRaw`SELECT 1 FROM candidates WHERE id = ${c.id}::uuid FOR UPDATE`,
      [
        () => post(`/${a.id}/process`, { version: 1 }),
        () => post(`/${b.id}/process`, { version: 1 }),
      ],
    );
    expect(results.map((x) => x.status).sort()).toEqual([200, 422]);
  });

  it('the requisition is cancelled while HR adds someone: refused', async () => {
    const r = await referral();
    const [res] = await collide(
      async (tx) => {
        await tx.requisition.update({
          where: { id: r.linkedRequisitionId! },
          data: {
            recruitmentStatus: 'CANCELLED',
            positionsCancelled: 2,
            cancellationReason: 'x',
          },
        });
      },
      [() => post(`/${r.id}/process`, { version: 1 })],
    );
    expect(res!.status).toBe(422);
    await unchanged(r.id);
  });
});
