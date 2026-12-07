/**
 * Dropdown lists (Module 2, D1A; A2). HR and Admin manage the recruitment lists; Admin
 * and Super Admin the company lists (admin.master_data).
 */
import { z } from 'zod';
import type { Permission } from './auth';

export const LIST_KEYS = [
  'sources',
  'domains',
  'designations',
  'departments',
  'locations',
  'employmentTypes',
  'interviewTypes',
  'contactMethods',
  'nonJoiningReasons',
] as const;
export type ListKey = (typeof LIST_KEYS)[number];

/** HR and Admin (D1A). The others are company lists: Admin and Super Admin (A2). */
export const RECRUITMENT_LISTS: readonly ListKey[] = ['sources', 'domains', 'designations'];
export const listPermission = (list: ListKey): Permission =>
  RECRUITMENT_LISTS.includes(list) ? 'admin.recruitment_lists' : 'admin.master_data';
/** Departments have no order of their own: always A to Z. */
export const canReorder = (list: ListKey) => list !== 'departments';

export const MAX_LIST_NAME = 100;

/** "  Human   Resources " → "Human Resources" */
export const cleanListName = (name: string) => name.trim().replace(/\s+/g, ' ');

const name = z
  .string({ error: 'Please write a name' })
  .transform(cleanListName)
  .pipe(
    z
      .string()
      .min(1, 'Please write a name')
      .max(MAX_LIST_NAME, `At most ${MAX_LIST_NAME} characters`)
      // No invisible characters, except the two joiners Indian scripts need.
      .regex(/^(?:[\u200c\u200d]|[^\p{Cc}\p{Cf}])*$/u, 'Please use normal letters and signs'),
  );

/** What the person was looking at: refused if someone else changed it meanwhile. */
const seen = z.object({ name: z.string(), isActive: z.boolean() });

export const addListItemSchema = z.object({ name });
export const changeListItemSchema = z.union([
  z.object({ name, seen }),
  z.object({ isActive: z.boolean(), seen }),
]);
export const reorderListSchema = z.object({
  /** The order before and after, as ids. */
  seen: z.array(z.uuid()),
  order: z.array(z.uuid()),
});

export interface ListItem {
  id: string;
  name: string;
  /** false = hidden: kept on old records, not offered on new ones. */
  isActive: boolean;
  /** The system itself uses it: cannot be renamed or hidden. */
  locked: boolean;
}
