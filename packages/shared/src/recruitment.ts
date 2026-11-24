/**
 * Recruitment tracking of an approved requisition (Level 10): recruiter,
 * publishing for referrals, hold/resume, cancelling positions, closing.
 */
import { z } from 'zod';
import type { RequisitionSummary } from './requisition';

export const RECRUITMENT_ACTIONS = [
  'ASSIGN_RECRUITER',
  'PUBLISH',
  'UNPUBLISH',
  'HOLD',
  'RESUME',
  'CANCEL_POSITIONS',
  'CLOSE',
] as const;
export type RecruitmentAction = (typeof RECRUITMENT_ACTIONS)[number];

const version = z.number().int().positive();
const reason = (message: string) =>
  z.string({ error: message }).trim().min(1, message).max(2000, 'This is too long');

/** POST /api/v1/requisitions/:id/recruitment-action */
export const recruitmentActionSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('ASSIGN_RECRUITER'),
    version,
    recruiterId: z.uuid('Choose a recruiter'),
  }),
  z.object({ action: z.literal('PUBLISH'), version }),
  z.object({ action: z.literal('UNPUBLISH'), version }),
  z.object({
    action: z.literal('HOLD'),
    version,
    reason: reason('Please say why it is put on hold'),
  }),
  z.object({ action: z.literal('RESUME'), version }),
  z.object({
    action: z.literal('CANCEL_POSITIONS'),
    version,
    count: z
      .number({ error: 'How many positions?' })
      .int('Use a whole number')
      .min(1, 'Cancel at least 1 position'),
    reason: reason('Please say why the positions are cancelled'),
  }),
  z.object({
    action: z.literal('CLOSE'),
    version,
    reason: reason('Please add a closing remark'),
  }),
]);
export type RecruitmentActionInput = z.infer<typeof recruitmentActionSchema>;

export const RECRUITMENT_FILTERS = ['unassigned', 'mine', 'active', 'on_hold', 'finished'] as const;
export type RecruitmentFilter = (typeof RECRUITMENT_FILTERS)[number];

/** Positions still to fill = vacancies − filled − cancelled. */
export function openPositions(r: {
  vacancyCount: number;
  positionsFilled: number;
  positionsCancelled: number;
}) {
  return r.vacancyCount - r.positionsFilled - r.positionsCancelled;
}

/** One row on HR's Recruitment page. */
export interface RecruitmentItem extends RequisitionSummary {
  requesterName: string;
  recruiterName: string | null;
  positionsCancelled: number;
  isPublished: boolean;
}
