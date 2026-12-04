/**
 * Referral timeline (Module 3, R7): when a referral was submitted, reached each stage,
 * and closed (hired, not selected or withdrawn). Built from the status history; no
 * contact details, resume or notes, so Admin may see it too (D-036).
 */
import { z } from 'zod';
import type { ReferralCategory, ReferralStatus } from './referral';

/** The stages a referral moves through, one step at a time (see nextReferralStatuses). */
export const REFERRAL_STAGES = [
  'SUBMITTED',
  'HR_REVIEW',
  'SHORTLISTED',
  'INTERVIEW',
  'SELECTED',
] as const;
export type ReferralStage = (typeof REFERRAL_STAGES)[number];

/** How a referral ended. */
export const REFERRAL_RESULTS = ['HIRED', 'REJECTED', 'WITHDRAWN'] as const;
export type ReferralResult = (typeof REFERRAL_RESULTS)[number];
export const REFERRAL_RESULT_OF: Partial<Record<ReferralStatus, ReferralResult>> = {
  JOINED: 'HIRED',
  REJECTED: 'REJECTED',
  WITHDRAWN: 'WITHDRAWN',
};
export const CLOSED_REFERRAL_STATUSES = ['JOINED', 'REJECTED', 'WITHDRAWN'] as const;

export interface ReferralTimeline {
  /** When each stage was reached (ISO); null = not reached. */
  stages: Record<ReferralStage, string | null>;
  /** atStage: the stage it was at when it closed. */
  closed: { at: string; result: ReferralResult; atStage: ReferralStatus } | null;
  /** Calendar days (company time) from submitted to closed, or to today while open. */
  days: number;
}

export interface ReferralTimelineItem {
  id: string;
  referralNo: string;
  candidateName: string;
  position: string | null;
  requestNo: string | null;
  category: ReferralCategory;
  status: ReferralStatus;
  referrerName: string;
  timeline: ReferralTimeline;
}

const day = z
  .string()
  .trim()
  .optional()
  .transform((s) => s || undefined)
  .pipe(
    z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, 'Choose a date')
      .optional(),
  );

export const referralTimelineQuerySchema = z
  .object({
    /** Referral ID, candidate name or referrer: never phone or email (Admin sees this). */
    search: z
      .string()
      .trim()
      .max(100)
      .optional()
      .transform((s) => s || undefined),
    state: z.enum(['open', 'closed']).optional(),
    result: z.enum(REFERRAL_RESULTS).optional(),
    /** Closed on or after / on or before (company dates). */
    closedFrom: day,
    closedTo: day,
    sort: z.enum(['newest', 'oldest']).default('newest'),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(20),
  })
  .refine((q) => !q.closedFrom || !q.closedTo || q.closedFrom <= q.closedTo, {
    path: ['closedTo'],
    message: 'The end date is before the start date',
  });
export type ReferralTimelineQuery = z.output<typeof referralTimelineQuerySchema>;

export const REFERRAL_TIMELINE_EXPORT_LIMIT = 5000;
