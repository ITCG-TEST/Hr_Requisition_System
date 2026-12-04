/**
 * Authentication and permission types shared by frontend and backend (Level 5).
 *
 * A ROLE (Employee, Manager, HR, Admin) is a bundle of PERMISSIONS.
 * Code always checks a permission, never a role name, so access can be changed
 * by editing role_permissions without touching code.
 */
import type { Role } from './index';

/** Every permission in the system. The database seed must match this list exactly. */
export const PERMISSIONS = [
  'requisition.create',
  'requisition.view_own',
  'vacancy.view_published',
  'referral.create',
  'referral.view_own',
  'requisition.manager_queue',
  'requisition.hr_queue',
  'requisition.approve_hr',
  'recruitment.manage',
  'requisition.publish',
  'candidate.manage',
  'candidate.view_confidential',
  'candidate.export',
  'import.manage',
  'referral.manage',
  'referral.view_timeline',
  'report.view',
  'report.export',
  'admin.users',
  'admin.master_data',
  'admin.recruitment_lists',
  'admin.settings',
  'admin.templates',
  'admin.manage_admins',
  'audit.view',
] as const;

export type Permission = (typeof PERMISSIONS)[number];

/** dev = pick a test user (development only); entra = Microsoft sign-in. */
export const AUTH_MODES = ['dev', 'entra'] as const;
export type AuthMode = (typeof AUTH_MODES)[number];

/** Header the frontend sends in dev mode: the employee code of the chosen test user. */
export const DEV_USER_HEADER = 'X-Dev-User';

/** GET /api/v1/auth/config — public; tells the web app which sign-in screen to show. */
export interface AuthConfig {
  mode: AuthMode;
}

/** GET /api/v1/auth/me — who is signed in and what they may do. */
export interface CurrentUser {
  id: string;
  employeeCode: string;
  fullName: string;
  email: string;
  designation: string | null;
  department: string | null;
  managerId: string | null;
  roles: Role[];
  permissions: Permission[];
}

/**
 * The five main dummy logins, one per role, in the order the sign-in page shows
 * them. Development only: the seed never creates them in production.
 */
export const MAIN_DEV_LOGINS = [
  'DEV-0004', // Employee
  'DEV-0003', // Manager
  'DEV-0002', // HR
  'DEV-0001', // Admin
  'DEV-0007', // Super Admin
] as const;

/** GET /api/v1/auth/dev-users — the test-user picker (dev mode only). */
export interface DevUserOption {
  employeeCode: string;
  fullName: string;
  designation: string | null;
  roles: Role[];
}
