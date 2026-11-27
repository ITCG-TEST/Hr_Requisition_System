/**
 * Turns one row of the file into the system's terms and lists what is wrong with it
 * (Module 2, D2). Nothing is guessed: what cannot be understood is an error, and the
 * original row is kept as it was.
 */
import { z } from 'zod';
import {
  FINAL_DECISIONS,
  INTERVIEW_RESULTS,
  normalizePhone,
  normalizeWord,
  SCREENING_STATUSES,
  type ImportCell,
  type ImportField,
  type ImportIssue,
  type ImportMapping,
  type MappedRow,
  type WordField,
  type WordOption,
} from '@hr/shared';
import { cellText, isBlank } from './read-file';

export interface Lists {
  options: Record<WordField, WordOption[]>;
  /** Experience bands by their limits: "2-5 years" → "2–5 years". */
  bands: { id: string; min: number; max: number | null }[];
}

/** Common ways to write the fixed words. Anything else is HR's choice. */
const SAME: Record<string, string> = {
  select: 'SELECTED',
  selected: 'SELECTED',
  shortlisted: 'SELECTED',
  pass: 'SELECTED',
  passed: 'SELECTED',
  reject: 'REJECTED',
  rejected: 'REJECTED',
  'not selected': 'REJECTED',
  fail: 'REJECTED',
  failed: 'REJECTED',
  hold: 'ON_HOLD',
  'on hold': 'ON_HOLD',
  'on-hold': 'ON_HOLD',
  pending: 'PENDING',
  'pending feedback': 'PENDING_FEEDBACK',
  'in progress': 'IN_PROGRESS',
  'in-progress': 'IN_PROGRESS',
  joined: 'JOINED',
  'not joined': 'NOT_JOINED',
  'offer released': 'OFFER_RELEASED',
  'offer accepted': 'OFFER_ACCEPTED',
  'offer declined': 'OFFER_DECLINED',
  'offer rejected': 'OFFER_DECLINED',
  withdrawn: 'WITHDRAWN',
};
const FIXED: Partial<Record<WordField, readonly string[]>> = {
  screening: SCREENING_STATUSES,
  interviewResult: INTERVIEW_RESULTS,
  finalDecision: FINAL_DECISIONS,
};

/** undefined = unknown word; null = HR said: leave it empty. */
export function resolveWord(
  field: WordField,
  text: string,
  lists: Lists,
  chosen: ImportMapping['words'],
): string | null | undefined {
  const word = normalizeWord(text);
  const picked = Object.entries(chosen[field] ?? {}).find(([w]) => normalizeWord(w) === word);
  if (picked) {
    const value = picked[1];
    if (value === null) return null;
    return lists.options[field].some((o) => o.value === value) ? value : undefined;
  }
  const option = lists.options[field].find(
    (o) => normalizeWord(o.label) === word || (FIXED[field] && normalizeWord(o.value) === word),
  );
  if (option) return option.value;
  if (FIXED[field]) {
    const same = SAME[word];
    return same && FIXED[field].includes(same) ? same : undefined;
  }
  if (field === 'experienceBand') {
    const range = /^(\d+)\s*(?:-|to)\s*(\d+)\s*(?:years?|yrs?)?$/.exec(word);
    const open = /^(\d+)\s*\+\s*(?:years?|yrs?)?$/.exec(word);
    const band = lists.bands.find((b) =>
      range
        ? b.min === Number(range[1]) && b.max === Number(range[2])
        : open
          ? b.min === Number(open[1]) && b.max === null
          : false,
    );
    return band?.id;
  }
  return undefined;
}

/** Day first. undefined = not a date. */
export function readDate(value: ImportCell): string | undefined {
  if (value !== null && typeof value === 'object') return checkDate(value.date.slice(0, 10));
  const text = cellText(value).trim();
  const dayFirst = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/.exec(text);
  if (dayFirst) {
    const [, d, m, y] = dayFirst;
    return checkDate(`${y}-${m!.padStart(2, '0')}-${d!.padStart(2, '0')}`);
  }
  return /^\d{4}-\d{2}-\d{2}$/.test(text) ? checkDate(text) : undefined;
}
function checkDate(iso: string): string | undefined {
  const date = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== iso) return undefined; // 31-02
  const year = date.getUTCFullYear();
  return year >= 1970 && year <= 2100 ? iso : undefined;
}

/** "25,000", "₹ 25000", "Rs. 25,000/-" → 25000. undefined = not a plain amount. */
export function readAmount(value: ImportCell): number | undefined {
  if (typeof value === 'number') return value >= 0 && value < 1e12 ? round2(value) : undefined;
  const text = cellText(value)
    .trim()
    .replace(/^(₹|rs\.?|inr)\s*/i, '')
    .replace(/\s*\/-$/, '');
  // 25000 · 25,000 · 1,25,000 · 25000.50
  if (!/^(\d+|\d{1,3}(,\d{2,3})*,\d{3})(\.\d{1,2})?$/.test(text)) return undefined;
  const amount = Number(text.replaceAll(',', ''));
  return amount < 1e12 ? amount : undefined;
}
const round2 = (n: number) => Math.round(n * 100) / 100;

/** "30 days", "2 months", "Immediate", 30 → days. */
export function readNotice(value: ImportCell): number | undefined {
  const text = normalizeWord(cellText(value));
  if (/^immediate(ly)?( joiner| joining)?$/.test(text)) return 0;
  const match = /^(\d{1,3})\s*(days?|weeks?|months?)?$/.exec(text);
  if (!match?.[1]) return undefined;
  const unit = match[2] ?? 'day';
  const days = Number(match[1]) * (unit.startsWith('month') ? 30 : unit.startsWith('week') ? 7 : 1);
  return days <= 365 ? days : undefined;
}

/** "2.5 years", 3 → years. */
export function readYears(value: ImportCell): number | undefined {
  const match = /^(\d{1,2}(?:\.\d)?)\s*(?:years?|yrs?)?$/.exec(normalizeWord(cellText(value)));
  const years = match ? Number(match[1]) : NaN;
  return years >= 0 && years <= 50 ? years : undefined;
}

export function readLinkedIn(value: ImportCell): string | null {
  const text = cellText(value).trim();
  const match = /^(?:https?:\/\/)?((?:[a-z]{2,3}\.)?linkedin\.com\/[^\s]+)$/i.exec(text);
  const url = match ? `https://${match[1]}` : null;
  return url && url.length <= 300 ? url : null;
}

/** Amounts outside this are probably typing mistakes, or per year instead of per month. */
const USUAL = { MONTH: [1_000, 500_000], YEAR: [12_000, 6_000_000] } as const;
const TEXT_LIMIT: Partial<Record<ImportField, number>> = {
  reasonForJobChange: 2000,
  screeningRemarks: 2000,
  interview1Remarks: 2000,
  interview2Remarks: 2000,
  interview3Remarks: 2000,
  requestId: 50,
};
const email = z.email();

export interface CheckedRow {
  mapped: MappedRow;
  issues: ImportIssue[];
  emailNormalized: string | null;
  phoneNormalized: string | null;
  /** Words that are in no list. */
  unknown: { field: WordField; word: string }[];
}

export interface CheckOptions {
  columns: ImportMapping['columns'];
  words: ImportMapping['words'];
  salaryPeriod: ImportMapping['salaryPeriod'];
  lists: Lists;
  /** Company date, for dates in the future. */
  today: string;
  /** Request numbers that exist here and HR approved. */
  knownRequests: Set<string>;
}

export function checkRow(cells: ImportCell[], options: CheckOptions): CheckedRow {
  const issues: ImportIssue[] = [];
  const unknown: CheckedRow['unknown'] = [];
  const value = new Map<ImportField, ImportCell>();
  for (const [index, field] of Object.entries(options.columns)) {
    const c = cells[Number(index)] ?? null;
    if (!isBlank(c)) value.set(field, c);
  }
  const issue = (field: ImportField, severity: ImportIssue['severity'], message: string) =>
    issues.push({ field, severity, message });

  function text(field: ImportField): string | null {
    const c = value.get(field);
    if (c === undefined) return null;
    const clean = cellText(c)
      // Keep line breaks in remarks; other control characters have no meaning.
      // eslint-disable-next-line no-control-regex -- removing control characters is the point
      .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
      .trim();
    const limit = TEXT_LIMIT[field] ?? 150;
    if (clean.length > limit) {
      issue(field, 'error', `At most ${limit} characters (now ${clean.length})`);
      return null;
    }
    return clean || null;
  }
  function read<T>(
    field: ImportField,
    reader: (c: ImportCell) => T | undefined,
    message: string,
  ): T | null {
    const c = value.get(field);
    if (c === undefined) return null;
    const result = reader(c);
    if (result === undefined) {
      issue(field, 'error', `${message} (“${cellText(c).slice(0, 60)}”)`);
      return null;
    }
    return result;
  }
  const date = (field: ImportField) => {
    const result = read(field, readDate, 'Not a date like 25-11-2024');
    if (result && result > options.today) issue(field, 'review', 'This date is in the future');
    return result;
  };
  function word(field: ImportField, list: WordField): string | null {
    const raw = text(field);
    if (!raw) return null;
    const result = resolveWord(list, raw, options.lists, options.words);
    if (result === undefined) {
      unknown.push({ field: list, word: raw });
      issue(field, 'error', `“${raw.slice(0, 60)}” is not in the list. Choose what it means`);
      return null;
    }
    return result;
  }

  const fullName = text('fullName')?.replace(/\s+/g, ' ') ?? null;
  if (!fullName && !issues.some((i) => i.field === 'fullName')) {
    issue('fullName', 'error', 'The name is missing');
  }

  const phone = text('phone');
  const phoneNormalized = phone ? normalizePhone(phone) : null;
  if (phone && (!phoneNormalized || phone.length > 30)) {
    issue('phone', 'error', `Not one phone number (“${phone.slice(0, 60)}”)`);
  }
  const mail = text('email');
  const validMail = mail !== null && email.safeParse(mail).success;
  if (mail && !validMail) issue('email', 'error', `Not an email address (“${mail.slice(0, 60)}”)`);
  if (!value.has('phone') && !value.has('email')) {
    issue('phone', 'review', 'No phone number and no email');
  }

  const amount = (field: 'currentSalary' | 'expectedSalary') => {
    const result = read(field, readAmount, 'Not a plain amount like 20000');
    const [low, high] = USUAL[options.salaryPeriod];
    if (result && (result < low || result > high)) {
      issue(
        field,
        'review',
        `Unusual for one ${options.salaryPeriod === 'MONTH' ? 'month' : 'year'}: ${result}`,
      );
    }
    return result;
  };
  const currentSalary = amount('currentSalary');
  const expectedSalary = amount('expectedSalary');

  const interviews = ([1, 2, 3] as const).flatMap((round) => {
    const field = (part: 'Date' | 'Interviewer' | 'Result' | 'Remarks'): ImportField =>
      `interview${round}${part}`;
    const parts = (['Date', 'Interviewer', 'Result', 'Remarks'] as const).map(field);
    if (!parts.some((f) => value.has(f))) return [];
    return [
      {
        round,
        date: date(field('Date')),
        interviewer: text(field('Interviewer')),
        result: word(field('Result'), 'interviewResult') as MappedRow['interviews'][0]['result'],
        remarks: text(field('Remarks')),
      },
    ];
  });

  const lastContacted = date('lastContacted');
  const contactedBy = text('contactedBy');
  if (contactedBy && !value.has('lastContacted')) {
    issue('contactedBy', 'review', 'No date: stays in the original row only');
  }

  const finalDecision = (word('finalDecision', 'finalDecision') ??
    'NOT_RECORDED') as MappedRow['finalDecision'];
  const joiningDate = date('joiningDate');
  if (joiningDate && finalDecision !== 'JOINED') {
    issue('joiningDate', 'review', 'Has a joining date, but the final decision is not Joined');
  }
  const requestId = text('requestId');
  if (requestId && !options.knownRequests.has(requestId.toUpperCase())) {
    issue('requestId', 'review', 'No approved requisition with this number: kept as text');
  }

  return {
    mapped: {
      receivedDate: date('receivedDate'),
      fullName,
      sourceId: word('source', 'source'),
      recruiterName: text('recruiterName'),
      phone: phoneNormalized ? phone : null,
      email: validMail ? mail : null,
      currentLocation: text('currentLocation'),
      jobRole: text('jobRole'),
      domainId: word('domain', 'domain'),
      experienceBandId: word('experienceBand', 'experienceBand'),
      experienceYears: read('experienceYears', readYears, 'Not a number of years'),
      currentCompany: text('currentCompany'),
      currentDesignation: text('currentDesignation'),
      qualification: text('qualification'),
      currentSalary,
      expectedSalary,
      salaryPeriod: currentSalary !== null || expectedSalary !== null ? options.salaryPeriod : null,
      noticePeriodDays: read('noticePeriod', readNotice, 'Not a notice period like 30 days'),
      reasonForJobChange: text('reasonForJobChange'),
      screeningStatus: word('screening', 'screening') as MappedRow['screeningStatus'],
      screeningRemarks: text('screeningRemarks'),
      interviews,
      lastContacted,
      contactedBy,
      finalDecision,
      joiningDate,
      linkedinUrl: value.has('linkedinUrl') ? readLinkedIn(value.get('linkedinUrl')!) : null,
      requestId,
    },
    issues,
    emailNormalized: validMail ? mail.toLowerCase() : null,
    phoneNormalized,
    unknown,
  };
}
