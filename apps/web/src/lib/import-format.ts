/** Words for the import screens (Module 2, D5). */
import {
  IMPORT_FIELD_LABELS,
  type ImportBatch,
  type ImportCell,
  type ImportField,
  type CopyableField,
  type ImportRow,
  type MappedRow,
  type VerificationStatus,
  type WordField,
} from '@hr/shared';
import { formatDate, formatMoney, type Tone } from './format';

export const BATCH_STATUS: Record<ImportBatch['status'], { label: string; tone: Tone }> = {
  UPLOADED: { label: 'Choose columns', tone: 'warning' },
  MAPPED: { label: 'Choose columns', tone: 'warning' },
  VALIDATED: { label: 'Being checked', tone: 'info' },
  IMPORTED: { label: 'Confirmed', tone: 'success' },
  CANCELLED: { label: 'Cancelled', tone: 'neutral' },
};

export const ACTION_LABEL: Record<ImportRow['action'], string> = {
  CREATE: 'New person',
  LINK: 'Link to candidate',
  SKIP: 'Left out',
};

export const VERIFICATION_LABEL: Record<ImportRow['verification']['status'], string> = {
  PENDING: 'Waiting for verification',
  APPROVED: 'Approved',
  DUPLICATE_LINKED: 'Linked',
  REJECTED: 'Rejected',
};

export const WORD_FIELD_LABEL: Record<WordField, string> = {
  source: 'Source',
  domain: 'Department / Domain',
  experienceBand: 'Experience band',
  screening: 'HR screening',
  interviewResult: 'Interview result',
  finalDecision: 'Final decision',
};

export const fieldLabel = (field: ImportField) => IMPORT_FIELD_LABELS[field];

export function cellText(value: ImportCell | undefined): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'object') return value.date;
  return String(value);
}

/** What the file says for a field, through the chosen column; '' if no column. */
export function originalValue(
  row: ImportRow,
  columns: Record<string, ImportField>,
  field: ImportField,
): string {
  const index = Object.entries(columns).find(([, f]) => f === field)?.[0];
  if (index === undefined) return '';
  const letter = columnLetter(Number(index));
  return cellText(row.source.find((c) => c.column === letter)?.value);
}

/** 0 → A, 25 → Z, 26 → AA. */
export function columnLetter(index: number): string {
  let letters = '';
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) {
    letters = String.fromCharCode(65 + ((n - 1) % 26)) + letters;
  }
  return letters;
}

export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// --- Verification (D6) -------------------------------------------------------

export const VERIFICATION_TONE: Record<VerificationStatus, Tone> = {
  PENDING: 'warning',
  APPROVED: 'success',
  DUPLICATE_LINKED: 'info',
  REJECTED: 'neutral',
};

type Lookup = (field: WordField, value: string | null) => string | null;
const amount = (n: number | null) => (n === null ? null : formatMoney(String(n), 'INR'));
const per = (m: MappedRow) => (m.salaryPeriod === 'YEAR' ? 'per year' : 'per month');

/** What a row says, in the system's terms, as label and text; empty fields are left out. */
export function rowFacts(m: MappedRow, word: Lookup): [string, string][] {
  const salary = (n: number | null) => (amount(n) ? `${amount(n)} ${per(m)}` : null);
  const facts: [string, string | null][] = [
    ['Date received', m.receivedDate && formatDate(m.receivedDate)],
    ['Source', word('source', m.sourceId)],
    ['Recruiter name', m.recruiterName],
    ['Phone', m.phone],
    ['Email', m.email],
    ['Location', m.currentLocation],
    ['Job role', m.jobRole],
    ['Department / Domain', word('domain', m.domainId)],
    ['Experience band', word('experienceBand', m.experienceBandId)],
    ['Experience (years)', m.experienceYears === null ? null : String(m.experienceYears)],
    ['Last / current company', m.currentCompany],
    ['Last / current designation', m.currentDesignation],
    ['Qualification', m.qualification],
    ['Current salary', salary(m.currentSalary)],
    ['Expected salary', salary(m.expectedSalary)],
    ['Notice period', m.noticePeriodDays === null ? null : plural(m.noticePeriodDays, 'day')],
    ['Reason for job change', m.reasonForJobChange],
    ['HR screening', word('screening', m.screeningStatus)],
    ['Screening remarks', m.screeningRemarks],
    ...m.interviews.map((i): [string, string | null] => [
      `Interview ${i.round}`,
      [i.date && formatDate(i.date), i.interviewer, word('interviewResult', i.result), i.remarks]
        .filter(Boolean)
        .join(' · ') || null,
    ]),
    ['Last contacted', m.lastContacted && formatDate(m.lastContacted)],
    ['Contacted by', m.contactedBy],
    ['Final decision', word('finalDecision', m.finalDecision)],
    ['Joining date', m.joiningDate && formatDate(m.joiningDate)],
    ['Resume / LinkedIn', m.linkedinUrl],
    ['Request ID', m.requestId],
  ];
  return facts.filter((f): f is [string, string] => Boolean(f[1]));
}

/** Fields that may fill an existing candidate's empty ones, with the row's value. */
export function copyChoices(
  m: MappedRow,
  word: Lookup,
): { field: CopyableField; label: string; value: string }[] {
  const salary = [
    amount(m.currentSalary) && `current ${amount(m.currentSalary)}`,
    amount(m.expectedSalary) && `expected ${amount(m.expectedSalary)}`,
  ]
    .filter(Boolean)
    .join(', ');
  const all: { field: CopyableField; label: string; value: string | null }[] = [
    { field: 'email', label: 'Email', value: m.email },
    { field: 'phone', label: 'Phone', value: m.phone },
    { field: 'currentLocation', label: 'Location', value: m.currentLocation },
    { field: 'domainId', label: 'Department / Domain', value: word('domain', m.domainId) },
    {
      field: 'experienceBandId',
      label: 'Experience band',
      value: word('experienceBand', m.experienceBandId),
    },
    {
      field: 'totalExperienceYears',
      label: 'Experience (years)',
      value: m.experienceYears === null ? null : String(m.experienceYears),
    },
    { field: 'currentCompany', label: 'Company', value: m.currentCompany },
    { field: 'currentDesignation', label: 'Designation', value: m.currentDesignation },
    { field: 'qualification', label: 'Qualification', value: m.qualification },
    {
      field: 'salary',
      label: 'Salary',
      value: m.salaryPeriod && salary ? `${salary} ${per(m)}` : null,
    },
    {
      field: 'noticePeriodDays',
      label: 'Notice period',
      value: m.noticePeriodDays === null ? null : plural(m.noticePeriodDays, 'day'),
    },
    { field: 'reasonForJobChange', label: 'Reason for job change', value: m.reasonForJobChange },
    { field: 'linkedinUrl', label: 'Resume / LinkedIn', value: m.linkedinUrl },
  ];
  return all.filter((c): c is { field: CopyableField; label: string; value: string } =>
    Boolean(c.value),
  );
}
