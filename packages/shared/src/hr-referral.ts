/** HR's side of referrals (Module 3, R4). */
import { z } from 'zod';
import {
  REFERRAL_CATEGORIES,
  REFERRAL_STATUSES,
  type ReferralCategory,
  type ReferralStatus,
} from './referral';
import type { ReferralTimeline } from './referral-timeline';
import type { NamedRef } from './requisition';

const FORWARD: Partial<Record<ReferralStatus, ReferralStatus>> = {
  SUBMITTED: 'HR_REVIEW',
  HR_REVIEW: 'SHORTLISTED',
  SHORTLISTED: 'INTERVIEW',
  INTERVIEW: 'SELECTED',
  SELECTED: 'JOINED',
};

/** One step forward, or reject / withdraw. Empty = the referral is closed. */
export function nextReferralStatuses(status: ReferralStatus): ReferralStatus[] {
  const forward = FORWARD[status];
  return forward ? [forward, 'REJECTED', 'WITHDRAWN'] : [];
}

const version = z.number().int().positive();

export const hrReferralStatusSchema = z
  .object({
    status: z.enum(REFERRAL_STATUSES, 'Choose a status'),
    remarks: z.string().trim().max(2000).optional(),
    version,
  })
  .superRefine((input, ctx) => {
    if (input.status === 'REJECTED' && !input.remarks) {
      ctx.addIssue({
        code: 'custom',
        path: ['remarks'],
        message: 'Please say why (only HR sees this)',
      });
    }
  });

export const hrReferralNoteSchema = z.object({
  note: z
    .string({ error: 'Please write a note' })
    .trim()
    .min(1, 'Please write a note')
    .max(2000, 'This is too long'),
  version,
});

export const linkRequisitionSchema = z.object({
  /** null removes the link. */
  requisitionId: z.uuid('Choose a requisition').nullable(),
  version,
});

export const linkCandidateSchema = z.object({
  /** null removes the link. */
  candidateId: z.uuid('Choose a candidate').nullable(),
  version,
});

export const processReferralSchema = z.object({
  /** The person has the same phone or email as a candidate, but is someone else. */
  confirmNewPerson: z.boolean().default(false),
  version,
});

/** Words to find a candidate by: at least two characters, so nobody lists everyone. */
export const candidateSearchSchema = z.object({
  search: z.string().trim().min(2, 'Type at least 2 characters').max(100),
});

export const hrReferralQuerySchema = z.object({
  search: z
    .string()
    .trim()
    .max(100)
    .optional()
    .transform((s) => s || undefined),
  status: z.enum(REFERRAL_STATUSES).optional(),
  category: z.enum(REFERRAL_CATEGORIES).optional(),
  domainId: z.uuid().optional(),
  sort: z.enum(['newest', 'oldest']).default('newest'),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});
export type HrReferralQuery = z.output<typeof hrReferralQuerySchema>;

export type MatchedOn = 'phone' | 'email';
export type RequisitionOption = NamedRef;
export interface CandidateOption {
  id: string;
  candidateNo: string;
  fullName: string;
  email: string | null;
  phone: string | null;
}

export interface HrReferral {
  id: string;
  referralNo: string;
  candidateName: string;
  phone: string;
  email: string;
  domain: string;
  position: string | null;
  requestNo: string | null;
  category: ReferralCategory;
  status: ReferralStatus;
  referrerName: string;
  submittedAt: string;
  possibleDuplicate: boolean;
}

export interface HrReferralDetail extends HrReferral {
  version: number;
  /** The viewer submitted it: they may look, but another HR user must handle it. */
  isOwn: boolean;
  currentDesignation: string | null;
  experienceYears: number;
  preferredLocations: string[];
  skills: string[];
  /** The referrer's remarks. */
  remarks: string | null;
  consent: { text: string; version: string; at: string };
  resume: { fileName: string; sizeBytes: number } | null;
  linkedRequisition: NamedRef | null;
  nextStatuses: ReferralStatus[];
  canLinkRequisition: boolean;
  /** Candidate parts are only for someone with candidate.manage. */
  linkedCandidate: { id: string; candidateNo: string; fullName: string } | null;
  /** Set once the person was added to recruitment; the links are then fixed. */
  application: { requestNo: string | null; candidateNo: string; addedAt: string } | null;
  /** May link a candidate and (unless processBlocked) add to recruitment. */
  canProcess: boolean;
  /** Why it cannot be added to recruitment yet. */
  processBlocked: string | null;
  /** Submitted, each stage and closed, with the days taken (R7). */
  timeline: ReferralTimeline;
  history: {
    status: ReferralStatus;
    isNote: boolean;
    by: string | null;
    remarks: string | null;
    at: string;
  }[];
  matches: {
    candidates: {
      id: string;
      candidateNo: string;
      fullName: string;
      email: string | null;
      phone: string | null;
      matchedOn: MatchedOn[];
    }[];
    referrals: {
      id: string;
      referralNo: string;
      candidateName: string;
      referrerName: string;
      status: ReferralStatus;
      submittedAt: string;
      matchedOn: MatchedOn[];
    }[];
  };
}
