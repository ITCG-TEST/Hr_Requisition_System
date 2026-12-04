/**
 * Candidate processing (C1): adding candidates by hand, adding them to a requisition, and
 * recording each step of an application: screening, interviews, follow-ups, decisions,
 * joining. Old-data applications are history only and never change.
 *
 * Every step takes the application's `version` (someone else may have changed it).
 */
import { z } from 'zod';
import type { FinalDecision } from './candidate';
import { SALARY_PERIODS } from './import';

const version = z.number().int().positive();
const text = (max: number) =>
  z
    .string()
    .trim()
    .max(max, 'This is too long')
    .optional()
    .transform((s) => s || undefined);
const day = z.iso.date('Choose a date');
const moment = z.iso.datetime({ offset: true, message: 'Choose a date and time' });

// ---- decisions ---------------------------------------------------------------
/** Still being worked on: steps may be recorded. */
export const OPEN_DECISIONS = [
  'IN_PROGRESS',
  'ON_HOLD',
  'SELECTED',
  'OFFER_RELEASED',
  'OFFER_ACCEPTED',
] as const satisfies readonly FinalDecision[];

/** Decisions HR records by hand; JOINED / NOT_JOINED come from the joining step. */
export const MANUAL_DECISIONS = [
  'IN_PROGRESS',
  'ON_HOLD',
  'SELECTED',
  'REJECTED',
  'OFFER_RELEASED',
  'OFFER_ACCEPTED',
  'OFFER_DECLINED',
  'WITHDRAWN',
] as const satisfies readonly FinalDecision[];
export type ManualDecision = (typeof MANUAL_DECISIONS)[number];

/** Need a reason (shown to HR only). */
export const DECISIONS_WITH_REASON: readonly FinalDecision[] = [
  'REJECTED',
  'OFFER_DECLINED',
  'WITHDRAWN',
  'ON_HOLD',
];

const NEXT: Partial<Record<FinalDecision, ManualDecision[]>> = {
  IN_PROGRESS: ['SELECTED', 'ON_HOLD', 'REJECTED', 'WITHDRAWN'],
  ON_HOLD: ['IN_PROGRESS', 'REJECTED', 'WITHDRAWN'],
  SELECTED: ['OFFER_RELEASED', 'ON_HOLD', 'REJECTED', 'WITHDRAWN'],
  OFFER_RELEASED: ['OFFER_ACCEPTED', 'OFFER_DECLINED', 'WITHDRAWN'],
  OFFER_ACCEPTED: ['WITHDRAWN'],
};

/** What may follow the current decision. Empty = closed. */
export function nextDecisions(current: FinalDecision): ManualDecision[] {
  return NEXT[current] ?? [];
}
export const isOpenDecision = (d: FinalDecision) =>
  (OPEN_DECISIONS as readonly FinalDecision[]).includes(d);

// ---- schemas -----------------------------------------------------------------
/** POST /candidates — a candidate HR adds by hand. */
export const candidateCreateSchema = z
  .object({
    fullName: z
      .string({ error: 'Write the full name' })
      .trim()
      .min(2, 'Write the full name')
      .max(150, 'This is too long'),
    phone: text(30),
    email: z
      .union([z.literal(''), z.email('Not an email address').max(254)])
      .optional()
      .transform((s) => s || undefined),
    currentLocation: text(150),
    domainId: z.uuid().optional(),
    totalExperienceYears: z.number().min(0).max(60).optional(),
    currentCompany: text(150),
    currentDesignation: text(150),
    qualification: text(150),
    currentSalary: z.number().min(0).max(1_000_000_000).optional(),
    expectedSalary: z.number().min(0).max(1_000_000_000).optional(),
    salaryPeriod: z.enum(SALARY_PERIODS).optional(),
    noticePeriodDays: z.number().int().min(0).max(365).optional(),
    reasonForJobChange: text(2000),
    linkedinUrl: z
      .union([z.literal(''), z.url('Not a web address').max(300)])
      .optional()
      .transform((s) => s || undefined),
    sourceId: z.uuid('Choose a source'),
    receivedDate: day,
    /** Add to this requisition straight away. */
    requisitionId: z.uuid().optional(),
    /** Someone with the same phone or email exists, and HR says it is another person. */
    confirmNewPerson: z.boolean().default(false),
  })
  .superRefine((v, ctx) => {
    if (!v.phone && !v.email) {
      ctx.addIssue({ code: 'custom', path: ['phone'], message: 'Give a phone number or an email' });
    }
    if ((v.currentSalary !== undefined || v.expectedSalary !== undefined) && !v.salaryPeriod) {
      ctx.addIssue({ code: 'custom', path: ['salaryPeriod'], message: 'Per month or per year?' });
    }
  });
export type CandidateCreate = z.input<typeof candidateCreateSchema>;

/** POST /candidates/:id/applications */
export const addApplicationSchema = z.object({ requisitionId: z.uuid('Choose a requisition') });

export const screeningSchema = z.object({
  version,
  status: z.enum(['PENDING', 'SELECTED', 'REJECTED', 'ON_HOLD'], 'Choose a result'),
  screenedOn: day,
  remarks: text(2000),
});

export const interviewCreateSchema = z
  .object({
    version,
    interviewTypeId: z.uuid().optional(),
    scheduledAt: moment,
    interviewerId: z.uuid().optional(),
    externalInterviewerName: text(150),
    externalInterviewerEmail: z
      .union([z.literal(''), z.email('Not an email address').max(254)])
      .optional()
      .transform((s) => s || undefined),
    remarks: text(2000),
  })
  .refine((v) => Boolean(v.interviewerId) !== Boolean(v.externalInterviewerName), {
    path: ['interviewerId'],
    message: 'Choose an interviewer, or write the name of someone outside the company',
  });

export const interviewUpdateSchema = z
  .discriminatedUnion('action', [
    z.object({
      action: z.literal('RESULT'),
      result: z.enum(['SELECTED', 'REJECTED', 'ON_HOLD'], 'Choose a result'),
      remarks: text(2000),
    }),
    z.object({ action: z.literal('RESCHEDULE'), scheduledAt: moment, remarks: text(2000) }),
    z.object({ action: z.literal('CANCEL'), remarks: text(2000) }),
  ])
  .and(z.object({ version }));

export const followUpSchema = z.object({
  version,
  contactedAt: moment,
  contactMethodId: z.uuid().optional(),
  outcome: text(200),
  nextFollowUpOn: day.optional(),
  remarks: text(2000),
});

export const decisionSchema = z
  .object({
    version,
    decision: z.enum(MANUAL_DECISIONS, 'Choose a decision'),
    remarks: text(2000),
  })
  .refine((v) => !DECISIONS_WITH_REASON.includes(v.decision) || Boolean(v.remarks), {
    path: ['remarks'],
    message: 'Please say why',
  });

export const joiningSchema = z
  .discriminatedUnion('status', [
    z.object({ status: z.literal('JOINED'), joiningDate: day, remarks: text(2000) }),
    z.object({
      status: z.literal('NOT_JOINED'),
      nonJoiningReasonId: z.uuid('Choose a reason'),
      remarks: z.string().trim().min(1, 'Please say what happened').max(2000),
    }),
  ])
  .and(z.object({ version }));

/** GET /applications/options — the lists the steps use. */
export interface ApplicationOptions {
  requisitions: { id: string; name: string }[];
  interviewers: { id: string; name: string }[];
  interviewTypes: { id: string; name: string }[];
  contactMethods: { id: string; name: string }[];
  nonJoiningReasons: { id: string; name: string }[];
  sources: { id: string; name: string }[];
}
