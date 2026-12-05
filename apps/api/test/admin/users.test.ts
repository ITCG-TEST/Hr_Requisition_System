/** A1 — Admin → Users (test database; made-up people). */
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import type { AdminUserDetail, AdminUserItem, CurrentUser, Page } from '@hr/shared';
import type { Request } from 'express';
import { createUserAdmin } from '../../src/admin/user-admin';
import { buildTestApp, testPrisma as prisma } from '../http/helpers';

const { app } = buildTestApp();
const ADMIN = 'DEV-0001';
const SUPER = 'DEV-0007';
const call = (method: 'get' | 'post' | 'patch', path: string, body?: object, code = ADMIN) => {
  const r = request(app)[method](`/api/v1/admin/users${path}`).set('X-Dev-User', code);
  return body ? r.send(body) : r;
};
let dept: string;
let managerId: string;
beforeAll(async () => {
  dept = (await prisma.department.findUniqueOrThrow({ where: { code: 'DEV-ENG' } })).id;
  managerId = (await prisma.user.findUniqueOrThrow({ where: { employeeCode: 'DEV-0003' } })).id;
});
const tag = () => randomUUID().slice(0, 6).toUpperCase();
async function add(extra: object = {}, code = ADMIN) {
  const t = tag();
  const res = await call(
    'post',
    '',
    {
      employeeCode: `T-${t}`,
      fullName: `Made Up ${t}`,
      email: `made.up.${t.toLowerCase()}@example.com`,
      ...extra,
    },
    code,
  );
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body.data as AdminUserDetail;
}
const edit = (u: AdminUserDetail, changes: object, code = ADMIN) =>
  call(
    'patch',
    `/${u.id}`,
    {
      fullName: u.fullName,
      email: u.email,
      departmentId: u.departmentId ?? '',
      designationId: u.designationId ?? '',
      locationId: u.locationId ?? '',
      managerId: u.managerId ?? '',
      roles: u.roles,
      isActive: u.isActive,
      updatedAt: u.updatedAt,
      ...changes,
    },
    code,
  );

describe('who may', () => {
  it('Admin and Super Admin only', async () => {
    for (const code of ['DEV-0002', 'DEV-0003', 'DEV-0004']) {
      expect((await call('get', '', undefined, code)).status, code).toBe(403);
    }
    const list = await call('get', '?search=DEV-000&status=all');
    expect(list.status).toBe(200);
    expect((list.body.data as Page<AdminUserItem>).items.map((u) => u.employeeCode)).toContain(
      'DEV-0004',
    );
  });
});

describe('adding and changing users', () => {
  it('adds a user: always Employee, with the manager in the history; duplicates refused', async () => {
    const u = await add({ departmentId: dept, managerId, roles: ['MANAGER'] });
    expect(u.roles).toEqual(['EMPLOYEE', 'MANAGER']);
    expect(u).toMatchObject({ manager: 'Dev Manager', microsoftLinked: false, isActive: true });
    expect(u.managerHistory[0]).toMatchObject({ to: 'Dev Manager', reason: 'Account created' });
    expect(await prisma.auditLog.count({ where: { action: 'user.created', entityId: u.id } })).toBe(
      1,
    );

    const twice = await call('post', '', {
      employeeCode: u.employeeCode.toLowerCase(),
      fullName: 'Someone Else',
      email: u.email.toUpperCase(),
    });
    expect(twice.status).toBe(400);
    expect(twice.body.error.details).toEqual(
      expect.arrayContaining([
        { path: 'employeeCode', message: `Already used by ${u.fullName}` },
        { path: 'email', message: `Already used by ${u.fullName}` },
      ]),
    );
  });

  it('Admin and Super Admin roles: only a Super Admin gives or removes them', async () => {
    const asAdmin = await call('post', '', {
      employeeCode: `T-${tag()}`,
      fullName: 'Would Be Admin',
      email: `wba.${tag()}@example.com`,
      roles: ['ADMIN'],
    });
    expect(asAdmin.status).toBe(403);
    const u = await add({ roles: ['ADMIN'] }, SUPER);
    expect(u.roles).toEqual(['EMPLOYEE', 'ADMIN']);
    expect((await call('get', `/${u.id}`)).body.data.canChangeAdminRoles).toBe(false);
    expect((await edit(u, { roles: ['EMPLOYEE'] })).status).toBe(403);
    const removed = await edit(u, { roles: ['EMPLOYEE'] }, SUPER);
    expect(removed.status).toBe(200);
    expect((removed.body.data as AdminUserDetail).roles).toEqual(['EMPLOYEE']);
  });

  it('manager: never the person or someone below them; a change is kept with its reason', async () => {
    const boss = await add();
    const worker = await add({ managerId: boss.id });
    expect((await edit(boss, { managerId: worker.id })).body.error.details).toEqual([
      { path: 'managerId', message: 'This person reports to them (directly or further down)' },
    ]);
    expect((await edit(boss, { managerId: boss.id })).body.error.details).toEqual([
      { path: 'managerId', message: 'Someone cannot be their own manager' },
    ]);
    const moved = await edit(worker, { managerId, managerChangeReason: 'Team change' });
    expect(moved.status).toBe(200);
    expect((moved.body.data as AdminUserDetail).managerHistory[0]).toMatchObject({
      from: boss.fullName,
      to: 'Dev Manager',
      reason: 'Team change',
      by: 'Dev Admin',
    });
    // The old version is refused.
    expect((await edit(worker, { fullName: 'Late Change' })).status).toBe(409);
  });

  it('a Microsoft-linked account keeps its email', async () => {
    const u = await add();
    await prisma.user.update({ where: { id: u.id }, data: { entraObjectId: randomUUID() } });
    const fresh = (await call('get', `/${u.id}`)).body.data as AdminUserDetail;
    expect(fresh.microsoftLinked).toBe(true);
    const res = await edit(fresh, { email: `new.${tag()}@example.com` });
    expect(res.status).toBe(400);
    expect(res.body.error.details[0].message).toMatch(/linked to Microsoft/);
  });
});

describe('deactivating', () => {
  it('refused for yourself and for someone with approvals waiting; otherwise recorded', async () => {
    const self = (
      await call(
        'get',
        `/${(await prisma.user.findUniqueOrThrow({ where: { employeeCode: ADMIN } })).id}`,
      )
    ).body.data as AdminUserDetail;
    expect(self.isSelf).toBe(true);
    expect((await edit(self, { isActive: false })).status).toBe(422);

    const mgr = await add({ roles: ['MANAGER'] });
    const ids = {
      dept,
      jobRole: (
        await prisma.designation.findUniqueOrThrow({ where: { code: 'SOFTWARE_ENGINEER' } })
      ).id,
      location: (await prisma.location.findUniqueOrThrow({ where: { code: 'DEV_HQ' } })).id,
      domain: (await prisma.domain.findUniqueOrThrow({ where: { code: 'DEV_SOFTWARE' } })).id,
      type: (await prisma.employmentType.findUniqueOrThrow({ where: { code: 'FULL_TIME' } })).id,
      requester: (await prisma.user.findUniqueOrThrow({ where: { employeeCode: 'DEV-0004' } })).id,
    };
    await prisma.requisition.create({
      data: {
        requestNo: `A1-${tag()}`,
        requesterId: ids.requester,
        departmentId: ids.dept,
        managerId: mgr.id,
        requisitionDate: new Date('2026-12-01'),
        jobRoleId: ids.jobRole,
        locationId: ids.location,
        domainId: ids.domain,
        employmentTypeId: ids.type,
        hiringType: 'NEW_POSITION',
        priority: 'HIGH',
        vacancyCount: 1,
        minExperienceYears: 1,
        maxExperienceYears: 2,
        reasonForHiring: 'x',
        jobDescription: 'x',
        requiredSkills: ['x'],
      },
    });
    const withWaiting = (await call('get', `/${mgr.id}`)).body.data as AdminUserDetail;
    expect(withWaiting.waitingApprovals).toBe(1);
    const refused = await edit(withWaiting, { isActive: false });
    expect(refused.status).toBe(422);
    expect(refused.body.error.message).toMatch(/1 requisition still waits/);

    const plain = await add();
    const off = await edit(plain, { isActive: false });
    expect(off.status).toBe(200);
    expect(
      await prisma.auditLog.count({ where: { action: 'user.deactivated', entityId: plain.id } }),
    ).toBe(1);
    const inactive = (await call('get', '?status=inactive&search=' + plain.employeeCode)).body
      .data as Page<AdminUserItem>;
    expect(inactive.items.map((u) => u.id)).toEqual([plain.id]);
  });

  it('there is always one active Super Admin', async () => {
    const other = await add({ roles: ['SUPER_ADMIN'] }, SUPER);
    const superUser = await prisma.user.findUniqueOrThrow({ where: { employeeCode: SUPER } });
    const role = await prisma.role.findUniqueOrThrow({ where: { code: 'SUPER_ADMIN' } });
    // For this check only: DEV-0007 is briefly not a Super Admin in the database.
    await prisma.userRole.delete({
      where: { userId_roleId: { userId: superUser.id, roleId: role.id } },
    });
    try {
      const service = createUserAdmin(prisma);
      const viewer = {
        id: superUser.id,
        permissions: ['admin.users', 'admin.manage_admins'],
      } as unknown as CurrentUser;
      const fresh = await service.detail(viewer, other.id);
      const body = {
        fullName: fresh.fullName,
        email: fresh.email,
        roles: ['EMPLOYEE'],
        isActive: true,
        updatedAt: fresh.updatedAt,
      };
      const req = {
        id: 'test',
        user: viewer,
        headers: {},
        ip: '127.0.0.1',
        get: () => undefined,
      } as unknown as Request;
      await expect(service.update(req, viewer, other.id, body)).rejects.toThrow(
        'There must always be at least one Super Admin.',
      );
      await expect(
        service.update(req, viewer, other.id, { ...body, roles: ['SUPER_ADMIN'], isActive: false }),
      ).rejects.toThrow('There must always be at least one active Super Admin.');
    } finally {
      await prisma.userRole.create({ data: { userId: superUser.id, roleId: role.id } });
    }
  });
});
