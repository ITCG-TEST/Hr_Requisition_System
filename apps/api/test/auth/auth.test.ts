/**
 * Level 5 — sign-in (dev and Microsoft modes), roles/permissions and audit.
 * Uses the real database with the seeded "Dev …" users.
 *
 * Test-only data: one deactivated user `TEST-AUTH-INACTIVE` is created (and kept,
 * hidden from the picker); DEV-0006's Microsoft link is reset before and after.
 */
import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { MAIN_DEV_LOGINS, PERMISSIONS } from '@hr/shared';
import { requirePermission } from '../../src/auth/require-permission';
import { buildTestApp, testPrisma as prisma } from '../http/helpers';
import { makeToken, verifyTestToken } from './tokens';

const LINK_USER = 'DEV-0006'; // Dev Employee Without Manager — used for first-sign-in linking
const LINK_EMAIL = 'no.manager@dev.example.com';
const INACTIVE = 'TEST-AUTH-INACTIVE';
const INACTIVE_EMAIL = 'test.auth.inactive@dev.example.com';

function protectedTestRoutes() {
  const router = Router();
  router.get('/test/hr-only', requirePermission('requisition.approve_hr'), (_req, res) => {
    res.json({ data: 'hr ok' });
  });
  return router;
}

const devApp = () => buildTestApp({ protectedRoutes: protectedTestRoutes() }).app;
const entraApp = () => buildTestApp({ authMode: 'entra', verifyEntraToken: verifyTestToken }).app;

async function auditFor(res: request.Response) {
  return prisma.auditLog.findMany({
    where: { requestId: String(res.headers['x-request-id']) },
    orderBy: { occurredAt: 'asc' },
  });
}

async function userId(employeeCode: string) {
  return (await prisma.user.findUniqueOrThrow({ where: { employeeCode } })).id;
}

beforeAll(async () => {
  const department = await prisma.department.findFirstOrThrow({ where: { code: 'DEV-ENG' } });
  await prisma.user.upsert({
    where: { employeeCode: INACTIVE },
    update: { isActive: false, entraObjectId: null },
    create: {
      employeeCode: INACTIVE,
      fullName: 'Test Deactivated User',
      email: INACTIVE_EMAIL,
      departmentId: department.id,
      isActive: false,
    },
  });
  const employeeRole = await prisma.role.findUniqueOrThrow({ where: { code: 'EMPLOYEE' } });
  const inactiveId = await userId(INACTIVE);
  await prisma.userRole.upsert({
    where: { userId_roleId: { userId: inactiveId, roleId: employeeRole.id } },
    update: {},
    create: { userId: inactiveId, roleId: employeeRole.id },
  });
});

afterAll(async () => {
  await prisma.user.update({ where: { employeeCode: LINK_USER }, data: { entraObjectId: null } });
});

// ---------------------------------------------------------------------------
describe('dev mode sign-in', () => {
  it('lists the test users for the picker without signing in', async () => {
    const res = await request(devApp()).get('/api/v1/auth/dev-users');
    expect(res.status).toBe(200);
    const devUsers = res.body.data.filter((u: { employeeCode: string }) =>
      u.employeeCode.startsWith('DEV-'),
    );
    expect(devUsers.map((u: { employeeCode: string }) => u.employeeCode)).toEqual([
      'DEV-0001',
      'DEV-0002',
      'DEV-0003',
      'DEV-0004',
      'DEV-0005',
      'DEV-0006',
      'DEV-0007',
    ]);
    expect(devUsers[3]).toEqual({
      employeeCode: 'DEV-0004',
      fullName: 'Dev Employee',
      designation: 'Software Engineer',
      roles: ['EMPLOYEE'],
    });
    // The five main logins exist, one per role.
    const roleOf = (code: string) =>
      devUsers
        .find((u: { employeeCode: string }) => u.employeeCode === code)
        .roles.filter((r: string) => r !== 'EMPLOYEE')[0] ?? 'EMPLOYEE';
    expect(MAIN_DEV_LOGINS.map(roleOf)).toEqual([
      'EMPLOYEE',
      'MANAGER',
      'HR',
      'ADMIN',
      'SUPER_ADMIN',
    ]);
    // Deactivated people never appear in the picker.
    expect(JSON.stringify(res.body)).not.toContain(INACTIVE);
  });

  it('401 without a signed-in user', async () => {
    const res = await request(devApp()).get('/api/v1/auth/me');
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHENTICATED');
  });

  it('401 for an unknown test user', async () => {
    const res = await request(devApp()).get('/api/v1/auth/me').set('X-Dev-User', 'NOBODY-1');
    expect(res.status).toBe(401);
  });

  it('unknown endpoints are 401 when signed out, so they reveal nothing', async () => {
    const res = await request(devApp()).get('/api/v1/requisitions');
    expect(res.status).toBe(401);
  });

  it('tells the web app which sign-in to show, without signing in', async () => {
    const dev = await request(devApp()).get('/api/v1/auth/config');
    expect(dev.body).toEqual({ data: { mode: 'dev' } });
    const entra = await request(entraApp()).get('/api/v1/auth/config');
    expect(entra.body).toEqual({ data: { mode: 'entra' } });
    // The test-user list does not exist at all in Microsoft mode.
    expect((await request(entraApp()).get('/api/v1/auth/dev-users')).status).toBe(401);
  });

  it('health checks stay public', async () => {
    expect((await request(devApp()).get('/api/v1/health')).status).toBe(200);
  });

  it('GET /auth/me returns the employee, their manager and exactly the employee permissions', async () => {
    const res = await request(devApp()).get('/api/v1/auth/me').set('X-Dev-User', 'DEV-0004');
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      employeeCode: 'DEV-0004',
      fullName: 'Dev Employee',
      email: 'employee@dev.example.com',
      designation: 'Software Engineer',
      managerId: await userId('DEV-0003'),
      roles: ['EMPLOYEE'],
    });
    expect(res.body.data.permissions).toEqual([
      'referral.create',
      'referral.view_own',
      'requisition.create',
      'requisition.view_own',
      'vacancy.view_published',
    ]);
  });

  it('a manager is also an employee', async () => {
    const res = await request(devApp()).get('/api/v1/auth/me').set('X-Dev-User', 'DEV-0003');
    expect(res.body.data.roles).toEqual(['EMPLOYEE', 'MANAGER']);
    expect(res.body.data.permissions).toContain('requisition.manager_queue');
    expect(res.body.data.permissions).toContain('requisition.create');
  });

  it('403 for a deactivated account, recorded as DENIED in the audit log', async () => {
    const res = await request(devApp()).get('/api/v1/auth/me').set('X-Dev-User', INACTIVE);
    expect(res.status).toBe(403);
    expect(res.body.error.message).toMatch(/deactivated/);
    const [entry] = await auditFor(res);
    expect(entry).toMatchObject({ action: 'auth.sign_in', outcome: 'DENIED' });
  });

  it('records a sign-in in the audit log, but not on every single request', async () => {
    await prisma.user.update({ where: { employeeCode: 'DEV-0005' }, data: { lastLoginAt: null } });
    const app = devApp();
    const first = await request(app).get('/api/v1/auth/me').set('X-Dev-User', 'DEV-0005');
    const second = await request(app).get('/api/v1/auth/me').set('X-Dev-User', 'DEV-0005');
    const firstAudit = await auditFor(first);
    expect(firstAudit).toHaveLength(1);
    expect(firstAudit[0]).toMatchObject({
      action: 'auth.sign_in',
      outcome: 'SUCCESS',
      actorId: await userId('DEV-0005'),
    });
    expect(await auditFor(second)).toHaveLength(0);
    const user = await prisma.user.findUniqueOrThrow({ where: { employeeCode: 'DEV-0005' } });
    expect(user.lastLoginAt).not.toBeNull();
  });
});

// ---------------------------------------------------------------------------
describe('permissions (RBAC)', () => {
  it('HR may use an HR-only action', async () => {
    const res = await request(devApp()).get('/api/v1/test/hr-only').set('X-Dev-User', 'DEV-0002');
    expect(res.status).toBe(200);
  });

  it('an employee gets 403, and the attempt is audited', async () => {
    const res = await request(devApp()).get('/api/v1/test/hr-only').set('X-Dev-User', 'DEV-0004');
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
    const denied = (await auditFor(res)).find((a) => a.action === 'auth.access_denied');
    expect(denied).toMatchObject({ outcome: 'DENIED', actorId: await userId('DEV-0004') });
    expect(denied?.changes).toMatchObject({
      permission: 'requisition.approve_hr',
      method: 'GET',
      path: '/api/v1/test/hr-only',
    });
  });

  it.each([
    ['administrator', 'DEV-0001'],
    ['super administrator', 'DEV-0007'],
  ])('SEC-004: the %s cannot approve either', async (_who, code) => {
    const res = await request(devApp()).get('/api/v1/test/hr-only').set('X-Dev-User', code);
    expect(res.status).toBe(403);
  });

  it('the database permissions match the shared list exactly', async () => {
    const codes = (await prisma.permission.findMany({ select: { code: true } }))
      .map((p) => p.code)
      .sort();
    expect(codes).toEqual([...PERMISSIONS].sort());
  });
});

// ---------------------------------------------------------------------------
describe('Microsoft (Entra) sign-in', () => {
  beforeEach(async () => {
    await prisma.user.update({ where: { employeeCode: LINK_USER }, data: { entraObjectId: null } });
  });

  const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });

  it('401 without a token, telling the browser to send one', async () => {
    const res = await request(entraApp()).get('/api/v1/auth/me');
    expect(res.status).toBe(401);
    expect(res.headers['www-authenticate']).toBe('Bearer');
  });

  it('ignores the dev header completely', async () => {
    const res = await request(entraApp()).get('/api/v1/auth/me').set('X-Dev-User', 'DEV-0002');
    expect(res.status).toBe(401);
  });

  it('401 for an expired token', async () => {
    const token = await makeToken({
      claims: { oid: randomUUID(), preferred_username: LINK_EMAIL },
      expiresAt: Math.floor(Date.now() / 1000) - 600,
    });
    const res = await request(entraApp()).get('/api/v1/auth/me').set(bearer(token));
    expect(res.status).toBe(401);
    expect(res.body.error.message).toMatch(/expired/);
  });

  it('first sign-in matches the HR record by email and links the Microsoft account', async () => {
    const oid = randomUUID();
    const token = await makeToken({
      claims: { oid, preferred_username: 'No.Manager@DEV.example.com' },
    });
    const res = await request(entraApp()).get('/api/v1/auth/me').set(bearer(token));
    expect(res.status).toBe(200);
    expect(res.body.data.employeeCode).toBe(LINK_USER);

    const user = await prisma.user.findUniqueOrThrow({ where: { employeeCode: LINK_USER } });
    expect(user.entraObjectId).toBe(oid);
    expect((await auditFor(res)).map((a) => a.action)).toContain('auth.account_linked');

    // Later sign-ins match on the account ID, even if the email changed in Microsoft.
    const later = await makeToken({ claims: { oid, preferred_username: 'renamed@itcg.example' } });
    const again = await request(entraApp()).get('/api/v1/auth/me').set(bearer(later));
    expect(again.body.data.employeeCode).toBe(LINK_USER);
  });

  it('403 for a Microsoft account that is not in the HR system (audited)', async () => {
    const token = await makeToken({
      claims: { oid: randomUUID(), preferred_username: 'stranger@example.com' },
    });
    const res = await request(entraApp()).get('/api/v1/auth/me').set(bearer(token));
    expect(res.status).toBe(403);
    expect(res.body.error.message).toMatch(/not set up/);
    const [entry] = await auditFor(res);
    expect(entry).toMatchObject({ action: 'auth.sign_in', outcome: 'DENIED', actorId: null });
    expect(entry?.changes).toMatchObject({ reason: 'not_registered' });
  });

  it('403 when the email already belongs to a DIFFERENT Microsoft account', async () => {
    await prisma.user.update({
      where: { employeeCode: LINK_USER },
      data: { entraObjectId: randomUUID() },
    });
    const token = await makeToken({
      claims: { oid: randomUUID(), preferred_username: LINK_EMAIL },
    });
    const res = await request(entraApp()).get('/api/v1/auth/me').set(bearer(token));
    expect(res.status).toBe(403);
    const [entry] = await auditFor(res);
    expect(entry?.changes).toMatchObject({ reason: 'account_mismatch' });
  });

  it('403 for a deactivated account even with a valid token', async () => {
    const token = await makeToken({
      claims: { oid: randomUUID(), preferred_username: INACTIVE_EMAIL },
    });
    const res = await request(entraApp()).get('/api/v1/auth/me').set(bearer(token));
    expect(res.status).toBe(403);
    expect(res.body.error.message).toMatch(/deactivated/);
  });
});
