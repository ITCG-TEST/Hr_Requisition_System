/**
 * Level 6 — raising, listing and viewing requisitions, against the TEST database.
 * Dev Employee (DEV-0004) reports to Dev Manager (DEV-0003).
 */
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import type { RequisitionInput } from '@hr/shared';
import { buildTestApp, testPrisma as prisma } from '../http/helpers';

const { app } = buildTestApp();
const as = (employeeCode: string) => ({ 'X-Dev-User': employeeCode });

let masters: { jobRoleId: string; locationId: string; domainId: string; employmentTypeId: string };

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

const validInput = (overrides: Partial<RequisitionInput> = {}): RequisitionInput => ({
  ...masters,
  hiringType: 'NEW_POSITION',
  priority: 'HIGH',
  vacancyCount: 2,
  minExperienceYears: 3,
  maxExperienceYears: 6,
  salaryBudgetMin: 1_200_000,
  salaryBudgetMax: 1_800_000,
  reasonForHiring: 'Client portal project starts in January.',
  jobDescription: 'Build and maintain the client portal.',
  requiredSkills: ['TypeScript', 'React', 'react', '  Node.js  '],
  ...overrides,
});

const submit = (employeeCode: string, body: unknown) =>
  request(app)
    .post('/api/v1/requisitions')
    .set(as(employeeCode))
    .send(body as object);

async function counterValue(year: number) {
  const row = await prisma.idCounter.findUnique({ where: { prefix_year: { prefix: 'HR', year } } });
  return row?.lastValue ?? 0;
}

// ---------------------------------------------------------------------------
describe('GET /requisitions/form-options', () => {
  it('prefills the requester, their department and manager, and lists the choices', async () => {
    const res = await request(app).get('/api/v1/requisitions/form-options').set(as('DEV-0004'));
    expect(res.status).toBe(200);
    const data = res.body.data;
    expect(data.requester).toMatchObject({
      fullName: 'Dev Employee',
      department: { name: 'Engineering (DEV)' },
      manager: { name: 'Dev Manager' },
    });
    expect(data.blockers).toEqual([]);
    expect(data.today).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(data.jobRoles.map((j: { name: string }) => j.name)).toContain('Software Engineer');
    expect(data.employmentTypes.length).toBeGreaterThan(0);
    expect(data.hiringTypes).toEqual(['NEW_POSITION', 'REPLACEMENT']);
    expect(data.priorities).toEqual(['LOW', 'MEDIUM', 'HIGH', 'URGENT']);
    expect(data.currencies).toEqual({ default: 'INR', allowed: ['INR'] });
  });

  it('warns up front when the person has no reporting manager', async () => {
    const res = await request(app).get('/api/v1/requisitions/form-options').set(as('DEV-0006'));
    expect(res.body.data.requester.manager).toBeNull();
    expect(res.body.data.blockers[0]).toMatch(/no reporting manager/);
  });
});

// ---------------------------------------------------------------------------
describe('POST /requisitions (raise and submit)', () => {
  it('creates HR-YYYY-NNNN, sends it to the manager, and records history, email and audit', async () => {
    const res = await submit('DEV-0004', validInput());
    expect(res.status).toBe(201);
    const r = res.body.data;
    expect(res.headers['location']).toBe(`/api/v1/requisitions/${r.id}`);
    expect(r.requestNo).toMatch(/^HR-\d{4}-\d{4}$/);
    expect(r).toMatchObject({
      managerStatus: 'PENDING',
      hrStatus: 'NOT_STARTED',
      recruitmentStatus: 'NOT_STARTED',
      requester: { name: 'Dev Employee', employeeCode: 'DEV-0004' },
      manager: { name: 'Dev Manager' },
      department: 'Engineering (DEV)',
      jobRole: 'Software Engineer',
      vacancyCount: 2,
      priority: 'HIGH',
      minExperienceYears: 3,
      maxExperienceYears: 6,
      salaryBudgetMin: '1200000.00',
      salaryBudgetMax: '1800000.00',
      salaryCurrency: 'INR',
      requiredSkills: ['TypeScript', 'React', 'Node.js'],
      version: 1,
      positionsFilled: 0,
    });
    expect(r.history).toEqual([
      expect.objectContaining({ eventType: 'SUBMITTED', actor: 'Dev Employee' }),
    ]);

    const email = await prisma.notificationOutbox.findFirstOrThrow({
      where: { relatedEntityId: r.id },
    });
    expect(email).toMatchObject({
      templateCode: 'REQ_SUBMITTED',
      recipientEmail: 'manager@dev.example.com',
      status: 'PENDING',
    });
    expect(email.payload).toMatchObject({ requestNo: r.requestNo, requesterName: 'Dev Employee' });

    const audit = await prisma.auditLog.findMany({
      where: { requestId: String(res.headers['x-request-id']), action: 'requisition.submitted' },
    });
    expect(audit).toHaveLength(1);
    expect(audit[0]?.entityId).toBe(r.id);
  });

  it('salary budget is optional', async () => {
    const res = await submit(
      'DEV-0004',
      validInput({ salaryBudgetMin: null, salaryBudgetMax: undefined }),
    );
    expect(res.status).toBe(201);
    expect(res.body.data.salaryBudgetMin).toBeNull();
  });

  it('400 lists every missing field', async () => {
    const res = await submit('DEV-0004', {});
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    const paths = res.body.error.details.map((d: { path: string }) => d.path);
    for (const field of [
      'jobRoleId',
      'locationId',
      'hiringType',
      'priority',
      'vacancyCount',
      'reasonForHiring',
      'requiredSkills',
    ]) {
      expect(paths).toContain(field);
    }
  });

  it.each([
    ['zero vacancies', { vacancyCount: 0 }, 'vacancyCount'],
    ['fractional vacancies', { vacancyCount: 1.5 }, 'vacancyCount'],
    [
      'min experience above max',
      { minExperienceYears: 7, maxExperienceYears: 2 },
      'maxExperienceYears',
    ],
    ['budget from above budget to', { salaryBudgetMin: 9, salaryBudgetMax: 5 }, 'salaryBudgetMax'],
    ['negative budget', { salaryBudgetMin: -1 }, 'salaryBudgetMin'],
    ['blank reason', { reasonForHiring: '   ' }, 'reasonForHiring'],
    ['no skills', { requiredSkills: [] }, 'requiredSkills'],
    ['unknown priority', { priority: 'ASAP' as never }, 'priority'],
    ['a job role that does not exist', { jobRoleId: randomUUID() }, 'jobRoleId'],
    ['a currency that is not allowed', { salaryCurrency: 'USD' }, 'salaryCurrency'],
  ])('400 for %s', async (_label, overrides, path) => {
    const res = await submit('DEV-0004', validInput(overrides));
    expect(res.status).toBe(400);
    expect(res.body.error.details.map((d: { path: string }) => d.path)).toContain(path);
  });

  it('400 for a list value that has been deactivated by Admin', async () => {
    const old = await prisma.location.create({
      data: { code: `T_OLD_${Date.now()}`, name: `Closed office ${Date.now()}`, isActive: false },
    });
    const res = await submit('DEV-0004', validInput({ locationId: old.id }));
    expect(res.status).toBe(400);
    expect(res.body.error.details).toEqual([
      { path: 'locationId', message: 'This location is not available' },
    ]);
  });

  it('422 without a reporting manager — nothing is saved and no number is used up', async () => {
    const year = Number(
      (
        await request(app).get('/api/v1/requisitions/form-options').set(as('DEV-0004'))
      ).body.data.today.slice(0, 4),
    );
    const before = await counterValue(year);
    const count = await prisma.requisition.count();

    const res = await submit('DEV-0006', validInput());
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('BUSINESS_RULE');
    expect(res.body.error.message).toMatch(/no reporting manager/);
    expect(await prisma.requisition.count()).toBe(count);
    expect(await counterValue(year)).toBe(before);
  });

  it('ignores fields the requester must not set (status, manager, number)', async () => {
    const res = await submit('DEV-0004', {
      ...validInput(),
      managerStatus: 'APPROVED',
      hrStatus: 'APPROVED',
      managerId: randomUUID(),
      requestNo: 'HR-1999-9999',
    });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ managerStatus: 'PENDING', hrStatus: 'NOT_STARTED' });
    expect(res.body.data.manager.name).toBe('Dev Manager');
    expect(res.body.data.requestNo).not.toBe('HR-1999-9999');
  });

  it('FR-REQ-006: 10 people submitting at the same moment get 10 different, consecutive numbers', async () => {
    const results = await Promise.all(
      Array.from({ length: 10 }, () => submit('DEV-0004', validInput())),
    );
    expect(results.every((r) => r.status === 201)).toBe(true);
    const numbers = results
      .map((r) => Number(r.body.data.requestNo.slice(-4)))
      .sort((a, b) => a - b);
    expect(new Set(numbers).size).toBe(10);
    expect(numbers[9]! - numbers[0]!).toBe(9);
  });
});

// ---------------------------------------------------------------------------
describe('GET /requisitions/mine', () => {
  it('lists only my own requisitions, newest first, with paging', async () => {
    const res = await request(app).get('/api/v1/requisitions/mine?pageSize=3').set(as('DEV-0004'));
    expect(res.status).toBe(200);
    const { items, total, page, pageSize } = res.body.data;
    expect({ page, pageSize }).toEqual({ page: 1, pageSize: 3 });
    expect(items).toHaveLength(3);
    expect(total).toBeGreaterThanOrEqual(13);
    const created = items.map((i: { createdAt: string }) => i.createdAt);
    expect([...created].sort().reverse()).toEqual(created);

    const manager = await request(app).get('/api/v1/requisitions/mine').set(as('DEV-0003'));
    expect(manager.body.data.total).toBe(0);
  });

  it('filters open and closed', async () => {
    const created = await submit('DEV-0004', validInput());
    await prisma.requisition.update({
      where: { id: created.body.data.id },
      data: { managerStatus: 'REJECTED' },
    });
    const closed = await request(app)
      .get('/api/v1/requisitions/mine?filter=closed')
      .set(as('DEV-0004'));
    const open = await request(app)
      .get('/api/v1/requisitions/mine?filter=open&pageSize=100')
      .set(as('DEV-0004'));
    const ids = (r: request.Response) => r.body.data.items.map((i: { id: string }) => i.id);
    expect(ids(closed)).toContain(created.body.data.id);
    expect(ids(open)).not.toContain(created.body.data.id);
  });

  it('400 for a page size above 100', async () => {
    const res = await request(app)
      .get('/api/v1/requisitions/mine?pageSize=1000')
      .set(as('DEV-0004'));
    expect(res.status).toBe(400);
  });
});

// ---------------------------------------------------------------------------
describe('GET /requisitions/:id (who may see it)', () => {
  let id: string;
  beforeAll(async () => {
    id = (await submit('DEV-0004', validInput())).body.data.id;
  });

  it.each([
    ['the requester', 'DEV-0004'],
    ['the assigned manager', 'DEV-0003'],
    ['HR', 'DEV-0002'],
  ])('%s can open it', async (_who, code) => {
    const res = await request(app).get(`/api/v1/requisitions/${id}`).set(as(code));
    expect(res.status).toBe(200);
    expect(res.body.data.id).toBe(id);
  });

  it.each([
    ['a different manager', 'DEV-0005'],
    ['the administrator (SEC-004)', 'DEV-0001'],
  ])('%s gets 404 (cannot even tell it exists), and it is audited', async (_who, code) => {
    const res = await request(app).get(`/api/v1/requisitions/${id}`).set(as(code));
    expect(res.status).toBe(404);
    const denied = await prisma.auditLog.findFirst({
      where: { requestId: String(res.headers['x-request-id']), action: 'requisition.view_denied' },
    });
    expect(denied).toMatchObject({ outcome: 'DENIED', entityId: id });
  });

  it('404 for an unknown or malformed id', async () => {
    expect(
      (await request(app).get(`/api/v1/requisitions/${randomUUID()}`).set(as('DEV-0002'))).status,
    ).toBe(404);
    expect((await request(app).get('/api/v1/requisitions/abc').set(as('DEV-0002'))).status).toBe(
      404,
    );
  });

  it('401 when not signed in', async () => {
    expect((await request(app).get(`/api/v1/requisitions/${id}`)).status).toBe(401);
  });
});

// ---------------------------------------------------------------------------
describe('GET /requisitions/mine/summary (dashboard tiles)', () => {
  it('counts my requisitions by where they are', async () => {
    const before = (await request(app).get('/api/v1/requisitions/mine/summary').set(as('DEV-0004')))
      .body.data;
    const created = await submit('DEV-0004', validInput());
    await prisma.requisition.update({
      where: { id: created.body.data.id },
      data: { managerStatus: 'CHANGES_REQUESTED' },
    });
    const after = (await request(app).get('/api/v1/requisitions/mine/summary').set(as('DEV-0004')))
      .body.data;
    expect(after.total).toBe(before.total + 1);
    expect(after.needsYourAction).toBe(before.needsYourAction + 1);
    expect(after.waitingForManager).toBe(before.waitingForManager);
    const list = (
      await request(app).get('/api/v1/requisitions/mine?pageSize=1').set(as('DEV-0004'))
    ).body.data;
    expect(after.total).toBe(list.total);
  });

  it('is zero for someone who has raised nothing', async () => {
    const res = await request(app).get('/api/v1/requisitions/mine/summary').set(as('DEV-0002'));
    expect(res.body.data).toEqual({
      total: 0,
      needsYourAction: 0,
      waitingForManager: 0,
      waitingForHr: 0,
      inRecruitment: 0,
      closed: 0,
    });
  });
});
