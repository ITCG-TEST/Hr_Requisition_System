/** C1 — adding candidates and recording each step of an application (test database). */
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import type { Request } from 'express';
import type {
  ApplicationOptions,
  CandidateApplication,
  CandidateDetail,
  CurrentUser,
} from '@hr/shared';
import { createApplicationService } from '../../src/candidates/application-service';
import { createCandidateService } from '../../src/candidates/candidate-service';
import { buildTestApp, testPrisma as prisma } from '../http/helpers';

const { app } = buildTestApp();
const HR = 'DEV-0002';
const call = (method: 'get' | 'post' | 'patch', path: string, body?: object, code = HR) => {
  const r = request(app)[method](`/api/v1${path}`).set('X-Dev-User', code);
  return body ? r.send(body) : r;
};
let ids: Record<string, string>;
let opts: ApplicationOptions;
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
    employee: await user('DEV-0004'),
  };
  opts = (await call('get', '/applications/options')).body.data as ApplicationOptions;
});
const requisition = (overrides: object = {}) =>
  prisma.requisition.create({
    data: {
      requestNo: `C1-${randomUUID().slice(0, 8)}`,
      requesterId: ids.employee!,
      departmentId: ids.dept!,
      managerId: ids.manager!,
      requisitionDate: new Date('2026-11-24'),
      jobRoleId: ids.jobRole!,
      locationId: ids.location!,
      domainId: ids.domain!,
      employmentTypeId: ids.employmentType!,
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
let n = 0;
const phone = () => `7${String(520_000_000 + ++n * 6_007).slice(-9)}`;
async function addCandidate(extra: object = {}) {
  const res = await call('post', '/candidates', {
    fullName: `Made Up ${randomUUID().slice(0, 6)}`,
    phone: phone(),
    sourceId: opts.sources[0]!.id,
    receivedDate: '2026-12-01',
    ...extra,
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body.data as CandidateDetail;
}
const appOf = (c: CandidateDetail, requestNo?: string) =>
  c.applications.find((a) => !requestNo || a.requisition?.requestNo === requestNo)!;
async function run(
  a: CandidateApplication,
  path: string,
  body: object,
  method: 'post' | 'patch' = 'post',
) {
  const res = await call(method, `/applications/${a.id}${path}`, { version: a.version, ...body });
  return res;
}
const ok = async (
  a: CandidateApplication,
  path: string,
  body: object,
  method: 'post' | 'patch' = 'post',
) => {
  const res = await run(a, path, body, method);
  expect(res.status, JSON.stringify(res.body)).toBeLessThan(300);
  return appOf(res.body.data as CandidateDetail, a.requisition?.requestNo);
};

describe('adding candidates', () => {
  it('by hand, straight onto a recruiting requisition; same phone warns; recorded', async () => {
    const req = await requisition();
    const p = phone();
    const c = await addCandidate({ phone: p, totalExperienceYears: 3, requisitionId: req.id });
    expect(c).toMatchObject({
      origin: 'DIRECT',
      candidateNo: expect.stringMatching(/^CAN-\d{4}-\d{4}$/),
    });
    expect(c.experienceBand).not.toBeNull();
    const a = appOf(c);
    expect(a).toMatchObject({
      canRecord: true,
      finalDecision: 'IN_PROGRESS',
      canRecordJoining: false,
    });
    expect(a.nextDecisions).toEqual(['SELECTED', 'ON_HOLD', 'REJECTED', 'WITHDRAWN']);

    const twice = await call('post', '/candidates', {
      fullName: 'Same Phone',
      phone: p,
      sourceId: opts.sources[0]!.id,
      receivedDate: '2026-12-01',
    });
    expect(twice.status).toBe(409);
    expect(twice.body.error.code).toBe('DUPLICATE_WARNING');
    const confirmed = await addCandidate({
      fullName: 'Same Phone',
      phone: p,
      confirmNewPerson: true,
    });
    expect(confirmed.id).not.toBe(c.id);
    expect(
      await prisma.auditLog.count({ where: { action: 'candidate.created', entityId: c.id } }),
    ).toBe(1);
  });

  it('refuses: no phone or email, a future date, salary without a period, a requisition not recruiting, twice the same', async () => {
    const bad = async (extra: object) =>
      (
        await call('post', '/candidates', {
          fullName: 'X Y',
          sourceId: opts.sources[0]!.id,
          receivedDate: '2026-12-01',
          ...extra,
        })
      ).status;
    expect(await bad({})).toBe(400);
    expect(await bad({ phone: phone(), receivedDate: '2099-01-01' })).toBe(400);
    expect(await bad({ phone: phone(), currentSalary: 30000 })).toBe(400);
    expect(await bad({ phone: 'abc' })).toBe(400);
    const held = await requisition({ hrStatus: 'NOT_STARTED', recruitmentStatus: 'NOT_STARTED' });
    expect(await bad({ phone: phone(), requisitionId: held.id })).toBe(400);

    const req = await requisition();
    const c = await addCandidate();
    expect(
      (await call('post', `/candidates/${c.id}/applications`, { requisitionId: req.id })).status,
    ).toBe(201);
    const again = await call('post', `/candidates/${c.id}/applications`, { requisitionId: req.id });
    expect(again.status).toBe(422);
  });

  it('salaries only by HR who may see them; employees and admins nothing', async () => {
    const service = createApplicationService(prisma, createCandidateService(prisma));
    const withoutSalaries = {
      id: randomUUID(),
      permissions: ['candidate.manage'],
    } as unknown as CurrentUser;
    await expect(
      service.addCandidate({} as Request, withoutSalaries, {
        fullName: 'X Y',
        phone: phone(),
        sourceId: opts.sources[0]!.id,
        receivedDate: '2026-12-01',
        currentSalary: 1,
        salaryPeriod: 'MONTH',
      }),
    ).rejects.toMatchObject({ status: 403 });
    for (const code of ['DEV-0004', 'DEV-0001', 'DEV-0003']) {
      expect((await call('post', '/candidates', { fullName: 'X Y' }, code)).status).toBe(403);
      expect((await call('get', '/applications/options', undefined, code)).status).toBe(403);
    }
  });
});

describe('an application from start to joining', () => {
  it('screening, interviews, follow-up, decisions, joining fills the requisition', async () => {
    const req = await requisition({ vacancyCount: 2 });
    const c = await addCandidate({ requisitionId: req.id });
    let a = appOf(c);

    expect(
      (await run(a, '/screening', { status: 'SELECTED', screenedOn: '2099-01-01' })).status,
    ).toBe(400);
    a = await ok(a, '/screening', {
      status: 'SELECTED',
      screenedOn: '2026-12-02',
      remarks: 'Good',
    });
    expect(a.screenings[0]).toMatchObject({ status: 'SELECTED', screenedOn: '2026-12-02' });

    const past = new Date(Date.now() - 86_400_000).toISOString();
    a = await ok(a, '/interviews', { scheduledAt: past, interviewerId: ids.manager });
    a = await ok(a, '/interviews', {
      scheduledAt: new Date(Date.now() + 86_400_000).toISOString(),
      externalInterviewerName: 'Outside Panel',
    });
    expect(a.interviews.map((i) => i.round)).toEqual([1, 2]);
    // Round 2 has not happened yet: no result.
    const early = await run(
      a,
      `/interviews/${a.interviews[1]!.id}`,
      { action: 'RESULT', result: 'SELECTED' },
      'patch',
    );
    expect(early.status).toBe(422);
    a = await ok(
      a,
      `/interviews/${a.interviews[0]!.id}`,
      { action: 'RESULT', result: 'SELECTED', remarks: 'Strong' },
      'patch',
    );
    expect(a.interviews[0]).toMatchObject({ status: 'COMPLETED', result: 'SELECTED' });
    a = await ok(a, `/interviews/${a.interviews[1]!.id}`, { action: 'CANCEL' }, 'patch');
    expect(a.interviews[1]!.status).toBe('CANCELLED');
    expect(
      await prisma.interviewFeedback.count({ where: { interviewId: a.interviews[0]!.id } }),
    ).toBe(1);

    a = await ok(a, '/follow-ups', {
      contactedAt: new Date().toISOString(),
      outcome: 'Interested',
      nextFollowUpOn: '2026-12-20',
    });
    expect(a.followUps[0]).toMatchObject({ outcome: 'Interested', nextFollowUpOn: '2026-12-20' });

    // Joining before the offer is accepted: refused.
    expect((await run(a, '/joining', { status: 'JOINED', joiningDate: '2026-12-03' })).status).toBe(
      422,
    );
    // A decision out of order: refused, with what is possible.
    const jump = await run(a, '/decision', { decision: 'OFFER_ACCEPTED' });
    expect(jump.status).toBe(422);
    expect(jump.body.error.message).toMatch(/Selected, On hold, Rejected, Withdrawn/);

    for (const decision of ['SELECTED', 'OFFER_RELEASED', 'OFFER_ACCEPTED']) {
      a = await ok(a, '/decision', { decision });
    }
    expect(a).toMatchObject({ finalDecision: 'OFFER_ACCEPTED', canRecordJoining: true });
    const future = await run(a, '/joining', { status: 'JOINED', joiningDate: '2099-01-01' });
    expect(future.status).toBe(400);
    a = await ok(a, '/joining', { status: 'JOINED', joiningDate: '2026-12-03' });
    expect(a).toMatchObject({ finalDecision: 'JOINED', canRecord: false, nextDecisions: [] });
    expect(a.joining).toMatchObject({ status: 'JOINED', joiningDate: '2026-12-03' });
    expect(a.decisions.map((d) => d.decision)).toEqual([
      'SELECTED',
      'OFFER_RELEASED',
      'OFFER_ACCEPTED',
      'JOINED',
    ]);

    const after = await prisma.requisition.findUniqueOrThrow({ where: { id: req.id } });
    expect(after).toMatchObject({ positionsFilled: 1, recruitmentStatus: 'PARTIALLY_FILLED' });
    // Emails (Level 11): requester and manager told; the company interviewer told, nobody outside.
    const joined = await prisma.notificationOutbox.findMany({
      where: { templateCode: 'CANDIDATE_JOINED', relatedEntityId: req.id },
    });
    expect(joined.map((e) => e.recipientUserId).sort()).toEqual([ids.employee, ids.manager].sort());
    expect(joined[0]!.payload).toMatchObject({ joiningDate: '2026-12-03', filled: 1 });
    const invites = await prisma.notificationOutbox.findMany({
      where: { templateCode: 'INTERVIEW_SCHEDULED', relatedEntityId: a.id },
    });
    expect(invites.map((e) => e.recipientUserId)).toEqual([ids.manager]);
    expect(invites[0]!.payload).toMatchObject({ round: 1, candidateName: expect.any(String) });
    const history = await prisma.requisitionHistory.findFirstOrThrow({
      where: { requisitionId: req.id, eventType: 'POSITION_FILLED' },
    });
    expect(history.changes).toMatchObject({ positionsFilled: { from: 0, to: 1 } });
    // Closed: nothing more on it.
    expect((await run(a, '/follow-ups', { contactedAt: new Date().toISOString() })).status).toBe(
      422,
    );
    expect(
      await prisma.auditLog.count({ where: { entityId: a.id, entityType: 'application' } }),
    ).toBeGreaterThanOrEqual(11);
  });

  it('the last open position: COMPLETED; a further joining is refused', async () => {
    const req = await requisition({
      vacancyCount: 2,
      positionsCancelled: 1,
      cancellationReason: 'budget',
    });
    const accept = async () => {
      let a = appOf(await addCandidate({ requisitionId: req.id }));
      for (const decision of ['SELECTED', 'OFFER_RELEASED', 'OFFER_ACCEPTED'])
        a = await ok(a, '/decision', { decision });
      return a;
    };
    const first = await accept();
    const second = await accept();
    await ok(first, '/joining', { status: 'JOINED', joiningDate: '2026-12-03' });
    expect(
      (await prisma.requisition.findUniqueOrThrow({ where: { id: req.id } })).recruitmentStatus,
    ).toBe('COMPLETED');
    expect(
      await prisma.notificationOutbox.count({
        where: { templateCode: 'REQ_COMPLETED', relatedEntityId: req.id },
      }),
    ).toBe(2);
    // COMPLETED no longer recruits: the second application is closed for steps.
    const late = await run(second, '/joining', { status: 'JOINED', joiningDate: '2026-12-03' });
    expect(late.status).toBe(422);
  });

  it('not joining needs a reason and remarks; rejecting needs a reason; old version refused', async () => {
    const req = await requisition();
    let a = appOf(await addCandidate({ requisitionId: req.id }));
    const stale = { ...a, version: a.version };
    expect((await run(a, '/decision', { decision: 'REJECTED' })).status).toBe(400);
    for (const decision of ['SELECTED', 'OFFER_RELEASED', 'OFFER_ACCEPTED'])
      a = await ok(a, '/decision', { decision });
    expect((await run(stale, '/decision', { decision: 'ON_HOLD', remarks: 'x' })).status).toBe(409);
    expect(
      (
        await run(a, '/joining', {
          status: 'NOT_JOINED',
          nonJoiningReasonId: opts.nonJoiningReasons[0]!.id,
        })
      ).status,
    ).toBe(400);
    a = await ok(a, '/joining', {
      status: 'NOT_JOINED',
      nonJoiningReasonId: opts.nonJoiningReasons[0]!.id,
      remarks: 'Took another offer',
    });
    expect(a).toMatchObject({ finalDecision: 'NOT_JOINED', joining: { status: 'NOT_JOINED' } });
    expect(
      (await prisma.requisition.findUniqueOrThrow({ where: { id: req.id } })).positionsFilled,
    ).toBe(0);
  });

  it('old data is history only; a requisition on hold allows steps but not joining', async () => {
    const owner = await addCandidate();
    const legacy = await prisma.candidateRequisition.create({
      data: {
        candidateId: owner.id,
        isLegacy: true,
        legacyJobRole: 'Old role',
        finalDecision: 'IN_PROGRESS',
        createdById: (await prisma.user.findUniqueOrThrow({ where: { employeeCode: HR } })).id,
      },
    });
    const res = await call('post', `/applications/${legacy.id}/follow-ups`, {
      version: legacy.version,
      contactedAt: new Date().toISOString(),
    });
    expect(res.status).toBe(422);
    expect(res.body.error.message).toBe('Old data is history only: nothing can be recorded on it.');
    const req = await requisition();
    let a = appOf(await addCandidate({ requisitionId: req.id }));
    for (const decision of ['SELECTED', 'OFFER_RELEASED', 'OFFER_ACCEPTED'])
      a = await ok(a, '/decision', { decision });
    await prisma.requisition.update({
      where: { id: req.id },
      data: { recruitmentStatus: 'ON_HOLD' },
    });
    a = await ok(a, '/follow-ups', { contactedAt: new Date().toISOString() });
    expect(a.canRecordJoining).toBe(false);
    expect((await run(a, '/joining', { status: 'JOINED', joiningDate: '2026-12-03' })).status).toBe(
      422,
    );
  });
});
