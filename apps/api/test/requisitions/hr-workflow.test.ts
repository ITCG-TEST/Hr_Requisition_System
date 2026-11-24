/**
 * Level 9 — HR approval and the "question from HR" loop (test database).
 * DEV-0004 employee → DEV-0003 manager. DEV-0002 = HR.
 * TEST-HR-REQ = an HR person who reports to DEV-0003 (to test "not your own").
 */
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import type { RequisitionInput } from '@hr/shared';
import { buildTestApp, testPrisma as prisma } from '../http/helpers';

const { app } = buildTestApp();
const as = (code: string) => ({ 'X-Dev-User': code });

let masters: Pick<RequisitionInput, 'jobRoleId' | 'locationId' | 'domainId' | 'employmentTypeId'>;

beforeAll(async () => {
  const [jobRole, location, domain, employmentType, dept, manager, hrRole, empRole] =
    await Promise.all([
      prisma.designation.findUniqueOrThrow({ where: { code: 'SOFTWARE_ENGINEER' } }),
      prisma.location.findUniqueOrThrow({ where: { code: 'DEV_HQ' } }),
      prisma.domain.findUniqueOrThrow({ where: { code: 'DEV_SOFTWARE' } }),
      prisma.employmentType.findUniqueOrThrow({ where: { code: 'FULL_TIME' } }),
      prisma.department.findUniqueOrThrow({ where: { code: 'DEV-ENG' } }),
      prisma.user.findUniqueOrThrow({ where: { employeeCode: 'DEV-0003' } }),
      prisma.role.findUniqueOrThrow({ where: { code: 'HR' } }),
      prisma.role.findUniqueOrThrow({ where: { code: 'EMPLOYEE' } }),
    ]);
  masters = {
    jobRoleId: jobRole.id,
    locationId: location.id,
    domainId: domain.id,
    employmentTypeId: employmentType.id,
  };
  const hrRequester = await prisma.user.upsert({
    where: { employeeCode: 'TEST-HR-REQ' },
    update: {},
    create: {
      employeeCode: 'TEST-HR-REQ',
      fullName: 'Test HR Requester',
      email: 'test.hr.requester@dev.example.com',
      departmentId: dept.id,
      managerId: manager.id,
    },
  });
  for (const role of [hrRole, empRole]) {
    await prisma.userRole.upsert({
      where: { userId_roleId: { userId: hrRequester.id, roleId: role.id } },
      update: {},
      create: { userId: hrRequester.id, roleId: role.id },
    });
  }
});

const input = (overrides: Partial<RequisitionInput> = {}): RequisitionInput => ({
  ...masters,
  hiringType: 'NEW_POSITION',
  priority: 'HIGH',
  vacancyCount: 1,
  minExperienceYears: 2,
  maxExperienceYears: 4,
  reasonForHiring: 'Growth',
  jobDescription: 'Build things',
  requiredSkills: ['TypeScript'],
  ...overrides,
});

/** Raise as `requester` and have Dev Manager approve it: it is now with HR. */
async function withHr(requester = 'DEV-0004') {
  const raised = await request(app).post('/api/v1/requisitions').set(as(requester)).send(input());
  expect(raised.status).toBe(201);
  const approved = await request(app)
    .post(`/api/v1/requisitions/${raised.body.data.id}/manager-decision`)
    .set(as('DEV-0003'))
    .send({ decision: 'APPROVED', version: raised.body.data.version });
  expect(approved.status).toBe(200);
  return approved.body.data as { id: string; version: number };
}

const hrDecide = (code: string, id: string, body: object) =>
  request(app).post(`/api/v1/requisitions/${id}/hr-decision`).set(as(code)).send(body);

const emails = (id: string, templateCode: string) =>
  prisma.notificationOutbox.findMany({
    where: { relatedEntityId: id, templateCode },
    orderBy: { recipientEmail: 'asc' },
  });

// ---------------------------------------------------------------------------
describe('HR queue', () => {
  it('BR-003: only manager-approved requisitions reach HR', async () => {
    const withManager = (
      await request(app).post('/api/v1/requisitions').set(as('DEV-0004')).send(input())
    ).body.data;
    const r = await withHr();
    const res = await request(app)
      .get('/api/v1/requisitions/hr-queue?pageSize=100')
      .set(as('DEV-0002'));
    expect(res.status).toBe(200);
    const ids = res.body.data.items.map((i: { id: string }) => i.id);
    expect(ids).toContain(r.id);
    expect(ids).not.toContain(withManager.id);
    expect(res.body.data.items.find((i: { id: string }) => i.id === r.id)).toMatchObject({
      requesterName: 'Dev Employee',
      managerName: 'Dev Manager',
      hrCycle: 1,
      hrStatus: 'PENDING',
    });

    const hrView = await request(app)
      .get(`/api/v1/requisitions/${withManager.id}`)
      .set(as('DEV-0002'));
    expect(hrView.body.data.allowedActions).toEqual([]);
  });

  it('employees and managers have no HR queue (403)', async () => {
    for (const code of ['DEV-0004', 'DEV-0003']) {
      expect((await request(app).get('/api/v1/requisitions/hr-queue').set(as(code))).status).toBe(
        403,
      );
    }
  });
});

// ---------------------------------------------------------------------------
describe('HR decision', () => {
  it('approve: ready for recruitment; requester and manager are emailed', async () => {
    const r = await withHr();
    const view = await request(app).get(`/api/v1/requisitions/${r.id}`).set(as('DEV-0002'));
    expect(view.body.data.allowedActions).toEqual(['HR_DECIDE']);

    const res = await hrDecide('DEV-0002', r.id, { decision: 'APPROVED', version: r.version });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      managerStatus: 'APPROVED',
      hrStatus: 'APPROVED',
      recruitmentStatus: 'APPROVED_FOR_RECRUITMENT',
      allowedActions: ['ASSIGN_RECRUITER', 'HOLD', 'CANCEL_POSITIONS'],
    });
    expect(
      res.body.data.approvals.map(
        (a: { stage: string; decision: string }) => `${a.stage}:${a.decision}`,
      ),
    ).toEqual(['MANAGER:APPROVED', 'HR:APPROVED']);
    expect((await emails(r.id, 'REQ_HR_APPROVED')).map((e) => e.recipientEmail)).toEqual([
      'employee@dev.example.com',
      'manager@dev.example.com',
    ]);
    const audit = await prisma.auditLog.findMany({
      where: { requestId: String(res.headers['x-request-id']), action: 'requisition.hr_decided' },
    });
    expect(audit).toHaveLength(1);
  });

  it('reject needs remarks; requester and manager are told why', async () => {
    const r = await withHr();
    const missing = await hrDecide('DEV-0002', r.id, { decision: 'REJECTED', version: r.version });
    expect(missing.status).toBe(400);
    const res = await hrDecide('DEV-0002', r.id, {
      decision: 'REJECTED',
      remarks: 'Headcount frozen',
      version: r.version,
    });
    expect(res.body.data).toMatchObject({ hrStatus: 'REJECTED', recruitmentStatus: 'NOT_STARTED' });
    const sent = await emails(r.id, 'REQ_HR_REJECTED');
    expect(sent).toHaveLength(2);
    expect(sent[0]?.payload).toMatchObject({ remarks: 'Headcount frozen' });
  });

  it('HR cannot decide before the manager has approved (409)', async () => {
    const raised = (
      await request(app).post('/api/v1/requisitions').set(as('DEV-0004')).send(input())
    ).body.data;
    const res = await hrDecide('DEV-0002', raised.id, {
      decision: 'APPROVED',
      version: raised.version,
    });
    expect(res.status).toBe(409);
    expect(res.body.error.message).toMatch(/not been approved by the manager/);
  });

  it('managers, employees and Admin cannot take the HR decision (403)', async () => {
    const r = await withHr();
    for (const code of ['DEV-0003', 'DEV-0004', 'DEV-0001']) {
      const res = await hrDecide(code, r.id, { decision: 'APPROVED', version: r.version });
      expect(res.status).toBe(403);
    }
  });

  it('an HR person cannot approve their OWN requisition; another HR user can', async () => {
    const r = await withHr('TEST-HR-REQ');
    const own = await request(app).get(`/api/v1/requisitions/${r.id}`).set(as('TEST-HR-REQ'));
    expect(own.body.data.allowedActions).toEqual([]);

    const res = await hrDecide('TEST-HR-REQ', r.id, { decision: 'APPROVED', version: r.version });
    expect(res.status).toBe(403);
    expect(res.body.error.message).toMatch(/own requisition/);
    const [denied] = await prisma.auditLog.findMany({
      where: { requestId: String(res.headers['x-request-id']) },
    });
    expect(denied).toMatchObject({ action: 'requisition.hr_decision_denied', outcome: 'DENIED' });

    const other = await hrDecide('DEV-0002', r.id, { decision: 'APPROVED', version: r.version });
    expect(other.status).toBe(200);
  });

  it('cannot decide twice, or from an out-of-date screen', async () => {
    const r = await withHr();
    expect(
      (await hrDecide('DEV-0002', r.id, { decision: 'APPROVED', version: r.version + 3 })).status,
    ).toBe(409);
    await hrDecide('DEV-0002', r.id, { decision: 'APPROVED', version: r.version });
    const again = await hrDecide('DEV-0002', r.id, {
      decision: 'REJECTED',
      remarks: 'oops',
      version: r.version + 1,
    });
    expect(again.status).toBe(409);
  });
});

// ---------------------------------------------------------------------------
describe('question from HR → requester answers → back to HR only (D-008)', () => {
  it('goes back to HR, not the manager; the manager approval stands; HR round 2', async () => {
    const r = await withHr();
    const asked = await hrDecide('DEV-0002', r.id, {
      decision: 'CLARIFICATION_REQUIRED',
      remarks: 'Is this a replacement for someone who left?',
      version: r.version,
    });
    expect(asked.body.data).toMatchObject({ hrStatus: 'CLARIFICATION_REQUIRED' });
    const toRequester = await emails(r.id, 'REQ_HR_CLARIFICATION');
    expect(toRequester.map((e) => e.recipientEmail)).toEqual(['employee@dev.example.com']);

    const requesterView = await request(app)
      .get(`/api/v1/requisitions/${r.id}`)
      .set(as('DEV-0004'));
    expect(requesterView.body.data.allowedActions).toEqual(['RESUBMIT']);

    const res = await request(app)
      .put(`/api/v1/requisitions/${r.id}`)
      .set(as('DEV-0004'))
      .send({
        ...input({ hiringType: 'REPLACEMENT' }),
        responseNote: 'Yes, replacing a developer who resigned.',
        version: asked.body.data.version,
      });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      managerStatus: 'APPROVED',
      hrStatus: 'PENDING',
      hiringType: 'REPLACEMENT',
    });
    const last = res.body.data.history.at(-1);
    expect(last).toMatchObject({
      eventType: 'RESUBMITTED_TO_HR',
      remarks: 'Yes, replacing a developer who resigned.',
    });

    // Manager is NOT asked again; HR is.
    expect(await emails(r.id, 'REQ_SUBMITTED')).toHaveLength(1);
    expect((await emails(r.id, 'REQ_RESUBMITTED_TO_HR')).map((e) => e.recipientEmail)).toContain(
      'hr@dev.example.com',
    );
    const managerDecisions = await prisma.requisitionApproval.count({
      where: { requisitionId: r.id, stage: 'MANAGER' },
    });
    expect(managerDecisions).toBe(1);

    // HR decides round 2.
    const round2 = await hrDecide('DEV-0002', r.id, {
      decision: 'APPROVED',
      version: res.body.data.version,
    });
    expect(round2.status).toBe(200);
    const hrRounds = round2.body.data.approvals
      .filter((a: { stage: string }) => a.stage === 'HR')
      .map((a: { cycle: number; decision: string }) => `${a.cycle}:${a.decision}`);
    expect(hrRounds).toEqual(['1:CLARIFICATION_REQUIRED', '2:APPROVED']);
  });
});
