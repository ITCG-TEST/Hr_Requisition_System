/** Candidates: search, one candidate's record, tiles and export (Module 2, D7). */
import { z } from 'zod';
import { FINAL_DECISIONS, type SalaryPeriod } from './import';
import type { VerificationStatus } from './verification';

export const CANDIDATE_ORIGINS = ['DIRECT', 'REFERRAL', 'IMPORT'] as const;
export type CandidateOrigin = (typeof CANDIDATE_ORIGINS)[number];
export type FinalDecision = (typeof FINAL_DECISIONS)[number];

export const FINAL_DECISION_LABEL: Record<FinalDecision, string> = {
  IN_PROGRESS: 'In progress',
  ON_HOLD: 'On hold',
  SELECTED: 'Selected',
  REJECTED: 'Rejected',
  OFFER_RELEASED: 'Offer released',
  OFFER_ACCEPTED: 'Offer accepted',
  OFFER_DECLINED: 'Offer declined',
  JOINED: 'Joined',
  NOT_JOINED: 'Not joined',
  WITHDRAWN: 'Withdrawn',
  NOT_RECORDED: 'Not recorded',
};

export const CANDIDATE_SORTS = ['newest', 'oldest', 'name', 'number'] as const;

const day = z.iso.date('Use a date like 2024-11-25').optional();

/** Filters shared by the list and the export. */
export const candidateFilterSchema = z
  .object({
    /** Name, CAN number, email, or at least 4 digits of the phone. */
    search: z
      .string()
      .trim()
      .max(100)
      .optional()
      .transform((s) => s || undefined),
    origin: z.enum(CANDIDATE_ORIGINS).optional(),
    sourceId: z.uuid().optional(),
    domainId: z.uuid().optional(),
    experienceBandId: z.uuid().optional(),
    /** Candidates with at least one application with this decision. */
    finalDecision: z.enum(FINAL_DECISIONS).optional(),
    receivedFrom: day,
    receivedTo: day,
    sort: z.enum(CANDIDATE_SORTS).default('newest'),
  })
  .refine((q) => !q.receivedFrom || !q.receivedTo || q.receivedFrom <= q.receivedTo, {
    path: ['receivedTo'],
    message: 'The end date is before the start date',
  });
export type CandidateFilter = z.output<typeof candidateFilterSchema>;

/** GET /api/v1/candidates */
export const candidateQuerySchema = candidateFilterSchema.and(
  z.object({
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(20),
  }),
);
export type CandidateQuery = z.output<typeof candidateQuerySchema>;

/** At most this many rows in one export (Module 2 plan, section 7). */
export const CANDIDATE_EXPORT_LIMIT = 5000;

export interface CandidateListItem {
  id: string;
  candidateNo: string;
  fullName: string;
  phone: string | null;
  email: string | null;
  currentLocation: string | null;
  currentCompany: string | null;
  currentDesignation: string | null;
  origin: CandidateOrigin;
  /** YYYY-MM-DD; empty only for old records. */
  receivedDate: string | null;
  source: string;
  domain: string | null;
  experienceBand: string | null;
  applications: number;
  /** The newest application. */
  latest: { job: string; decision: FinalDecision } | null;
}

/** GET /api/v1/candidates/options — for the filters; hidden list entries too (old records use them). */
export interface CandidateFilterOptions {
  sources: { id: string; name: string; hidden: boolean }[];
  domains: { id: string; name: string; hidden: boolean }[];
  experienceBands: { id: string; name: string; hidden: boolean }[];
}

/** GET /api/v1/candidates/summary — the six tiles. */
export interface CandidateSummary {
  total: number;
  /** Created by HR or from a referral. */
  newRecords: number;
  /** Created from an import. */
  imported: number;
  /** Confirmed import rows waiting for verification. */
  pendingVerification: number;
  /** Import rows approved. */
  verified: number;
  /** Import rows linked to an existing candidate. */
  duplicates: number;
}

export interface CandidateApplication {
  id: string;
  /** Send it back with every step (C1). */
  version: number;
  /** Steps may be recorded: not old data, decision still open, requisition still recruiting. */
  canRecord: boolean;
  /** Decisions HR may record now (C1). */
  nextDecisions: FinalDecision[];
  /** Joining (or not) may be recorded: the offer was accepted. */
  canRecordJoining: boolean;
  requisition: { id: string; requestNo: string; jobRole: string } | null;
  isLegacy: boolean;
  /** The requisition's job role, or the old file's. */
  jobRole: string | null;
  legacyRequestRef: string | null;
  recruiter: string | null;
  source: string | null;
  referralNo: string | null;
  fromImport: { batchId: string; fileName: string; rowNumber: number } | null;
  finalDecision: FinalDecision;
  createdAt: string;
  screenings: {
    status: 'PENDING' | 'SELECTED' | 'REJECTED' | 'ON_HOLD';
    screenedOn: string | null;
    by: string | null;
    remarks: string | null;
  }[];
  interviews: {
    id: string;
    round: number;
    at: string | null;
    timeUnknown: boolean;
    interviewer: string | null;
    status: 'SCHEDULED' | 'COMPLETED' | 'CANCELLED' | 'RESCHEDULED';
    result: 'SELECTED' | 'REJECTED' | 'ON_HOLD' | 'PENDING_FEEDBACK';
    remarks: string | null;
  }[];
  followUps: {
    at: string;
    timeUnknown: boolean;
    by: string | null;
    outcome: string | null;
    nextFollowUpOn: string | null;
    remarks: string | null;
  }[];
  decisions: { decision: FinalDecision; by: string; at: string; remarks: string | null }[];
  joining: {
    status: 'JOINED' | 'NOT_JOINED';
    joiningDate: string | null;
    dateUnknown: boolean;
    reason: string | null;
    remarks: string | null;
  } | null;
}

export type TimelineKind =
  | 'created'
  | 'application'
  | 'referral'
  | 'import'
  | 'screening'
  | 'interview'
  | 'follow_up'
  | 'decision'
  | 'joining';

/** One line of the candidate's history, newest first. */
export interface TimelineEvent {
  at: string;
  /** Old records: only the day is known. */
  dateOnly: boolean;
  kind: TimelineKind;
  text: string;
  by: string | null;
}

/** GET /api/v1/candidates/:id */
export interface CandidateDetail extends Omit<CandidateListItem, 'applications' | 'latest'> {
  version: number;
  qualification: string | null;
  totalExperienceYears: number | null;
  noticePeriodDays: number | null;
  reasonForJobChange: string | null;
  linkedinUrl: string | null;
  createdBy: string;
  createdAt: string;
  /** null: none recorded, or the viewer may not see salaries (see salaryHidden). */
  salary: {
    current: number | null;
    expected: number | null;
    currency: string;
    period: SalaryPeriod | null;
  } | null;
  salaryHidden: boolean;
  applications: CandidateApplication[];
  referrals: {
    id: string;
    referralNo: string;
    referrer: string;
    status: string;
    createdAt: string;
  }[];
  importRows: {
    id: string;
    batchId: string;
    fileName: string;
    rowNumber: number;
    status: VerificationStatus;
    verifiedBy: string | null;
    verifiedAt: string | null;
  }[];
  timeline: TimelineEvent[];
}
