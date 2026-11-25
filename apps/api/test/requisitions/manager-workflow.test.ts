/**
 * Level 8 — manager approval and resubmission (test database).
 * Dev Employee (DEV-0004) → manager Dev Manager (DEV-0003). Dev HR = DEV-0002.
 * Dev Other Manager (DEV-0005) manages nobody here.
 */
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import type { RequisitionInput } from '@hr/shared';
import { buildTestApp, testPrisma as prisma } from '../http/helpers';

const { app } = buildTestApp();
const as = (code: string) => ({ 'X-Dev-User': code });

let masters: Pick<RequisitionInput, 'jobRoleId' | 'locationId' | 'domainId' | 'employmentTypeId'>;
beforeAll(async () => {
  const [jobRole, location, domain, employmentType] = await Promise.all([
    prisma.designation.findUniqueOrThrow({ where: { code: 'SOFTWARE_ENGINEER' } }),
    prisma.location.findUniqueOrThrow({ where: { code: 'DEV_HQ' } }),
    prisma.domain.findUniqueOrThrow({ where: { code: 'DEV_SOFTWARE' } }),
    prisma.employmentType.findUniqueOrThrow({ where: { code: 'FULL_TIME' } }),
  ]);
  masters = {
    jobRoleId: jobRole.id,
    locationId: location.id,
    domainId: domain.id,
    employmentTypeId: employmentType.id,
  };
});

const input = (overrides: Partial<RequisitionInput> = {}): RequisitionInput => ({
  ...masters,
  hiringType: 'NEW_POSITION',
  priority: 'MEDIUM',
  vacancyCount: 1,
  minExperienceYears: 2,
  maxExperienceYears: 4,
  reasonForHiring: 'Growth',
  jobDescription: 'Build things',
  requiredSkills: ['TypeScript'],
  ...overrides,
});

async function raise() {
  const res = await request(app).post('/api/v1/requisitions').set(as('DEV-0004')).send(input());
  expect(res.status).toBe(201);
  return res.body.data as { id: string; version: number; requestNo: string };
}

const decide = (code: string, id: string, body: object) =>
  request(app).post(`/api/v1/requisitions/${id}/manager-decision`).set(as(code)).send(body);

const auditFor = (res: request.Response) =>
  prisma.auditLog.findMany({ where: { requestId: String(res.headers['x-request-id']) } });

// ---------------------------------------------------------------------------
describe('manager queue', () => {
  it('shows only requisitions waiting for ME, oldest first', async () => {
    const a = await raise();
    const b = await raise();
    const res = await request(app)
      .get('/api/v1/requisitions/manager-queue?pageSize=100')
      .set(as('DEV-0003'));
    expect(res.status).toBe(200);
    const ids = res.body.data.items.map((i: { id: string }) => i.id);
    expect(ids.indexOf(a.id)).toBeLessThan(ids.indexOf(b.id));
    expect(res.body.data.items[0]).toMatchObject({
      requesterName: 'Dev Employee',
      managerCycle: 1,
    });

    const other = await request(app).get('/api/v1/requisitions/manager-queue').set(as('DEV-0005'));
    expect(other.body.data.total).toBe(0);
  });

  it('employees and HR do not have a manager queue (403)', async () => {
    for (const code of ['DEV-0004', 'DEV-0002']) {
      const res = await request(app).get('/api/v1/requisitions/manager-queue').set(as(code));
      expect(res.status).toBe(403);
    }
  });

  it('the requisition tells the assigned manager they may decide, and nobody else', async () => {
    const r = await raise();
    const manager = await request(app).get(`/api/v1/requisitions/${r.id}`).set(as('DEV-0003'));
    expect(manager.body.data.allowedActions).toEqual(['MANAGER_DECIDE']);
    const requester = await request(app).get(`/api/v1/requisitions/${r.id}`).set(as('DEV-0004'));
    expect(requester.body.data.allowedActions).toEqual(['CANCEL']);
    const hr = await request(app).get(`/api/v1/requisitions/${r.id}`).set(as('DEV-0002'));
    expect(hr.body.data.allowedActions).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
describe('manager decision', () => {
  it('approve: goes to HR, with decision, history, emails to HR and audit', async () => {
    const r = await raise();
    const res = await decide('DEV-0003', r.id, { decision: 'APPROVED', version: r.version });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      managerStatus: 'APPROVED',
      hrStatus: 'PENDING',
      version: r.version + 1,
      allowedActions: [],
    });
    expect(res.body.data.approvals).toEqual([
      expect.objectContaining({
        stage: 'MANAGER',
        cycle: 1,
        decision: 'APPROVED',
        actor: 'Dev Manager',
      }),
    ]);
    expect(res.body.data.history.map((h: { eventType: string }) => h.eventType)).toEqual([
      'SUBMITTED',
      'MANAGER_APPROVED',
    ]);
    const emails = await prisma.notificationOutbox.findMany({
      where: { relatedEntityId: r.id, templateCode: 'REQ_MANAGER_APPROVED' },
    });
    // Every active HR user is emailed (other test files may add HR users).
    const hrUsers = await prisma.user.findMany({
      where: { isActive: true, roles: { some: { role: { code: 'HR' } } } },
      select: { email: true },
    });
    expect(emails.map((e) => e.recipientEmail).sort()).toEqual(hrUsers.map((u) => u.email).sort());
    expect(emails.map((e) => e.recipientEmail)).toContain('hr@dev.example.com');
    expect((await auditFor(res)).map((a) => a.action)).toContain('requisition.manager_decided');
  });

  it('reject: needs remarks (BR-017); the requester is emailed with them', async () => {
    const r = await raise();
    const missing = await decide('DEV-0003', r.id, { decision: 'REJECTED', version: r.version });
    expect(missing.status).toBe(400);
    expect(missing.body.error.details).toEqual([
      { path: 'remarks', message: 'Please say why you are rejecting it' },
    ]);
    const blank = await decide('DEV-0003', r.id, {
      decision: 'REJECTED',
      remarks: '   ',
      version: r.version,
    });
    expect(blank.status).toBe(400);

    const res = await decide('DEV-0003', r.id, {
      decision: 'REJECTED',
      remarks: 'No budget this quarter',
      version: r.version,
    });
    expect(res.body.data).toMatchObject({ managerStatus: 'REJECTED', hrStatus: 'NOT_STARTED' });
    const email = await prisma.notificationOutbox.findFirstOrThrow({
      where: { relatedEntityId: r.id, templateCode: 'REQ_MANAGER_REJECTED' },
    });
    expect(email.recipientEmail).toBe('employee@dev.example.com');
    expect(email.payload).toMatchObject({ remarks: 'No budget this quarter' });
  });

  it('BR-001: a different manager cannot decide — 404 (cannot see it), audited as DENIED', async () => {
    const r = await raise();
    const res = await decide('DEV-0005', r.id, { decision: 'APPROVED', version: r.version });
    expect(res.status).toBe(404);
    const [denied] = await auditFor(res);
    expect(denied).toMatchObject({
      action: 'requisition.manager_decision_denied',
      outcome: 'DENIED',
    });
    const unchanged = await prisma.requisition.findUniqueOrThrow({ where: { id: r.id } });
    expect(unchanged.managerStatus).toBe('PENDING');
  });

  it('the requester cannot approve their own request; HR and Admin cannot act as manager', async () => {
    const r = await raise();
    for (const code of ['DEV-0004', 'DEV-0002', 'DEV-0001']) {
      const res = await decide(code, r.id, { decision: 'APPROVED', version: r.version });
      expect(res.status).toBe(403);
    }
    expect(
      (await prisma.requisition.findUniqueOrThrow({ where: { id: r.id } })).managerStatus,
    ).toBe('PENDING');
  });

  it('a decision cannot be made twice', async () => {
    const r = await raise();
    await decide('DEV-0003', r.id, { decision: 'APPROVED', version: r.version });
    const again = await decide('DEV-0003', r.id, {
      decision: 'REJECTED',
      remarks: 'changed my mind',
      version: r.version + 1,
    });
    expect(again.status).toBe(409);
    expect(again.body.error.message).toMatch(/already been decided/);
  });

  it('an out-of-date screen (old version) is refused with "reload"', async () => {
    const r = await raise();
    const res = await decide('DEV-0003', r.id, { decision: 'APPROVED', version: r.version + 5 });
    expect(res.status).toBe(409);
    expect(res.body.error.message).toMatch(/reload/);
  });

  it('approve and reject clicked at the same moment: exactly one wins, one decision row', async () => {
    const r = await raise();
    const results = await Promise.all([
      decide('DEV-0003', r.id, { decision: 'APPROVED', version: r.version }),
      decide('DEV-0003', r.id, { decision: 'REJECTED', remarks: 'no', version: r.version }),
      decide('DEV-0003', r.id, { decision: 'APPROVED', version: r.version }),
    ]);
    expect(results.filter((x) => x.status === 200)).toHaveLength(1);
    expect(results.filter((x) => x.status === 409)).toHaveLength(2);
    expect(await prisma.requisitionApproval.count({ where: { requisitionId: r.id } })).toBe(1);
    expect(await prisma.requisitionHistory.count({ where: { requisitionId: r.id } })).toBe(2);
  });
});

// ---------------------------------------------------------------------------
describe('changes requested → edit → resubmit', () => {
  it('goes back to the same manager as round 2; round 1 stays in the history', async () => {
    const r = await raise();
    const asked = await decide('DEV-0003', r.id, {
      decision: 'CHANGES_REQUESTED',
      remarks: 'Please make it 2 vacancies',
      version: r.version,
    });
    expect(asked.body.data).toMatchObject({ managerStatus: 'CHANGES_REQUESTED' });
    const forRequester = await request(app).get(`/api/v1/requisitions/${r.id}`).set(as('DEV-0004'));
    expect(forRequester.body.data.allowedActions).toEqual(['RESUBMIT', 'CANCEL']);

    const res = await request(app)
      .put(`/api/v1/requisitions/${r.id}`)
      .set(as('DEV-0004'))
      .send({ ...input({ vacancyCount: 2 }), version: asked.body.data.version });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      managerStatus: 'PENDING',
      vacancyCount: 2,
      manager: { name: 'Dev Manager' },
      allowedActions: ['CANCEL'],
    });
    const history = res.body.data.history.map((h: { eventType: string }) => h.eventType);
    expect(history).toEqual(['SUBMITTED', 'MANAGER_CHANGES_REQUESTED', 'RESUBMITTED']);

    const resubmitted = await prisma.requisitionHistory.findFirstOrThrow({
      where: { requisitionId: r.id, eventType: 'RESUBMITTED' },
    });
    expect(resubmitted.changes).toEqual({
      cycle: 2,
      fields: { vacancyCount: { from: '1', to: '2' } },
    });

    // Round 2 can now be decided; round 1's decision is kept.
    const round2 = await decide('DEV-0003', r.id, {
      decision: 'APPROVED',
      version: res.body.data.version,
    });
    expect(round2.status).toBe(200);
    expect(
      round2.body.data.approvals.map((a: { cycle: number; decision: string }) => [
        a.cycle,
        a.decision,
      ]),
    ).toEqual([
      [1, 'CHANGES_REQUESTED'],
      [2, 'APPROVED'],
    ]);
    const submittedEmails = await prisma.notificationOutbox.count({
      where: { relatedEntityId: r.id, templateCode: 'REQ_SUBMITTED' },
    });
    expect(submittedEmails).toBe(2);
  });

  it('cannot edit when changes were not asked for (409), or someone else’s (404)', async () => {
    const r = await raise();
    const notAsked = await request(app)
      .put(`/api/v1/requisitions/${r.id}`)
      .set(as('DEV-0004'))
      .send({ ...input(), version: r.version });
    expect(notAsked.status).toBe(409);

    await decide('DEV-0003', r.id, {
      decision: 'CHANGES_REQUESTED',
      remarks: 'x',
      version: r.version,
    });
    const notMine = await request(app)
      .put(`/api/v1/requisitions/${r.id}`)
      .set(as('DEV-0003'))
      .send({ ...input(), version: r.version + 1 });
    expect(notMine.status).toBe(404);
  });

  it('the edited form is validated like a new one', async () => {
    const r = await raise();
    await decide('DEV-0003', r.id, {
      decision: 'CHANGES_REQUESTED',
      remarks: 'x',
      version: r.version,
    });
    const res = await request(app)
      .put(`/api/v1/requisitions/${r.id}`)
      .set(as('DEV-0004'))
      .send({ ...input({ vacancyCount: 0 }), version: r.version + 1 });
    expect(res.status).toBe(400);
    expect(res.body.error.details.map((d: { path: string }) => d.path)).toContain('vacancyCount');
  });
});
