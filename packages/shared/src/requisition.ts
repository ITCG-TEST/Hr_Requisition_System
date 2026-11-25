/**
 * Requisition types and the input validation rules (Level 6).
 *
 * The SAME schema runs in the browser (instant feedback on the form) and on
 * the server (the real check — a browser can always be bypassed).
 */
import { z } from 'zod';
import type { RecruitmentAction } from './recruitment';

export const HIRING_TYPES = ['NEW_POSITION', 'REPLACEMENT'] as const;
export type HiringType = (typeof HIRING_TYPES)[number];

export const HIRING_PRIORITIES = ['LOW', 'MEDIUM', 'HIGH', 'URGENT'] as const;
export type HiringPriority = (typeof HIRING_PRIORITIES)[number];

export const MANAGER_STATUSES = ['PENDING', 'APPROVED', 'REJECTED', 'CHANGES_REQUESTED'] as const;
export type ManagerStatus = (typeof MANAGER_STATUSES)[number];

export const HR_STATUSES = [
  'NOT_STARTED',
  'PENDING',
  'APPROVED',
  'REJECTED',
  'CLARIFICATION_REQUIRED',
] as const;
export type HrStatus = (typeof HR_STATUSES)[number];

export const RECRUITMENT_STATUSES = [
  'NOT_STARTED',
  'APPROVED_FOR_RECRUITMENT',
  'IN_PROGRESS',
  'ON_HOLD',
  'PARTIALLY_FILLED',
  'COMPLETED',
  'CANCELLED',
  'CLOSED',
] as const;
export type RecruitmentStatus = (typeof RECRUITMENT_STATUSES)[number];

export const REQUISITION_LIMITS = {
  maxVacancies: 100,
  maxExperienceYears: 50,
  maxSkills: 30,
  maxSkillLength: 60,
  maxReasonLength: 2000,
  maxDescriptionLength: 10000,
  maxRemarksLength: 2000,
  maxSalary: 999_999_999_999,
} as const;

const requiredText = (label: string, max: number) =>
  z
    .string({ error: `${label} is required` })
    .trim()
    .min(1, `${label} is required`)
    .max(max, `${label} must be at most ${max} characters`);

const experience = (label: string) =>
  z
    .number({ error: `${label} is required` })
    .min(0, `${label} cannot be negative`)
    .max(REQUISITION_LIMITS.maxExperienceYears, `${label} looks too high`)
    .multipleOf(0.5, `${label} can be in steps of half a year`);

const salary = (label: string) =>
  z
    .number({ error: `${label} must be a number` })
    .positive(`${label} must be more than zero`)
    .max(REQUISITION_LIMITS.maxSalary, `${label} is too large`)
    .multipleOf(0.01, `${label} can have at most 2 decimals`)
    .nullable()
    .optional();

/** What the requester fills in. Requester, department, manager and dates come from the server. */
export const requisitionInputSchema = z
  .object({
    jobRoleId: z.uuid('Choose a job role'),
    locationId: z.uuid('Choose a location'),
    domainId: z.uuid('Choose a domain'),
    employmentTypeId: z.uuid('Choose an employment type'),
    hiringType: z.enum(HIRING_TYPES, 'Choose a hiring type'),
    priority: z.enum(HIRING_PRIORITIES, 'Choose a priority'),
    vacancyCount: z
      .number({ error: 'Number of vacancies is required' })
      .int('Number of vacancies must be a whole number')
      .min(1, 'At least 1 vacancy')
      .max(REQUISITION_LIMITS.maxVacancies, `At most ${REQUISITION_LIMITS.maxVacancies} vacancies`),
    minExperienceYears: experience('Minimum experience'),
    maxExperienceYears: experience('Maximum experience'),
    salaryBudgetMin: salary('Budget from'),
    salaryBudgetMax: salary('Budget to'),
    salaryCurrency: z
      .string()
      .regex(/^[A-Z]{3}$/, 'Currency must be a 3-letter code such as INR')
      .optional(),
    reasonForHiring: requiredText('Reason for hiring', REQUISITION_LIMITS.maxReasonLength),
    jobDescription: requiredText('Job description', REQUISITION_LIMITS.maxDescriptionLength),
    requiredSkills: z
      .array(
        z
          .string()
          .trim()
          .min(1, 'A skill cannot be empty')
          .max(REQUISITION_LIMITS.maxSkillLength, 'A skill name is too long'),
      )
      .min(1, 'Add at least one skill')
      .max(REQUISITION_LIMITS.maxSkills, `At most ${REQUISITION_LIMITS.maxSkills} skills`)
      // Remove duplicates, ignoring case: ["React", "react"] → ["React"]
      .transform((skills) =>
        skills.filter(
          (skill, i) => skills.findIndex((s) => s.toLowerCase() === skill.toLowerCase()) === i,
        ),
      ),
    remarks: z.string().trim().max(REQUISITION_LIMITS.maxRemarksLength).optional(),
  })
  .superRefine((input, ctx) => {
    if (input.minExperienceYears > input.maxExperienceYears) {
      ctx.addIssue({
        code: 'custom',
        path: ['maxExperienceYears'],
        message: 'Maximum experience must be at least the minimum',
      });
    }
    const { salaryBudgetMin: min, salaryBudgetMax: max } = input;
    if (min != null && max != null && min > max) {
      ctx.addIssue({
        code: 'custom',
        path: ['salaryBudgetMax'],
        message: '"Budget to" must be at least "Budget from"',
      });
    }
  });

/** What the form holds (before cleaning). */
export type RequisitionInput = z.input<typeof requisitionInputSchema>;
/** What is sent after validation (trimmed, skills de-duplicated). */
export type RequisitionValidated = z.output<typeof requisitionInputSchema>;

/** GET /api/v1/requisitions/mine/summary — the dashboard tiles. */
export interface MyRequisitionCounts {
  total: number;
  /** Changes requested by the manager or a question from HR: the requester must act. */
  needsYourAction: number;
  waitingForManager: number;
  waitingForHr: number;
  inRecruitment: number;
  closed: number;
}

export interface NamedRef {
  id: string;
  name: string;
}

/** GET /api/v1/requisitions/form-options */
export interface RequisitionFormOptions {
  requester: { fullName: string; department: NamedRef | null; manager: NamedRef | null };
  /** Problems that stop this person submitting at all (e.g. no reporting manager). */
  blockers: string[];
  today: string;
  jobRoles: NamedRef[];
  locations: NamedRef[];
  domains: NamedRef[];
  employmentTypes: NamedRef[];
  hiringTypes: readonly HiringType[];
  priorities: readonly HiringPriority[];
  currencies: { default: string; allowed: string[] };
}

/** One row in "My requisitions". */
export interface RequisitionSummary {
  id: string;
  requestNo: string;
  jobRole: string;
  department: string;
  vacancyCount: number;
  priority: HiringPriority;
  requisitionDate: string;
  managerStatus: ManagerStatus;
  hrStatus: HrStatus;
  recruitmentStatus: RecruitmentStatus;
  positionsFilled: number;
  createdAt: string;
}

/**
 * What the viewer may do right now (computed by the server for the viewer):
 *   MANAGER_DECIDE  the assigned manager may approve / reject / ask for changes
 *   HR_DECIDE       HR may approve for recruitment / reject / ask the requester a question
 *   CANCEL          the requester may cancel it, until the manager decides
 *   RESUBMIT        the requester may edit and send it back (after "changes requested" by the
 *                   manager, or a question from HR)
 */
export const REQUISITION_ACTIONS = ['MANAGER_DECIDE', 'HR_DECIDE', 'RESUBMIT', 'CANCEL'] as const;
/** Plus HR's recruitment actions after both approvals (recruitment.ts, Level 10). */
export type RequisitionAction = (typeof REQUISITION_ACTIONS)[number] | RecruitmentAction;

export interface RequisitionDetail extends RequisitionSummary {
  /** Optimistic locking: send it back with any change; a mismatch means someone else changed it. */
  version: number;
  allowedActions: RequisitionAction[];
  requester: NamedRef & { employeeCode: string };
  manager: NamedRef;
  recruiter: NamedRef | null;
  positionsCancelled: number;
  /** Visible to employees as an open vacancy for referrals. */
  isPublished: boolean;
  location: NamedRef;
  domain: NamedRef;
  employmentType: NamedRef;
  jobRoleId: string;
  hiringType: HiringType;
  minExperienceYears: number;
  maxExperienceYears: number;
  /** Money is sent as text ("1200000.00") so no precision is ever lost. */
  salaryBudgetMin: string | null;
  salaryBudgetMax: string | null;
  salaryCurrency: string;
  reasonForHiring: string;
  jobDescription: string;
  requiredSkills: string[];
  remarks: string | null;
  requirementReceivedAt: string;
  approvals: {
    stage: 'MANAGER' | 'HR';
    cycle: number;
    decision: string;
    actor: string;
    remarks: string | null;
    decidedAt: string;
  }[];
  history: {
    eventType: string;
    actor: string | null;
    remarks: string | null;
    occurredAt: string;
  }[];
}

export const MY_REQUISITION_FILTERS = ['all', 'open', 'closed'] as const;
export type MyRequisitionFilter = (typeof MY_REQUISITION_FILTERS)[number];

export interface Page<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}

// ---------------------------------------------------------------------------
// Manager approval (Level 8)
// ---------------------------------------------------------------------------

export const MANAGER_DECISIONS = ['APPROVED', 'REJECTED', 'CHANGES_REQUESTED'] as const;
export type ManagerDecision = (typeof MANAGER_DECISIONS)[number];

/** POST /api/v1/requisitions/:id/manager-decision — BR-017: remarks required unless approving. */
export const managerDecisionSchema = z
  .object({
    decision: z.enum(MANAGER_DECISIONS, 'Choose approve, reject or ask for changes'),
    remarks: z
      .string()
      .trim()
      .max(REQUISITION_LIMITS.maxRemarksLength, 'Remarks are too long')
      .optional(),
    version: z.number().int().positive(),
  })
  .superRefine((input, ctx) => {
    if (input.decision !== 'APPROVED' && !input.remarks) {
      ctx.addIssue({
        code: 'custom',
        path: ['remarks'],
        message:
          input.decision === 'REJECTED'
            ? 'Please say why you are rejecting it'
            : 'Please say what should be changed',
      });
    }
  });
export type ManagerDecisionInput = z.input<typeof managerDecisionSchema>;

/** PUT /api/v1/requisitions/:id — the requisition fields plus the version that was edited. */
export const versionSchema = z.object({ version: z.number().int().positive() });

/** POST /api/v1/requisitions/:id/cancel — the requester, until the manager decides. */
export const cancelRequisitionSchema = z.object({
  reason: requiredText('Reason', REQUISITION_LIMITS.maxReasonLength),
  version: z.number().int().positive(),
});

export const MANAGER_QUEUE_FILTERS = ['pending', 'decided'] as const;
export type ManagerQueueFilter = (typeof MANAGER_QUEUE_FILTERS)[number];

/** One row in the manager's approval queue. */
export interface ManagerQueueItem extends RequisitionSummary {
  requesterName: string;
  /** Which review round this is (2+ = sent back after changes). */
  managerCycle: number;
  requirementReceivedAt: string;
}

// ---------------------------------------------------------------------------
// HR approval (Level 9)
// ---------------------------------------------------------------------------

export const HR_DECISIONS = ['APPROVED', 'REJECTED', 'CLARIFICATION_REQUIRED'] as const;
export type HrDecision = (typeof HR_DECISIONS)[number];

/** POST /api/v1/requisitions/:id/hr-decision — BR-017: remarks required unless approving. */
export const hrDecisionSchema = z
  .object({
    decision: z.enum(HR_DECISIONS, 'Choose approve, reject or ask a question'),
    remarks: z
      .string()
      .trim()
      .max(REQUISITION_LIMITS.maxRemarksLength, 'Remarks are too long')
      .optional(),
    version: z.number().int().positive(),
  })
  .superRefine((input, ctx) => {
    if (input.decision !== 'APPROVED' && !input.remarks) {
      ctx.addIssue({
        code: 'custom',
        path: ['remarks'],
        message:
          input.decision === 'REJECTED'
            ? 'Please say why you are rejecting it'
            : 'Please write your question for the requester',
      });
    }
  });

export const HR_QUEUE_FILTERS = ['pending', 'clarification', 'decided'] as const;
export type HrQueueFilter = (typeof HR_QUEUE_FILTERS)[number];

/** One row in HR's approval queue. */
export interface HrQueueItem extends RequisitionSummary {
  requesterName: string;
  managerName: string;
  /** Which HR review round this is (2+ = answered a question from HR). */
  hrCycle: number;
}

/** Optional note sent with a resubmission ("answer to HR", "what I changed"). */
export const resubmitNoteSchema = z.object({
  responseNote: z.string().trim().max(REQUISITION_LIMITS.maxRemarksLength).optional(),
});
