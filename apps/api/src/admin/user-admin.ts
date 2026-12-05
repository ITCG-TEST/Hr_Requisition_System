/**
 * Admin → Users (A1, D-041). Needs admin.users (Admin, Super Admin).
 *
 * - People sign in with Microsoft only when an account with their email exists; the
 *   first sign-in links the two (authenticate.ts). An account linked to Microsoft keeps
 *   its email: changing it would break the link.
 * - Everyone is an Employee. Admin and Super Admin roles are given or removed only by
 *   someone with admin.manage_admins (Super Admin, D-017); never the last Super Admin.
 * - Nobody deactivates themselves or removes their own admin roles (no lock-out).
 * - A manager is an active user, never the person or someone below them; a change is
 *   kept in manager_history with the reason.
 * - Someone with requisitions waiting for their approval is not deactivated.
 * - Each save takes `updatedAt` as the admin saw it; every change is audited.
 */
import type { Request } from 'express';
import {
  ADMIN_ROLES,
  ROLES,
  userCreateSchema,
  userListQuerySchema,
  userUpdateSchema,
  type AdminUserDetail,
  type AdminUserItem,
  type AdminUserOptions,
  type CurrentUser,
  type Page,
  type Role,
} from '@hr/shared';
import { auditData } from '../audit/audit-log';
import type { PrismaClient } from '../db/client';
import type { Prisma } from '../generated/prisma/client';
import { businessRule, conflict, forbidden, notFound } from '../lib/errors';
import { fieldError } from '../requisitions/requisition-service';

export const STALE_USER = 'This user was changed by someone else. Please reload and try again.';

const listInclude = {
  department: { select: { name: true } },
  designation: { select: { name: true } },
  manager: { select: { fullName: true } },
  roles: { select: { role: { select: { code: true } } } },
} satisfies Prisma.UserInclude;
type ListRow = Prisma.UserGetPayload<{ include: typeof listInclude }>;

const order = (roles: string[]) => ROLES.filter((r) => roles.includes(r)) as Role[];

const toItem = (u: ListRow): AdminUserItem => ({
  id: u.id,
  employeeCode: u.employeeCode,
  fullName: u.fullName,
  email: u.email,
  department: u.department?.name ?? null,
  designation: u.designation?.name ?? null,
  manager: u.manager?.fullName ?? null,
  roles: order(u.roles.map((r) => r.role.code)),
  isActive: u.isActive,
  microsoftLinked: u.entraObjectId !== null,
  lastLoginAt: u.lastLoginAt?.toISOString() ?? null,
});

/** Requisitions that wait for this person as manager. */
const waitingWhere = (managerId: string): Prisma.RequisitionWhereInput => ({
  managerId,
  managerStatus: 'PENDING',
  recruitmentStatus: { not: 'CANCELLED' },
});

export function createUserAdmin(prisma: PrismaClient) {
  const mayManageAdmins = (viewer: CurrentUser) =>
    viewer.permissions.includes('admin.manage_admins');

  async function list(query: unknown): Promise<Page<AdminUserItem>> {
    const q = userListQuerySchema.parse(query);
    const where: Prisma.UserWhereInput = {
      ...(q.status === 'all' ? {} : { isActive: q.status === 'active' }),
      ...(q.departmentId ? { departmentId: q.departmentId } : {}),
      ...(q.role ? { roles: { some: { role: { code: q.role } } } } : {}),
      ...(q.search
        ? {
            OR: [
              { fullName: { contains: q.search, mode: 'insensitive' } },
              { employeeCode: { contains: q.search, mode: 'insensitive' } },
              { email: { contains: q.search, mode: 'insensitive' } },
            ],
          }
        : {}),
    };
    const [rows, total] = await Promise.all([
      prisma.user.findMany({
        where,
        include: listInclude,
        orderBy: [{ fullName: 'asc' }, { employeeCode: 'asc' }],
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
      }),
      prisma.user.count({ where }),
    ]);
    return { items: rows.map(toItem), total, page: q.page, pageSize: q.pageSize };
  }

  async function options(viewer: CurrentUser): Promise<AdminUserOptions> {
    const active = { where: { isActive: true }, select: { id: true, name: true } } as const;
    const [roles, departments, designations, locations, managers] = await Promise.all([
      prisma.role.findMany({ select: { code: true, name: true } }),
      prisma.department.findMany({ ...active, orderBy: { name: 'asc' } }),
      prisma.designation.findMany({ ...active, orderBy: { name: 'asc' } }),
      prisma.location.findMany({ ...active, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] }),
      prisma.user.findMany({
        where: { isActive: true },
        select: { id: true, fullName: true, employeeCode: true },
        orderBy: { fullName: 'asc' },
      }),
    ]);
    return {
      roles: order(roles.map((r) => r.code)).map((code) => ({
        code,
        name: roles.find((r) => r.code === code)!.name,
        adminOnly: ADMIN_ROLES.includes(code) && !mayManageAdmins(viewer),
      })),
      departments,
      designations,
      locations,
      managers: managers.map((m) => ({ id: m.id, name: `${m.fullName} (${m.employeeCode})` })),
    };
  }

  async function detail(viewer: CurrentUser, id: string): Promise<AdminUserDetail> {
    const u = await prisma.user.findUnique({
      where: { id },
      include: {
        ...listInclude,
        managerHistory: {
          orderBy: { changedAt: 'desc' },
          take: 20,
          include: {
            oldManager: { select: { fullName: true } },
            newManager: { select: { fullName: true } },
            changedBy: { select: { fullName: true } },
          },
        },
        _count: { select: { directReports: { where: { isActive: true } } } },
      },
    });
    if (!u) throw notFound('User not found');
    return {
      ...toItem(u),
      departmentId: u.departmentId,
      designationId: u.designationId,
      locationId: u.locationId,
      managerId: u.managerId,
      updatedAt: u.updatedAt.toISOString(),
      directReports: u._count.directReports,
      waitingApprovals: await prisma.requisition.count({ where: waitingWhere(id) }),
      managerHistory: u.managerHistory.map((h) => ({
        from: h.oldManager?.fullName ?? null,
        to: h.newManager?.fullName ?? null,
        by: h.changedBy?.fullName ?? null,
        reason: h.reason,
        at: h.changedAt.toISOString(),
      })),
      canChangeAdminRoles: mayManageAdmins(viewer) && viewer.id !== id,
      isSelf: viewer.id === id,
    };
  }

  /** The lists an id points into must exist and be in use. */
  async function checkLinks(
    tx: Prisma.TransactionClient,
    input: {
      departmentId: string | null;
      designationId: string | null;
      locationId: string | null;
      managerId: string | null;
    },
    userId: string | null,
  ) {
    const bad: { path: string; message: string }[] = [];
    const exists = async (
      model: 'department' | 'designation' | 'location',
      id: string | null,
      path: string,
    ) => {
      if (!id) return;
      const m = tx[model] as unknown as { count: (a: object) => Promise<number> };
      if ((await m.count({ where: { id, isActive: true } })) === 0) {
        bad.push({ path, message: 'Not in the list' });
      }
    };
    await exists('department', input.departmentId, 'departmentId');
    await exists('designation', input.designationId, 'designationId');
    await exists('location', input.locationId, 'locationId');
    if (input.managerId) {
      if (input.managerId === userId) {
        bad.push({ path: 'managerId', message: 'Someone cannot be their own manager' });
      } else {
        const manager = await tx.user.findUnique({
          where: { id: input.managerId },
          select: { isActive: true },
        });
        if (!manager?.isActive) bad.push({ path: 'managerId', message: 'Choose an active user' });
        else if (userId && (await reportsTo(tx, input.managerId, userId))) {
          bad.push({
            path: 'managerId',
            message: 'This person reports to them (directly or further down)',
          });
        }
      }
    }
    if (bad.length) throw fieldError(bad);
  }

  /** Whether `person` is below `boss` in the reporting line. */
  async function reportsTo(tx: Prisma.TransactionClient, person: string, boss: string) {
    const seen = new Set<string>();
    let current: string | null = person;
    while (current && !seen.has(current)) {
      if (current === boss) return true;
      seen.add(current);
      const next: { managerId: string | null } | null = await tx.user.findUnique({
        where: { id: current },
        select: { managerId: true },
      });
      current = next?.managerId ?? null;
    }
    return false;
  }

  /** Clear message for a taken employee code or email. */
  async function unique(
    tx: Prisma.TransactionClient,
    input: { employeeCode?: string; email: string },
    userId: string | null,
  ) {
    const bad: { path: string; message: string }[] = [];
    if (input.employeeCode) {
      const taken = await tx.user.findFirst({
        where: {
          employeeCode: { equals: input.employeeCode, mode: 'insensitive' },
          ...(userId ? { id: { not: userId } } : {}),
        },
        select: { fullName: true },
      });
      if (taken) bad.push({ path: 'employeeCode', message: `Already used by ${taken.fullName}` });
    }
    const email = await tx.user.findFirst({
      where: {
        email: { equals: input.email, mode: 'insensitive' },
        ...(userId ? { id: { not: userId } } : {}),
      },
      select: { fullName: true },
    });
    if (email) bad.push({ path: 'email', message: `Already used by ${email.fullName}` });
    if (bad.length) throw fieldError(bad);
  }

  async function setRoles(
    tx: Prisma.TransactionClient,
    viewer: CurrentUser,
    userId: string,
    before: Role[],
    wanted: Role[],
  ) {
    const next = order([...new Set<Role>(['EMPLOYEE', ...wanted])]);
    const added = next.filter((r) => !before.includes(r));
    const removed = before.filter((r) => !next.includes(r));
    const touchesAdmin = [...added, ...removed].some((r) => ADMIN_ROLES.includes(r));
    if (touchesAdmin && !mayManageAdmins(viewer)) {
      throw forbidden('Only a Super Admin gives or removes Admin and Super Admin roles.');
    }
    if (viewer.id === userId && removed.some((r) => ADMIN_ROLES.includes(r))) {
      throw businessRule('You cannot remove your own admin role. Ask another Super Admin.');
    }
    if (removed.includes('SUPER_ADMIN')) {
      const others = await tx.userRole.count({
        where: { role: { code: 'SUPER_ADMIN' }, userId: { not: userId }, user: { isActive: true } },
      });
      if (others === 0) throw businessRule('There must always be at least one Super Admin.');
    }
    if (added.length) {
      const roles = await tx.role.findMany({
        where: { code: { in: added } },
        select: { id: true },
      });
      await tx.userRole.createMany({
        data: roles.map((r) => ({ userId, roleId: r.id, assignedById: viewer.id })),
      });
    }
    if (removed.length) {
      await tx.userRole.deleteMany({ where: { userId, role: { code: { in: removed } } } });
    }
    return { added, removed };
  }

  // -------------------------------------------------------------------------
  async function create(req: Request, viewer: CurrentUser, body: unknown) {
    const input = userCreateSchema.parse(body);
    const id = await prisma.$transaction(async (tx) => {
      await unique(tx, input, null);
      await checkLinks(tx, input, null);
      const created = await tx.user.create({
        data: {
          employeeCode: input.employeeCode,
          fullName: input.fullName,
          email: input.email,
          departmentId: input.departmentId,
          designationId: input.designationId,
          locationId: input.locationId,
          managerId: input.managerId,
        },
      });
      const roles = await setRoles(tx, viewer, created.id, [], input.roles);
      if (input.managerId) {
        await tx.managerHistory.create({
          data: {
            userId: created.id,
            newManagerId: input.managerId,
            changedById: viewer.id,
            reason: 'Account created',
          },
        });
      }
      await tx.auditLog.create({
        data: auditData(req, {
          action: 'user.created',
          entityType: 'user',
          entityId: created.id,
          changes: { employeeCode: created.employeeCode, roles: roles.added },
        }),
      });
      return created.id;
    });
    return detail(viewer, id);
  }

  async function update(req: Request, viewer: CurrentUser, id: string, body: unknown) {
    const input = userUpdateSchema.parse(body);
    await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT 1 FROM users WHERE id = ${id}::uuid FOR UPDATE`;
      const u = await tx.user.findUnique({ where: { id }, include: listInclude });
      if (!u) throw notFound('User not found');
      if (u.updatedAt.toISOString() !== new Date(input.updatedAt).toISOString()) {
        throw conflict(STALE_USER);
      }
      if (u.entraObjectId && input.email !== u.email.toLowerCase()) {
        throw fieldError([
          {
            path: 'email',
            message: 'This account is linked to Microsoft: its email cannot change',
          },
        ]);
      }
      if (!input.isActive && u.isActive) {
        if (viewer.id === id) throw businessRule('You cannot deactivate your own account.');
        const waiting = await tx.requisition.count({ where: waitingWhere(id) });
        if (waiting > 0) {
          throw businessRule(
            `${waiting} requisition${waiting === 1 ? '' : 's'} still wait${waiting === 1 ? 's' : ''} for ${u.fullName}’s approval. They must be decided first.`,
          );
        }
      }
      await unique(tx, { email: input.email }, id);
      await checkLinks(tx, input, id);
      const roles = await setRoles(
        tx,
        viewer,
        id,
        order(u.roles.map((r) => r.role.code)),
        input.roles,
      );
      if (
        !input.isActive &&
        roles.removed.length === 0 &&
        u.roles.some((r) => r.role.code === 'SUPER_ADMIN')
      ) {
        const others = await tx.userRole.count({
          where: { role: { code: 'SUPER_ADMIN' }, userId: { not: id }, user: { isActive: true } },
        });
        if (others === 0)
          throw businessRule('There must always be at least one active Super Admin.');
      }
      const changed: Record<string, { from: unknown; to: unknown }> = {};
      const compare = (field: string, from: unknown, to: unknown) => {
        if (from !== to) changed[field] = { from, to };
      };
      compare('fullName', u.fullName, input.fullName);
      compare('email', u.email, input.email);
      compare('departmentId', u.departmentId, input.departmentId);
      compare('designationId', u.designationId, input.designationId);
      compare('locationId', u.locationId, input.locationId);
      compare('managerId', u.managerId, input.managerId);
      compare('isActive', u.isActive, input.isActive);
      if (u.managerId !== input.managerId) {
        await tx.managerHistory.create({
          data: {
            userId: id,
            oldManagerId: u.managerId,
            newManagerId: input.managerId,
            changedById: viewer.id,
            reason: input.managerChangeReason ?? null,
          },
        });
      }
      await tx.user.update({
        where: { id },
        data: {
          fullName: input.fullName,
          email: input.email,
          departmentId: input.departmentId,
          designationId: input.designationId,
          locationId: input.locationId,
          managerId: input.managerId,
          isActive: input.isActive,
          // Role changes alone must also move updatedAt (the version others compare).
          updatedAt: new Date(),
        },
      });
      if (Object.keys(changed).length || roles.added.length || roles.removed.length) {
        await tx.auditLog.create({
          data: auditData(req, {
            action: !input.isActive && u.isActive ? 'user.deactivated' : 'user.updated',
            entityType: 'user',
            entityId: id,
            changes: {
              ...changed,
              rolesAdded: roles.added,
              rolesRemoved: roles.removed,
            } as Prisma.InputJsonObject,
          }),
        });
      }
    });
    return detail(viewer, id);
  }

  return { list, options, detail, create, update };
}
export type UserAdmin = ReturnType<typeof createUserAdmin>;
