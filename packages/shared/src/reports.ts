/**
 * Reports (R1, D-050): totals for a period, never a person's details. Needs report.view
 * (HR); the Excel file also report.export.
 *
 * What counts in the period (company days, both ends included):
 *   - requisitions:   raised in it
 *   - applications:   received in it (old imported records: the date received)
 *   - time to hire:   joined in it
 *   - referrals:      submitted in it
 * A department narrows everything to that department's requisitions.
 */
import { z } from 'zod';

// Empty = no limit; a real calendar date (30 February is refused).
const day = z
  .string()
  .trim()
  .optional()
  .transform((v) => v || undefined)
  .pipe(z.iso.date('Choose a date').optional());

export const reportQuerySchema = z
  .object({
    from: day,
    to: day,
    departmentId: z
      .string()
      .trim()
      .optional()
      .transform((v) => v || undefined)
      .pipe(z.uuid('Choose a department from the list').optional()),
    /** Old records brought in from spreadsheets; included unless "false". */
    old: z
      .enum(['true', 'false'])
      .default('true')
      .transform((v) => v === 'true'),
  })
  .refine((q) => !q.from || !q.to || q.from <= q.to, {
    path: ['to'],
    message: 'The end date is before the start date',
  });
export type ReportQuery = z.infer<typeof reportQuerySchema>;

/** The hiring funnel: each stage counts the applications that got at least that far. */
export const FUNNEL_STAGES = ['APPLIED', 'SCREENED', 'INTERVIEWED', 'OFFERED', 'JOINED'] as const;
export type FunnelStage = (typeof FUNNEL_STAGES)[number];
export const FUNNEL_STAGE_LABEL: Record<FunnelStage, string> = {
  APPLIED: 'Applications',
  SCREENED: 'Screened',
  INTERVIEWED: 'Interviewed',
  OFFERED: 'Offered',
  JOINED: 'Joined',
};

/** Where a requisition stands, as one word for the report. */
export const REQUISITION_STAGES = [
  'WITH_MANAGER',
  'CHANGES_REQUESTED',
  'WITH_HR',
  'APPROVED',
  'REJECTED',
  'CANCELLED',
] as const;
export type RequisitionStage = (typeof REQUISITION_STAGES)[number];
export const REQUISITION_STAGE_LABEL: Record<RequisitionStage, string> = {
  WITH_MANAGER: 'Waiting for the manager',
  CHANGES_REQUESTED: 'Sent back for changes',
  WITH_HR: 'Waiting for HR',
  APPROVED: 'Approved',
  REJECTED: 'Rejected',
  CANCELLED: 'Cancelled',
};

/** Median and average of a list of day counts (null when there are none). */
export interface DaysSummary {
  count: number;
  median: number | null;
  average: number | null;
  fastest: number | null;
  slowest: number | null;
}

export interface CountRow {
  name: string;
  count: number;
}

export interface ReportSummary {
  /** The period used: from / to as given (null = open end). */
  period: { from: string | null; to: string | null };
  department: string | null;
  includesOld: boolean;
  requisitions: {
    raised: number;
    byStage: Record<RequisitionStage, number>;
    /** Of the approved requisitions. */
    positions: { requested: number; filled: number; cancelled: number; open: number };
    /** Calendar days from raising to the manager's first decision / to HR's approval. */
    daysToManager: DaysSummary;
    daysToApproval: DaysSummary;
    byDepartment: {
      name: string;
      raised: number;
      approved: number;
      positions: number;
      filled: number;
      open: number;
    }[];
  };
  applications: {
    total: number;
    funnel: Record<FunnelStage, number>;
    /** Where each application stands now (the final decision). */
    outcomes: CountRow[];
    sources: { name: string; applications: number; joined: number }[];
    notJoiningReasons: CountRow[];
    recruiters: { name: string; applications: number; joined: number }[];
  };
  timeToHire: {
    /** From the date the application was received to the joining date. */
    fromApplication: DaysSummary;
    /** From HR's approval of the requisition to the joining date. */
    fromApproval: DaysSummary;
  };
  referrals: { submitted: number; byStatus: CountRow[]; joined: number };
  /** For the filter. */
  departments: { id: string; name: string }[];
}
