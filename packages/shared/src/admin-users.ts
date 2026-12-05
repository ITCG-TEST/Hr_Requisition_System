/**
 * Admin → Users (A1): who may sign in, their department, manager and roles.
 * People sign in with Microsoft only when an account with their email exists here.
 */
import { z } from 'zod';
import type { Role } from './index';

/**
 * The roles in their usual order. Kept here (not imported from index) so this file does
 * not load index while index loads it; the two lists are checked against each other.
 */
const ROLE_CODES = [
  'EMPLOYEE',
  'MANAGER',
  'HR',
  'ADMIN',
  'SUPER_ADMIN',
] as const satisfies readonly Role[];
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
const sameRoles: Same<(typeof ROLE_CODES)[number], Role> = true;
void sameRoles;

/** Only Super Admin (admin.manage_admins) gives or removes these (D-017). */
export const ADMIN_ROLES: readonly Role[] = ['ADMIN', 'SUPER_ADMIN'];

const optionalId = z
  .union([z.literal(''), z.uuid()])
  .optional()
  .transform((v) => v || null);

const userFields = {
  fullName: z
    .string({ error: 'Write the full name' })
    .trim()
    .min(2, 'Write the full name')
    .max(150, 'This is too long'),
  email: z
    .string({ error: 'Write the email address' })
    .trim()
    .toLowerCase()
    .pipe(z.email('Not an email address').max(254)),
  departmentId: optionalId,
  designationId: optionalId,
  locationId: optionalId,
  managerId: optionalId,
  /** Everyone is an employee; these are added. */
  roles: z.array(z.enum(ROLE_CODES)).max(ROLE_CODES.length).default([]),
};

/** POST /admin/users */
export const userCreateSchema = z.object({
  employeeCode: z
    .string({ error: 'Write the employee code' })
    .trim()
    .min(1, 'Write the employee code')
    .max(30, 'This is too long')
    .regex(/^[A-Za-z0-9-]+$/, 'Letters, digits and "-" only'),
  ...userFields,
});
export type UserCreate = z.input<typeof userCreateSchema>;

/** PATCH /admin/users/:id — the whole form; `updatedAt` as HR saw it. */
export const userUpdateSchema = z.object({
  ...userFields,
  isActive: z.boolean(),
  /** Why the manager changed (kept in the manager history). */
  managerChangeReason: z
    .string()
    .trim()
    .max(500, 'This is too long')
    .optional()
    .transform((s) => s || undefined),
  updatedAt: z.iso.datetime({ offset: true }),
});
export type UserUpdate = z.input<typeof userUpdateSchema>;

export const userListQuerySchema = z.object({
  search: z
    .string()
    .trim()
    .max(100)
    .optional()
    .transform((s) => s || undefined),
  role: z.enum(ROLE_CODES).optional(),
  departmentId: z.uuid().optional(),
  status: z.enum(['active', 'inactive', 'all']).default('active'),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});
export type UserListQuery = z.output<typeof userListQuerySchema>;

export interface AdminUserItem {
  id: string;
  employeeCode: string;
  fullName: string;
  email: string;
  department: string | null;
  designation: string | null;
  manager: string | null;
  roles: Role[];
  isActive: boolean;
  /** Signed in with Microsoft at least once (the accounts are linked). */
  microsoftLinked: boolean;
  lastLoginAt: string | null;
}

export interface AdminUserDetail extends AdminUserItem {
  departmentId: string | null;
  designationId: string | null;
  locationId: string | null;
  managerId: string | null;
  updatedAt: string;
  directReports: number;
  /** Requisitions waiting for this person's approval. */
  waitingApprovals: number;
  managerHistory: {
    from: string | null;
    to: string | null;
    by: string | null;
    reason: string | null;
    at: string;
  }[];
  /** The viewer may change Admin / Super Admin roles of this user. */
  canChangeAdminRoles: boolean;
  /** This is the viewer: no deactivating, no removing their own admin roles. */
  isSelf: boolean;
}

export interface AdminUserOptions {
  roles: { code: Role; name: string; adminOnly: boolean }[];
  departments: { id: string; name: string }[];
  designations: { id: string; name: string }[];
  locations: { id: string; name: string }[];
  managers: { id: string; name: string }[];
}
