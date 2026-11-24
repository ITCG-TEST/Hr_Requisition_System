/**
 * Level 10 — recruitment tracking after both approvals (test database).
 * DEV-0004 employee → DEV-0003 manager → DEV-0002 HR.
 */
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import type { RequisitionDetail, RequisitionInput } from '@hr/shared';
import { buildTestApp, testPrisma as prisma } from '../http/helpers';

const { app } = buildTestApp();
const as = (code: string) => ({ 'X-Dev-User': code });
const HR = 'DEV-0002';

let masters: Pick<RequisitionInput, 'jobRoleId' | 'locationId' | 'domainId' | 'employmentTypeId'>;
let hrId: string;
let employeeId: string;

beforeAll(async () => {
  const [jobRole, location, domain, employmentType, hr, employee] = await Promise.all([
    prisma.designation.findUniqueOrThrow({ where: { code: 'SOFTWARE_ENGINEER' } }),
    prisma.location.findUniqueOrThrow({ where: { code: 'DEV_HQ' } }),
    prisma.domain.findUniqueOrThrow({ where: { code: 'DEV_SOFTWARE' } }),
    prisma.employmentType.findUniqueOrThrow({ where: { code: 'FULL_TIME' } }),
    prisma.user.findUniqueOrThrow({ where: { employeeCode: HR } }),
    prisma.user.findUniqueOrThrow({ where: { employeeCode: 'DEV-0004' } }),
  ]);
  masters = {
    jobRoleId: jobRole.id,
    locationId: location.id,
    domainId: domain.id,
    employmentTypeId: employmentType.id,
  };
  hrId = hr.id;
  employeeId = employee.id;
});

async function post(code: string, path: string, body: object) {
  return request(app).post(`/api/v1/requisitions${path}`).set(as(code)).send(body);
}

async function withHr(vacancyCount = 2): Promise<RequisitionDetail> {
  const raised = await post('DEV-0004', '', {
    ...masters,
    hiringType: 'NEW_POSITION',
    priority: 'HIGH',
    vacancyCount,
    minExperienceYears: 1,
    maxExperienceYears: 3,
    reasonForHiring: 'Growth',
    jobDescription: 'Build things',
    requiredSkills: ['TypeScript'],
  });
  expect(raised.status).toBe(201);
  const r = raised.body.data as RequisitionDetail;
  const approved = await post('DEV-0003', `/${r.id}/manager-decision`, {
    decision: 'APPROVED',
    version: r.version,
  });
  expect(approved.status).toBe(200);
  return approved.body.data as RequisitionDetail;
}

async function approved(vacancyCount = 2): Promise<RequisitionDetail> {
  const r = await withHr(vacancyCount);
  const res = await post(HR, `/${r.id}/hr-decision`, { decision: 'APPROVED', version: r.version });
  expect(res.status).toBe(200);
  return res.body.data as RequisitionDetail;
}

const act = (r: { id: string; version: number }, body: object, code = HR) =>
  post(code, `/${r.id}/recruitment-action`, { version: r.version, ...body });

/** Do an action that must succeed; returns the new state. */
async function did(r: RequisitionDetail, body: object): Promise<RequisitionDetail> {
  const res = await act(r, body);
  expect(res.body.error?.message).toBeUndefined();
  expect(res.status).toBe(200);
  return res.body.data as RequisitionDetail;
}

const started = async (vacancies = 2) =>
  did(await approved(vacancies), { action: 'ASSIGN_RECRUITER', recruiterId: hrId });

const emails = (id: string, templateCode: string) =>
  prisma.notificationOutbox.findMany({
    where: { relatedEntityId: id, templateCode },
    orderBy: { recipientEmail: 'asc' },
  });

// ---------------------------------------------------------------------------
describe('assigning a recruiter', () => {
  it('starts recruitment, emails the recruiter, and records history and audit', async () => {
    const r = await approved();
    const res = await act(r, { action: 'ASSIGN_RECRUITER', recruiterId: hrId });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      recruitmentStatus: 'IN_PROGRESS',
      recruiter: { name: 'Dev HR' },
      version: r.version + 1,
    });
    expect(res.body.data.history.at(-1)).toMatchObject({
      eventType: 'RECRUITER_ASSIGNED',
      remarks: 'Dev HR',
    });
    expect((await emails(r.id, 'RECRUITER_ASSIGNED')).map((e) => e.recipientEmail)).toEqual([
      'hr@dev.example.com',
    ]);
    const row = await prisma.requisition.findUniqueOrThrow({ where: { id: r.id } });
    expect(row.recruitmentStartedOn).not.toBeNull();
    const audit = await prisma.auditLog.findMany({
      where: { requestId: String(res.headers['x-request-id']) },
    });
    expect(audit.map((a) => a.action)).toContain('requisition.recruiter_assigned');
  });

  it('only someone who may manage recruitment can be the recruiter', async () => {
    const r = await approved();
    const res = await act(r, { action: 'ASSIGN_RECRUITER', recruiterId: employeeId });
    expect(res.status).toBe(400);
    expect(res.body.error.details[0].path).toBe('recruiterId');
    const list = await request(app).get('/api/v1/requisitions/recruiters').set(as(HR));
    const ids = list.body.data.map((u: { id: string }) => u.id);
    expect(ids).toContain(hrId);
    expect(ids).not.toContain(employeeId);
  });

  it('choosing the same recruiter again is refused', async () => {
    const r = await started();
    expect((await act(r, { action: 'ASSIGN_RECRUITER', recruiterId: hrId })).status).toBe(422);
  });

  it('BR-004: nothing is possible before HR has approved', async () => {
    const r = await withHr();
    const res = await act(r, { action: 'ASSIGN_RECRUITER', recruiterId: hrId });
    expect(res.status).toBe(409);
  });
});

// ---------------------------------------------------------------------------
describe('publishing for referrals', () => {
  it('needs active recruitment, and can be undone', async () => {
    const ready = await approved();
    expect(ready.allowedActions).not.toContain('PUBLISH');
    expect((await act(ready, { action: 'PUBLISH' })).status).toBe(409);

    const r = await did(ready, { action: 'ASSIGN_RECRUITER', recruiterId: hrId });
    expect(r.allowedActions).toContain('PUBLISH');
    const published = await did(r, { action: 'PUBLISH' });
    expect(published.isPublished).toBe(true);
    const row = await prisma.requisition.findUniqueOrThrow({ where: { id: r.id } });
    expect(row.publishedById).toBe(hrId);
    expect((await did(published, { action: 'UNPUBLISH' })).isPublished).toBe(false);
  });
});

// ---------------------------------------------------------------------------
describe('hold and resume', () => {
  it('hold needs a reason; resume returns to where it was', async () => {
    const r = await started();
    expect((await act(r, { action: 'HOLD', reason: '  ' })).status).toBe(400);
    const held = await did(r, { action: 'HOLD', reason: 'Budget review' });
    expect(held.recruitmentStatus).toBe('ON_HOLD');
    expect(held.allowedActions).not.toContain('PUBLISH');
    expect((await did(held, { action: 'RESUME' })).recruitmentStatus).toBe('IN_PROGRESS');
  });

  it('resuming without a recruiter goes back to "ready to recruit"', async () => {
    const held = await did(await approved(), { action: 'HOLD', reason: 'Wait' });
    expect((await did(held, { action: 'RESUME' })).recruitmentStatus).toBe(
      'APPROVED_FOR_RECRUITMENT',
    );
  });
});

// ---------------------------------------------------------------------------
describe('cancelling positions and closing (BR-008, BR-009)', () => {
  it('cancelling some positions keeps recruitment going', async () => {
    const r = await did(await started(3), {
      action: 'CANCEL_POSITIONS',
      count: 1,
      reason: 'Team smaller than planned',
    });
    expect(r).toMatchObject({ recruitmentStatus: 'IN_PROGRESS', positionsCancelled: 1 });
    expect((await emails(r.id, 'REQ_POSITIONS_CANCELLED')).map((e) => e.recipientEmail)).toEqual([
      'employee@dev.example.com',
      'manager@dev.example.com',
    ]);
  });

  it('cannot cancel more than are open, or without a reason', async () => {
    const r = await started(2);
    const tooMany = await act(r, { action: 'CANCEL_POSITIONS', count: 3, reason: 'x' });
    expect(tooMany.status).toBe(400);
    expect(tooMany.body.error.details[0].message).toMatch(/Only 2 positions/);
    expect((await act(r, { action: 'CANCEL_POSITIONS', count: 1 })).status).toBe(400);
  });

  it('cancelling every position cancels the requisition and unpublishes it; then it can be closed', async () => {
    const published = await did(await started(2), { action: 'PUBLISH' });
    const cancelled = await did(published, {
      action: 'CANCEL_POSITIONS',
      count: 2,
      reason: 'Project stopped',
    });
    expect(cancelled).toMatchObject({ recruitmentStatus: 'CANCELLED', isPublished: false });
    expect(cancelled.allowedActions).toEqual(['CLOSE']);
    const closed = await did(cancelled, { action: 'CLOSE', reason: 'Nothing left to do' });
    expect(closed.recruitmentStatus).toBe('CLOSED');
    expect(closed.allowedActions).toEqual([]);
  });

  it('if some positions were already filled, cancelling the rest completes it', async () => {
    const r = await started(2);
    // Joining arrives with the candidate features; set the result directly.
    await prisma.requisition.update({
      where: { id: r.id },
      data: { positionsFilled: 1, recruitmentStatus: 'PARTIALLY_FILLED' },
    });
    const done = await did(r, { action: 'CANCEL_POSITIONS', count: 1, reason: 'Enough people' });
    expect(done.recruitmentStatus).toBe('COMPLETED');
    expect(await emails(r.id, 'REQ_COMPLETED')).toHaveLength(2);
  });

  it('cannot close while positions are still open', async () => {
    const r = await started();
    expect((await act(r, { action: 'CLOSE', reason: 'done' })).status).toBe(409);
  });
});

// ---------------------------------------------------------------------------
describe('who may do it', () => {
  it.each([
    ['employee (the requester)', 'DEV-0004'],
    ['manager', 'DEV-0003'],
    ['admin', 'DEV-0001'],
    ['super admin', 'DEV-0007'],
  ])('%s gets 403 on every action, audited; nothing changes', async (_who, code) => {
    const r = await started();
    const bodies = [
      { action: 'ASSIGN_RECRUITER', recruiterId: hrId },
      { action: 'PUBLISH' },
      { action: 'HOLD', reason: 'x' },
      { action: 'CANCEL_POSITIONS', count: 1, reason: 'x' },
    ];
    for (const body of bodies) {
      const res = await act(r, body, code);
      expect(res.status).toBe(403);
      const audit = await prisma.auditLog.findFirst({
        where: { requestId: String(res.headers['x-request-id']), outcome: 'DENIED' },
      });
      expect(audit).not.toBeNull();
    }
    const row = await prisma.requisition.findUniqueOrThrow({ where: { id: r.id } });
    expect(row.version).toBe(r.version);
    expect((await request(app).get('/api/v1/requisitions/recruitment').set(as(code))).status).toBe(
      403,
    );
  });

  it('an out-of-date screen is refused; two people at once: one wins', async () => {
    const r = await started();
    expect((await act({ ...r, version: r.version - 1 }, { action: 'PUBLISH' })).status).toBe(409);
    const results = await Promise.all([
      act(r, { action: 'PUBLISH' }),
      act(r, { action: 'HOLD', reason: 'Wait' }),
      act(r, { action: 'CANCEL_POSITIONS', count: 1, reason: 'Fewer' }),
    ]);
    expect(results.map((x) => x.status).sort()).toEqual([200, 409, 409]);
  });
});

// ---------------------------------------------------------------------------
describe('recruitment list', () => {
  it('filters by where the requisition is', async () => {
    const waiting = await withHr();
    const unassigned = await approved();
    const mine = await started();
    const held = await did(await started(), { action: 'HOLD', reason: 'Wait' });
    const finished = await did(await started(1), {
      action: 'CANCEL_POSITIONS',
      count: 1,
      reason: 'Stopped',
    });
    const ids = async (filter: string) =>
      (
        await request(app)
          .get(`/api/v1/requisitions/recruitment?filter=${filter}&pageSize=100`)
          .set(as(HR))
      ).body.data.items.map((i: { id: string }) => i.id) as string[];

    expect(await ids('unassigned')).toContain(unassigned.id);
    expect(await ids('unassigned')).not.toContain(mine.id);
    expect(await ids('mine')).toEqual(expect.arrayContaining([mine.id, held.id]));
    expect(await ids('active')).toEqual(expect.arrayContaining([unassigned.id, mine.id]));
    expect(await ids('active')).not.toContain(held.id);
    expect(await ids('on_hold')).toContain(held.id);
    expect(await ids('finished')).toContain(finished.id);
    for (const f of ['unassigned', 'mine', 'active', 'on_hold', 'finished']) {
      expect(await ids(f)).not.toContain(waiting.id); // BR-004: not approved by HR yet
    }
  });
});
