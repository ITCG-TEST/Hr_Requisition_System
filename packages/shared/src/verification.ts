/** Verifying imported rows (Module 2, D4). */
import { z } from 'zod';

export const VERIFY_DECISIONS = ['APPROVE', 'LINK', 'REJECT'] as const;
export type VerifyDecision = (typeof VERIFY_DECISIONS)[number];

export const VERIFICATION_STATUSES = [
  'PENDING',
  'APPROVED',
  'DUPLICATE_LINKED',
  'REJECTED',
] as const;
export type VerificationStatus = (typeof VERIFICATION_STATUSES)[number];

/** Fields HR may copy into an existing candidate, only where that candidate has nothing. */
export const COPYABLE_FIELDS = [
  'email',
  'phone',
  'currentLocation',
  'domainId',
  'experienceBandId',
  'totalExperienceYears',
  'currentCompany',
  'currentDesignation',
  'qualification',
  'salary',
  'noticePeriodDays',
  'reasonForJobChange',
  'linkedinUrl',
] as const;
export type CopyableField = (typeof COPYABLE_FIELDS)[number];

const remarks = z.string().trim().max(2000, 'This is too long').optional();

/** POST /api/v1/verification/:rowId */
export const verifyDecisionSchema = z
  .object({
    version: z.number().int().positive(),
    decision: z.enum(VERIFY_DECISIONS, 'Choose approve, link or reject'),
    /** LINK: the existing candidate. */
    candidateId: z.uuid('Choose a candidate').optional(),
    /** APPROVE although a candidate has the same phone or email. */
    confirmNewPerson: z.boolean().default(false),
    /** LINK: fields to copy into the candidate where it has none. */
    copyEmpty: z.array(z.enum(COPYABLE_FIELDS)).max(COPYABLE_FIELDS.length).default([]),
    remarks,
  })
  .superRefine((input, ctx) => {
    if ((input.decision === 'LINK') !== (input.candidateId !== undefined)) {
      ctx.addIssue({
        code: 'custom',
        path: ['candidateId'],
        message: 'Choose a candidate to link, and only when linking',
      });
    }
    if (input.decision !== 'LINK' && input.copyEmpty.length > 0) {
      ctx.addIssue({ code: 'custom', path: ['copyEmpty'], message: 'Only when linking' });
    }
    if (input.decision === 'REJECT' && !input.remarks) {
      ctx.addIssue({ code: 'custom', path: ['remarks'], message: 'Please say why' });
    }
  });
export type VerifyDecisionInput = z.input<typeof verifyDecisionSchema>;

/** POST /api/v1/verification/bulk — each row is decided on its own. */
export const verifyBulkSchema = z
  .object({
    decision: z.enum(['APPROVE', 'REJECT']),
    rows: z
      .array(z.object({ id: z.uuid(), version: z.number().int().positive() }))
      .min(1, 'Choose at least one row')
      .max(100, 'At most 100 rows at once'),
    remarks,
  })
  .superRefine((input, ctx) => {
    if (input.decision === 'REJECT' && !input.remarks) {
      ctx.addIssue({ code: 'custom', path: ['remarks'], message: 'Please say why' });
    }
    if (new Set(input.rows.map((r) => r.id)).size !== input.rows.length) {
      ctx.addIssue({ code: 'custom', path: ['rows'], message: 'A row is chosen twice' });
    }
  });

export const verificationQuerySchema = z.object({
  status: z.enum(VERIFICATION_STATUSES).default('PENDING'),
  batchId: z.uuid().optional(),
  search: z
    .string()
    .trim()
    .max(100)
    .optional()
    .transform((s) => s || undefined),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});
export type VerificationQuery = z.output<typeof verificationQuerySchema>;

/** One row in the verification list. */
export interface VerificationItem {
  id: string;
  batchId: string;
  fileName: string;
  rowNumber: number;
  version: number;
  fullName: string | null;
  phone: string | null;
  email: string | null;
  jobRole: string | null;
  receivedDate: string | null;
  /** HR's choice when the import was prepared. */
  action: 'CREATE' | 'LINK' | 'SKIP';
  possibleDuplicate: boolean;
  /** Same person as this earlier row of the file: approving links to its candidate. */
  sameAsRow: number | null;
  status: VerificationStatus;
  verifiedBy: string | null;
  verifiedAt: string | null;
  remarks: string | null;
  candidate: { id: string; candidateNo: string; fullName: string } | null;
}

export type BulkResult =
  | { id: string; ok: true; status: VerificationStatus; candidateNo: string | null }
  | { id: string; ok: false; message: string };
