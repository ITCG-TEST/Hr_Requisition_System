/** Importing old Excel / CSV files (Module 2, D2). */
import { z } from 'zod';

const interviewFields = (n: 1 | 2 | 3) =>
  [
    [`interview${n}Date`, `Interview ${n}: date`],
    [`interview${n}Interviewer`, `Interview ${n}: interviewer`],
    [`interview${n}Result`, `Interview ${n}: result`],
    [`interview${n}Remarks`, `Interview ${n}: remarks`],
  ] as const;

/** What a column of the file can become, in the order shown to HR. */
export const IMPORT_FIELD_LABELS = {
  receivedDate: 'Date received',
  fullName: 'Candidate name',
  source: 'Source',
  recruiterName: 'Recruiter name',
  phone: 'Phone',
  email: 'Email',
  currentLocation: 'Location',
  jobRole: 'Job role',
  domain: 'Department / Domain',
  experienceBand: 'Experience band',
  experienceYears: 'Experience (years)',
  currentCompany: 'Last / current company',
  currentDesignation: 'Last / current designation',
  qualification: 'Qualification',
  currentSalary: 'Current salary',
  expectedSalary: 'Expected salary',
  noticePeriod: 'Notice period',
  reasonForJobChange: 'Reason for job change',
  screening: 'HR screening',
  screeningRemarks: 'Screening remarks',
  ...(Object.fromEntries([
    ...interviewFields(1),
    ...interviewFields(2),
    ...interviewFields(3),
  ]) as Record<InterviewField, string>),
  lastContacted: 'Last contacted',
  contactedBy: 'Contacted by',
  finalDecision: 'Final decision',
  joiningDate: 'Joining date',
  linkedinUrl: 'Resume / LinkedIn',
  requestId: 'Request ID',
} as const;

type InterviewField = `interview${1 | 2 | 3}${'Date' | 'Interviewer' | 'Result' | 'Remarks'}`;
export type ImportField = keyof typeof IMPORT_FIELD_LABELS;
export const IMPORT_FIELDS = Object.keys(IMPORT_FIELD_LABELS) as [ImportField, ...ImportField[]];

/** Columns whose words must be one of a list. */
export const WORD_FIELDS = [
  'source',
  'domain',
  'experienceBand',
  'screening',
  'interviewResult',
  'finalDecision',
] as const;
export type WordField = (typeof WORD_FIELDS)[number];

export const SCREENING_STATUSES = ['PENDING', 'SELECTED', 'REJECTED', 'ON_HOLD'] as const;
export const INTERVIEW_RESULTS = ['SELECTED', 'REJECTED', 'ON_HOLD', 'PENDING_FEEDBACK'] as const;
export const FINAL_DECISIONS = [
  'IN_PROGRESS',
  'ON_HOLD',
  'SELECTED',
  'REJECTED',
  'OFFER_RELEASED',
  'OFFER_ACCEPTED',
  'OFFER_DECLINED',
  'JOINED',
  'NOT_JOINED',
  'WITHDRAWN',
  'NOT_RECORDED',
] as const;
export const SALARY_PERIODS = ['MONTH', 'YEAR'] as const;
export type SalaryPeriod = (typeof SALARY_PERIODS)[number];

/** "  Job   Fair " and "job fair" are the same word. */
export const normalizeWord = (word: string) =>
  word
    .trim()
    .toLowerCase()
    .replace(/[\s_]+/g, ' ')
    .replace(/[–—]/g, '-');

/** A word of the file → a list entry (id or fixed value); null = leave it empty. */
const words = z.record(z.string().max(200), z.string().max(60).nullable());

/** PUT /api/v1/imports/:id/mapping */
export const importMappingSchema = z
  .object({
    version: z.number().int().positive(),
    sheet: z.string().min(1).max(150),
    headerRow: z.number().int().min(1).max(100),
    /** Column position (0 = first) → field. Names repeat in real files, so never the name. */
    columns: z.record(z.string().regex(/^\d{1,3}$/), z.enum(IMPORT_FIELDS)),
    salaryPeriod: z.enum(SALARY_PERIODS).default('MONTH'),
    words: z.partialRecord(z.enum(WORD_FIELDS), words).default({}),
    /** Checking again throws away corrections and choices made on single rows. */
    discardRowChanges: z.boolean().default(false),
  })
  .superRefine((input, ctx) => {
    const fields = Object.values(input.columns);
    if (!fields.includes('fullName')) {
      ctx.addIssue({
        code: 'custom',
        path: ['columns'],
        message: 'Choose the column with the candidate name',
      });
    }
    for (const field of new Set(fields)) {
      if (fields.filter((f) => f === field).length > 1) {
        ctx.addIssue({
          code: 'custom',
          path: ['columns'],
          message: `“${IMPORT_FIELD_LABELS[field]}” is chosen for more than one column`,
        });
      }
    }
  });
export type ImportMapping = z.output<typeof importMappingSchema>;

export const IMPORT_ROW_FILTERS = [
  'all',
  'valid',
  'errors',
  'review',
  'duplicates',
  'skipped',
] as const;
export type ImportRowFilter = (typeof IMPORT_ROW_FILTERS)[number];

/** error: must be corrected (or the row left out). review: HR should look. */
export interface ImportIssue {
  field: ImportField;
  severity: 'error' | 'review';
  message: string;
}

/** A cell as it is in the file. */
export type ImportCell = string | number | boolean | null | { date: string };
/** One original cell: column letter, its heading, the value. */
export interface SourceCell {
  column: string;
  header: string;
  value: ImportCell;
}

export interface MappedInterview {
  round: number;
  date: string | null;
  interviewer: string | null;
  result: (typeof INTERVIEW_RESULTS)[number] | null;
  remarks: string | null;
}

/** A row in the system's terms. Empty = not in the file. */
export interface MappedRow {
  receivedDate: string | null;
  fullName: string | null;
  sourceId: string | null;
  recruiterName: string | null;
  phone: string | null;
  email: string | null;
  currentLocation: string | null;
  jobRole: string | null;
  domainId: string | null;
  experienceBandId: string | null;
  experienceYears: number | null;
  currentCompany: string | null;
  currentDesignation: string | null;
  qualification: string | null;
  currentSalary: number | null;
  expectedSalary: number | null;
  salaryPeriod: SalaryPeriod | null;
  noticePeriodDays: number | null;
  reasonForJobChange: string | null;
  screeningStatus: (typeof SCREENING_STATUSES)[number] | null;
  screeningRemarks: string | null;
  interviews: MappedInterview[];
  lastContacted: string | null;
  contactedBy: string | null;
  finalDecision: (typeof FINAL_DECISIONS)[number];
  joiningDate: string | null;
  linkedinUrl: string | null;
  requestId: string | null;
}

export interface ImportBatch {
  id: string;
  version: number;
  fileName: string;
  sizeBytes: number;
  status: 'UPLOADED' | 'MAPPED' | 'VALIDATED' | 'IMPORTED' | 'CANCELLED';
  uploadedBy: string;
  uploadedAt: string;
  sheet: string | null;
  headerRow: number | null;
  totalRows: number;
  validRows: number;
  errorRows: number;
  duplicateRows: number;
  /** Rows without problems that HR should look at ("Please look"; 0 unless being checked). */
  reviewRows: number;
  /** Left out by HR. */
  skippedRows: number;
  /** Possible duplicates that still need HR's choice; confirming needs none. */
  openDuplicates: number;
  /**
   * The same phone or email on several rows of this file, and nobody outside it (D5A).
   * people = groups; open = groups not yet marked "same person".
   */
  repeats: { people: number; rows: number; open: number };
  /** Rows with a "must be fixed" problem, by field (for "clear what can't be read"). */
  errorFields: Partial<Record<ImportField, number>>;
  importedRows: number;
  confirmedBy: string | null;
  confirmedAt: string | null;
  cancelReason: string | null;
  /** HR's last column choices and the words not in a list (null before the first check). */
  mapping: {
    sheet: string;
    headerRow: number;
    columns: Record<string, ImportField>;
    salaryPeriod: SalaryPeriod;
    words: Partial<Record<WordField, Record<string, string | null>>>;
    unknownWords: UnknownWord[];
  } | null;
  /** After confirming: where the rows are in verification (D4). */
  verification: Record<'PENDING' | 'APPROVED' | 'DUPLICATE_LINKED' | 'REJECTED', number>;
  /** The same file was uploaded before. */
  sameFileAs: { id: string; fileName: string; uploadedBy: string; uploadedAt: string }[];
}

/** GET /api/v1/imports/:id/columns?sheet=&headerRow= */
export interface ImportColumns {
  sheets: { name: string; rows: number }[];
  sheet: string;
  headerRow: number;
  columns: {
    index: number;
    /** A, B, … as Excel shows it. */
    letter: string;
    header: string;
    samples: string[];
    suggested: ImportField | null;
  }[];
  /** Rows around the chosen heading row, to check it is the right one. */
  firstRows: { row: number; cells: string[] }[];
}

export interface WordOption {
  value: string;
  label: string;
}

/** A word of the file that is in no list yet. */
export interface UnknownWord {
  field: WordField;
  word: string;
  rows: number;
  /** What HR chose for this word in an earlier file; undefined = never. */
  remembered?: string | null;
}

/** PUT /api/v1/imports/:id/mapping */
export interface ImportCheckResult {
  batch: ImportBatch;
  reviewRows: number;
  unknownWords: UnknownWord[];
  options: Record<WordField, WordOption[]>;
}

export interface ImportRow {
  id: string;
  rowNumber: number;
  version: number;
  source: SourceCell[];
  mapped: MappedRow;
  issues: ImportIssue[];
  possibleDuplicate: boolean;
  /** CREATE = a new candidate; LINK = the existing candidate below; SKIP = left out. */
  action: ImportRowAction;
  linkCandidate: { id: string; candidateNo: string; fullName: string } | null;
  /** HR's corrections, by field; the original row stays as it was. null = emptied. */
  corrections: Partial<Record<ImportField, string | null>>;
  /** HR has looked at this row's possible duplicates and chosen. */
  decided: boolean;
  /** HR said: the same person as this earlier row of the file (D5A). */
  sameAs: { id: string; rowNumber: number } | null;
  /** After confirming (D4). */
  verification: {
    status: 'PENDING' | 'APPROVED' | 'DUPLICATE_LINKED' | 'REJECTED';
    by: string | null;
    at: string | null;
    remarks: string | null;
    candidate: { id: string; candidateNo: string; fullName: string } | null;
  };
}

export const IMPORT_ROW_ACTIONS = ['CREATE', 'LINK', 'SKIP'] as const;
export type ImportRowAction = (typeof IMPORT_ROW_ACTIONS)[number];

/** PATCH /api/v1/imports/:id/rows/:rowId */
export const importRowChangeSchema = z
  .object({
    version: z.number().int().positive(),
    /** All corrections of the row (replaces the earlier ones). */
    corrections: z
      .partialRecord(z.enum(IMPORT_FIELDS), z.string().max(2000, 'This is too long').nullable())
      .optional(),
    action: z.enum(IMPORT_ROW_ACTIONS).optional(),
    linkCandidateId: z.uuid('Choose a candidate').optional(),
  })
  .superRefine((input, ctx) => {
    if (input.corrections === undefined && input.action === undefined) {
      ctx.addIssue({ code: 'custom', path: ['action'], message: 'Nothing to change' });
    }
    if ((input.action === 'LINK') !== (input.linkCandidateId !== undefined)) {
      ctx.addIssue({
        code: 'custom',
        path: ['linkCandidateId'],
        message: 'Choose a candidate to link, and only when linking',
      });
    }
  });
export type ImportRowChange = z.input<typeof importRowChangeSchema>;

export const importConfirmSchema = z.object({ version: z.number().int().positive() });

/** POST /imports/:id/same-person — repeats inside the file are one person each (D5A). */
export const importSamePersonSchema = z.object({ version: z.number().int().positive() });
/** POST /imports/:id/clear-field — empty what cannot be read in one column (D5A). */
export const importClearFieldSchema = z.object({
  version: z.number().int().positive(),
  field: z.enum(IMPORT_FIELDS, 'Choose a column'),
});
/** The most rows that can be chosen one by one (a whole tab is chosen with `tab`). */
export const IMPORT_BULK_MAX = 200;
/**
 * POST /imports/:id/rows/decide — leave out, or bring back, many rows at once (D5B).
 * Either the chosen rows (each at the version HR saw) or a whole tab (with the number
 * of rows HR saw in it: if it changed, nothing is changed).
 */
export const importBulkDecideSchema = z
  .object({
    action: z.enum(['SKIP', 'CREATE'], 'Choose what to do'),
    rows: z
      .array(z.object({ id: z.uuid(), version: z.number().int().positive() }))
      .min(1, 'Choose at least one row')
      .max(IMPORT_BULK_MAX, `Choose at most ${IMPORT_BULK_MAX} rows, or the whole tab`)
      .optional(),
    tab: z
      .object({ filter: z.enum(IMPORT_ROW_FILTERS), count: z.number().int().positive() })
      .optional(),
  })
  .refine((v) => (v.rows === undefined) !== (v.tab === undefined), {
    path: ['rows'],
    message: 'Choose rows, or a whole tab',
  });
export type ImportBulkDecide = z.input<typeof importBulkDecideSchema>;
/** What a bulk change did: the rows changed, and rows that lost "same as" (D5B). */
export interface ImportBulkResult {
  batch: ImportBatch;
  rows: number;
  sameAsCleared: number;
}

/** What a bulk tidy-up changed. */
export interface ImportTidyResult {
  batch: ImportBatch;
  rows: number;
}
export const importCancelSchema = z.object({
  version: z.number().int().positive(),
  reason: z.string().trim().max(500).optional(),
});

export interface ImportMatch {
  kind: 'candidate' | 'referral' | 'import';
  id: string;
  /** CAN-…, REF-… or the file name and row. */
  reference: string;
  name: string;
  phone: string | null;
  email: string | null;
  status: string | null;
  matchedOn: ('phone' | 'email')[];
}

/** GET /api/v1/imports/:id/rows/:rowId */
export interface ImportRowDetail extends ImportRow {
  /** Only what the viewer may see: candidates need candidate.manage, referrals referral.manage. */
  matches: ImportMatch[];
}
