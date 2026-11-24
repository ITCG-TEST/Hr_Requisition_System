/**
 * Add or update real people from a LOCAL file (Level 9A), e.g. the POC test
 * accounts for Microsoft sign-in, until the Admin "Users" screen exists.
 *
 * The file (`local-users.json` at the repository root) is git-ignored, so real
 * company e-mail addresses never enter the code history. Re-running it is safe:
 * people are matched by employee code, and their roles are set to exactly the
 * roles listed. Nothing is deleted.
 */
import { z } from 'zod';
import { ROLES } from '@hr/shared';
import type { PrismaClient } from '../db/client';

const localUser = z.object({
  employeeCode: z
    .string()
    .regex(/^[A-Z0-9][A-Z0-9-]{2,29}$/, 'Employee code: capital letters, digits and "-" only'),
  fullName: z.string().trim().min(1).max(150),
  email: z.email().transform((e) => e.toLowerCase()),
  designation: z.string().min(1, 'Designation code is required'),
  department: z.string().min(1).default('DEV-ENG'),
  roles: z.array(z.enum(ROLES)).min(1, 'Give at least one role'),
  manager: z.string().optional(),
});

export const localUsersSchema = z
  .object({ users: z.array(localUser).min(1) })
  .superRefine(({ users }, ctx) => {
    const codes = users.map((u) => u.employeeCode);
    const emails = users.map((u) => u.email);
    users.forEach((u, i) => {
      if (codes.indexOf(u.employeeCode) !== i) {
        ctx.addIssue({
          code: 'custom',
          path: ['users', i, 'employeeCode'],
          message: 'Listed twice',
        });
      }
      if (emails.indexOf(u.email) !== i) {
        ctx.addIssue({ code: 'custom', path: ['users', i, 'email'], message: 'Listed twice' });
      }
      if (u.manager === u.employeeCode) {
        ctx.addIssue({
          code: 'custom',
          path: ['users', i, 'manager'],
          message: 'Cannot be their own manager',
        });
      }
    });
  });

export type LocalUsersFile = z.input<typeof localUsersSchema>;

export async function applyLocalUsers(prisma: PrismaClient, file: unknown) {
  const { users } = localUsersSchema.parse(file);

  return prisma.$transaction(async (tx) => {
    const roleRows = await tx.role.findMany({ where: { code: { in: [...ROLES] } } });
    const roleId = new Map(roleRows.map((r) => [r.code, r.id]));
    const results: {
      employeeCode: string;
      email: string;
      roles: string[];
      manager: string | null;
    }[] = [];

    // Pass 1: the people and their roles.
    for (const u of users) {
      const [designation, department, emailOwner] = await Promise.all([
        tx.designation.findUnique({ where: { code: u.designation } }),
        tx.department.findUnique({ where: { code: u.department } }),
        tx.user.findFirst({ where: { email: { equals: u.email, mode: 'insensitive' } } }),
      ]);
      if (!designation)
        throw new Error(`${u.employeeCode}: unknown designation code "${u.designation}"`);
      if (!department)
        throw new Error(`${u.employeeCode}: unknown department code "${u.department}"`);
      if (emailOwner && emailOwner.employeeCode !== u.employeeCode) {
        throw new Error(
          `${u.employeeCode}: ${u.email} already belongs to ${emailOwner.employeeCode}`,
        );
      }

      const user = await tx.user.upsert({
        where: { employeeCode: u.employeeCode },
        update: {
          fullName: u.fullName,
          email: u.email,
          designationId: designation.id,
          departmentId: department.id,
          isActive: true,
        },
        create: {
          employeeCode: u.employeeCode,
          fullName: u.fullName,
          email: u.email,
          designationId: designation.id,
          departmentId: department.id,
        },
      });

      const wanted = u.roles.map((code) => roleId.get(code)!);
      await tx.userRole.deleteMany({ where: { userId: user.id, roleId: { notIn: wanted } } });
      for (const id of wanted) {
        await tx.userRole.upsert({
          where: { userId_roleId: { userId: user.id, roleId: id } },
          update: {},
          create: { userId: user.id, roleId: id },
        });
      }
    }

    // Pass 2: reporting managers (they may be listed in any order, or already exist).
    for (const u of users) {
      let managerId: string | null = null;
      if (u.manager) {
        const manager = await tx.user.findUnique({ where: { employeeCode: u.manager } });
        if (!manager) throw new Error(`${u.employeeCode}: manager "${u.manager}" not found`);
        managerId = manager.id;
      }
      await tx.user.update({ where: { employeeCode: u.employeeCode }, data: { managerId } });
      results.push({
        employeeCode: u.employeeCode,
        email: u.email,
        roles: [...u.roles].sort(),
        manager: u.manager ?? null,
      });
    }
    return results;
  });
}
