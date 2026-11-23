/**
 * Loads a user together with their roles and permissions in ONE query, and
 * turns the database shape into the `CurrentUser` the rest of the app uses.
 */
import { PERMISSIONS, ROLES, type CurrentUser, type Permission, type Role } from '@hr/shared';
import type { PrismaClient } from '../db/client';
import type { Prisma } from '../generated/prisma/client';

const userWithAccess = {
  designation: { select: { name: true } },
  department: { select: { name: true } },
  roles: {
    select: {
      role: {
        select: {
          code: true,
          permissions: { select: { permission: { select: { code: true } } } },
        },
      },
    },
  },
} satisfies Prisma.UserInclude;

type UserWithAccess = Prisma.UserGetPayload<{ include: typeof userWithAccess }>;

export interface LoadedUser {
  current: CurrentUser;
  isActive: boolean;
  entraObjectId: string | null;
  lastLoginAt: Date | null;
}

const isRole = (code: string): code is Role => (ROLES as readonly string[]).includes(code);
const isPermission = (code: string): code is Permission =>
  (PERMISSIONS as readonly string[]).includes(code);

function toLoadedUser(user: UserWithAccess): LoadedUser {
  const roles = user.roles.map((ur) => ur.role.code).filter(isRole);
  const permissions = new Set<Permission>();
  for (const { role } of user.roles) {
    for (const { permission } of role.permissions) {
      if (isPermission(permission.code)) permissions.add(permission.code);
    }
  }
  return {
    current: {
      id: user.id,
      employeeCode: user.employeeCode,
      fullName: user.fullName,
      email: user.email,
      designation: user.designation?.name ?? null,
      department: user.department?.name ?? null,
      managerId: user.managerId,
      roles: roles.sort(),
      permissions: [...permissions].sort(),
    },
    isActive: user.isActive,
    entraObjectId: user.entraObjectId,
    lastLoginAt: user.lastLoginAt,
  };
}

export function createUserStore(prisma: PrismaClient) {
  const find = async (where: Prisma.UserWhereUniqueInput) => {
    const user = await prisma.user.findUnique({ where, include: userWithAccess });
    return user ? toLoadedUser(user) : null;
  };

  return {
    byEmployeeCode: (employeeCode: string) => find({ employeeCode }),
    byEntraObjectId: (entraObjectId: string) => find({ entraObjectId }),
    /** Email match is case-insensitive (Microsoft may return different casing). */
    async byEmail(email: string) {
      const user = await prisma.user.findFirst({
        where: { email: { equals: email, mode: 'insensitive' } },
        include: userWithAccess,
      });
      return user ? toLoadedUser(user) : null;
    },
    /** First Microsoft sign-in: remember the account ID so later sign-ins match on it. */
    async linkEntraObjectId(userId: string, entraObjectId: string) {
      await prisma.user.update({ where: { id: userId }, data: { entraObjectId } });
    },
    async touchLastLogin(userId: string, at: Date) {
      await prisma.user.update({ where: { id: userId }, data: { lastLoginAt: at } });
    },
    async listActiveForDevPicker() {
      const users = await prisma.user.findMany({
        where: { isActive: true },
        include: userWithAccess,
        orderBy: { employeeCode: 'asc' },
      });
      return users.map(toLoadedUser);
    },
  };
}

export type UserStore = ReturnType<typeof createUserStore>;
