/** Words for the import screens (Module 2, D5). */
import {
  IMPORT_FIELD_LABELS,
  type ImportBatch,
  type ImportCell,
  type ImportField,
  type ImportRow,
  type WordField,
} from '@hr/shared';
import type { Tone } from './format';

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
