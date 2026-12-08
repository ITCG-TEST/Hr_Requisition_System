/**
 * @hr/shared — the single source of truth used by BOTH frontend and backend.
 * Later levels add Zod schemas and status enums here.
 */

export const APP_NAME = 'HR Recruitment Management System';
export const COMPANY_NAME = 'ITCG Solutions Pvt Ltd';

/** The four system roles from SRS §3, plus SUPER_ADMIN (owner request, D-017). */
export const ROLES = ['EMPLOYEE', 'MANAGER', 'HR', 'ADMIN', 'SUPER_ADMIN'] as const;

/** A TypeScript type derived from the list: 'EMPLOYEE' | 'MANAGER' | 'HR' | 'ADMIN' | 'SUPER_ADMIN' */
export type Role = (typeof ROLES)[number];

export * from './api';
export * from './auth';
export * from './requisition';
export * from './recruitment';
export * from './contact';
export * from './referral';
export * from './hr-referral';
export * from './referral-timeline';
export * from './lists';
export * from './import';
export * from './verification';
export * from './candidate';
export * from './application';
export * from './admin-users';
export * from './admin-settings';
export * from './admin-audit';
export * from './reports';
