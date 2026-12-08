/** Admin → Audit log (A4): who did what, when, and whether it was allowed. */
import { z } from 'zod';

export const AUDIT_OUTCOMES = ['SUCCESS', 'DENIED', 'FAILED'] as const;
export type AuditOutcome = (typeof AUDIT_OUTCOMES)[number];

/** The areas an admin manages: their details are shown. Others (HR's data) are hidden (SEC-004). */
export const ADMIN_AUDIT_AREAS = ['auth', 'user', 'settings', 'template', 'list'] as const;

const day = z
  .string()
  .trim()
  .optional()
  .transform((s) => s || undefined)
  .pipe(z.iso.date('Choose a date').optional());

export const auditQuerySchema = z
  .object({
    from: day,
    to: day,
    /** An area ("user") or one action ("user.created"). */
    action: z
      .string()
      .trim()
      .max(100)
      .regex(/^[a-z_.]*$/, 'Choose an action')
      .optional()
      .transform((s) => s || undefined),
    /** Part of the name of whoever did it. */
    actor: z
      .string()
      .trim()
      .max(100)
      .optional()
      .transform((s) => s || undefined),
    outcome: z.enum(AUDIT_OUTCOMES).optional(),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(50),
  })
  .refine((q) => !q.from || !q.to || q.from <= q.to, {
    path: ['to'],
    message: 'The end date is before the start date',
  });
export type AuditQuery = z.output<typeof auditQuerySchema>;

export interface AuditEntry {
  id: string;
  at: string;
  /** null: the system itself (e.g. the email worker). */
  actor: string | null;
  action: string;
  entityType: string;
  entityId: string | null;
  outcome: AuditOutcome;
  ipAddress: string | null;
  /** The details, only for the areas an admin manages. */
  details: unknown;
  detailsHidden: boolean;
}

export interface AuditOptions {
  /** Areas ("user") with their actions ("user.created"), as recorded so far. */
  areas: { area: string; actions: string[] }[];
}
