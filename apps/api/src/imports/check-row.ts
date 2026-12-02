/**
 * Turns one row of the file into the system's terms and lists what is wrong with it
 * (Module 2, D2). Nothing is guessed: what cannot be understood is an error, and the
 * original row is kept as it was.
 *
 * D5A (the company's real file): common ways of writing are understood, always with a
 * "Please look" note when the value had to be read: "20k", "5 lpa" (per year),
 * "Fresher" / "NA" (empty), "3 years" (experience band), "12th March" (year from Date
 * received), "60 days negotiable", two phone numbers (the first is used).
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

/** Letters and digits only: spaces, dots and dashes do not make another word. */
const compact = (text: string) => normalizeWord(text).replace(/[^\p{L}\p{N}]/gu, '');

/** undefined = unknown word; null = HR said: leave it empty. */
export function resolveWord(
  field: WordField,
  text: string,
  lists: Lists,
  chosen: ImportMapping['words'],
): string | null | undefined {
  const word = normalizeWord(text);
  // "V2 Recruit", "v2recruit" and "V2-Recruit" are one word (D5A).
  const key = compact(text);
  const same = (other: string) =>
    normalizeWord(other) === word || (key !== '' && compact(other) === key);
  const picked = Object.entries(chosen[field] ?? {}).find(([w]) => same(w));
  if (picked) {
    const value = picked[1];
    if (value === null) return null;
    return lists.options[field].some((o) => o.value === value) ? value : undefined;
  }
  const option = lists.options[field].find(
    (o) => same(o.label) || (FIXED[field] && normalizeWord(o.value) === word),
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
    if (band) return band.id;
    const years = yearsFromText(word);
    return years === undefined ? undefined : bandFor(years, lists)?.id;
  }
  return undefined;
}

/** "3 years", "1 yr", "2.5", "6 months", "Fresher" (0) → years. */
export function yearsFromText(text: string): number | undefined {
  const word = normalizeWord(text);
  if (/^fresher|^freshers$/.test(word)) return 0;
  const months = /^(\d{1,3})\s*(?:months?|mos?)$/.exec(word);
  if (months) return Math.round((Number(months[1]) / 12) * 10) / 10;
  const years = /^(\d{1,2}(?:\.\d{1,2})?)\s*\+?\s*(?:years?|yrs?|y)?$/.exec(word);
  const n = years ? Number(years[1]) : NaN;
  return n >= 0 && n <= 50 ? n : undefined;
}
/** The band a number of years falls in; on a boundary, the higher band (2 → 2–5). */
export function bandFor(years: number, lists: Lists) {
  return lists.bands.find((b) => years >= b.min && (b.max === null || years < b.max));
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
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return checkDate(text);
  const named = dayAndMonth(text);
  return named?.year ? checkDate(isoOf(named.year, named.month, named.day)) : undefined;
}

const MONTHS =
  'january february march april may june july august september october november december'.split(
    ' ',
  );
/** "Mar", "march", "Sept." → 3, 3, 9; 0 if not a month. */
const monthOf = (name: string) => {
  const n = name.replace(/\.$/, '');
  if (n === 'sept') return 9;
  return n.length >= 3 ? MONTHS.findIndex((full) => full.startsWith(n)) + 1 : 0;
};
const isoOf = (y: number, m: number, d: number) =>
  `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
/** "12th March", "1st Jan 2025", "12-Mar-24", "March 12" → day, month and the year if given. */
export function dayAndMonth(
  text: string,
): { day: number; month: number; year: number | null } | undefined {
  const t = text.trim().toLowerCase().replace(/,/g, ' ').replace(/\s+/g, ' ');
  const year = (y: string | undefined) =>
    y === undefined ? null : y.length === 2 ? 2000 + Number(y) : Number(y);
  const dayFirst = /^(\d{1,2})(?:st|nd|rd|th)?[\s-]*([a-z]{3,9}\.?)(?:[\s-]+(\d{4}|\d{2}))?$/.exec(
    t,
  );
  const monthFirst = /^([a-z]{3,9}\.?)[\s-]*(\d{1,2})(?:st|nd|rd|th)?(?:[\s-]+(\d{4}))?$/.exec(t);
  const [d, m, y] = dayFirst
    ? [dayFirst[1], dayFirst[2], dayFirst[3]]
    : monthFirst
      ? [monthFirst[2], monthFirst[1], monthFirst[3]]
      : [];
  if (!d || !m) return undefined;
  const mm = monthOf(m);
  if (!mm) return undefined;
  return { day: Number(d), month: mm, year: year(y) };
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

/** Words in a salary or notice period that mean "nothing to record". */
const NOTHING =
  /^(fresher|freshers|na|n\/a|n\.a\.?|nil|nill|none|-|internship|intern|fresher\s*-?\s*internship|not applicable|not disclosed)$/;

/**
 * A salary as people write it. period YEAR only for lakhs; otherwise the file's period.
 * empty: a word that means nothing to record, a range or a raise (kept in the original row).
 */
export function readSalary(
  value: ImportCell,
): { amount: number; perYear: boolean; note?: string } | { empty: string } | undefined {
  const plain = readAmount(value);
  if (plain !== undefined) return { amount: plain, perYear: false };
  const text = normalizeWord(cellText(value)).replace(/^(₹|rs\.?|inr)\s*/, '');
  const thousands = /^(\d{1,4}(?:\.\d{1,2})?)\s*k$/.exec(text);
  if (thousands) {
    return {
      amount: round2(Number(thousands[1]) * 1000),
      perYear: false,
      note: `Read “${cellText(value).trim()}” as ${round2(Number(thousands[1]) * 1000)}`,
    };
  }
  const lakhs =
    /^(\d{1,3}(?:\.\d{1,2})?)\s*(?:lpa|l\.p\.a\.?|lakhs?|lacs?|lac|l)(?:\s*(?:per annum|p\.a\.?|pa|ctc))?$/.exec(
      text,
    );
  if (lakhs) {
    const amount = round2(Number(lakhs[1]) * 100_000);
    return {
      amount,
      perYear: true,
      note: `Read “${cellText(value).trim()}” as ${amount} per year`,
    };
  }
  if (NOTHING.test(text))
    return { empty: `“${cellText(value).trim()}” means no salary: left empty` };
  if (/\d\s*k?\s*(?:-|to)\s*\d/.test(text) || /%|hike/.test(text)) {
    return {
      empty: `“${cellText(value).trim().slice(0, 40)}” is a range or a raise, not one amount: left empty (kept in the original row)`,
    };
  }
  return undefined;
}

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

/** Also "60 days negotiable", "30-60 days" (the first), "Fresher" / "NA" / "None" (0), with a note. */
export function readNoticeLoose(value: ImportCell): { days: number; note?: string } | undefined {
  const exact = readNotice(value);
  if (exact !== undefined) return { days: exact };
  const raw = cellText(value).trim();
  const text = normalizeWord(raw);
  if (NOTHING.test(text)) return { days: 0, note: `Read “${raw}” as 0 days` };
  const negotiable = text.replace(/\(?\s*(?:negotiable|nego|neg)\.?\s*\)?$/, '').trim();
  if (negotiable !== text) {
    const days = readNotice(negotiable);
    if (days !== undefined) return { days, note: `Read “${raw}” as ${days} days` };
  }
  const range = /^(\d{1,3})\s*(?:-|to)\s*\d{1,3}\s*(days?|weeks?|months?)?$/.exec(text);
  if (range) {
    const days = readNotice(`${range[1]} ${range[2] ?? 'days'}`);
    if (days !== undefined) return { days, note: `A range: took the first, ${days} days` };
  }
  return undefined;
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
  let received: string | null = null;
  const date = (field: ImportField) => {
    const c = value.get(field);
    let result: string | null = null;
    if (c !== undefined) {
      result = readDate(c) ?? null;
      // "12th March": the year of Date received, or the next one if the day came before it.
      const named = result ? undefined : dayAndMonth(cellText(c));
      if (named && named.year === null && field !== 'receivedDate') {
        if (received) {
          let year = Number(received.slice(0, 4));
          if (isoOf(year, named.month, named.day) < received) year += 1;
          result = checkDate(isoOf(year, named.month, named.day)) ?? null;
          if (result) {
            issue(
              field,
              'review',
              `No year in the file: took ${year} from Date received (“${cellText(c).trim()}”)`,
            );
          }
        } else {
          issue(
            field,
            'error',
            `No year, and no Date received to take it from (“${cellText(c).slice(0, 60)}”)`,
          );
          return null;
        }
      }
      if (!result) {
        issue(field, 'error', `Not a date like 25-11-2024 (“${cellText(c).slice(0, 60)}”)`);
        return null;
      }
    }
    if (result && result > options.today) issue(field, 'review', 'This date is in the future');
    return result;
  };
  received = date('receivedDate');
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

  let phone = text('phone');
  let phoneNormalized = phone ? normalizePhone(phone) : null;
  if (phone && !phoneNormalized) {
    // "98242 67258 / 99252 36980": the first number; the others stay in the original row.
    const parts = phone.split(/\s*(?:\/|,|;|\||\bor\b|\band\b|&)\s*/i).filter(Boolean);
    if (parts.length > 1 && parts.every((part) => normalizePhone(part))) {
      phone = parts[0]!;
      phoneNormalized = normalizePhone(phone);
      issue(
        'phone',
        'review',
        `${parts.length} numbers: the first is used, the others stay in the original row`,
      );
    }
  }
  if (phone && (!phoneNormalized || phone.length > 30)) {
    issue('phone', 'error', `Not one phone number (“${phone.slice(0, 60)}”)`);
    phoneNormalized = null;
  }
  const mail = text('email');
  const validMail = mail !== null && email.safeParse(mail).success;
  if (mail && !validMail) issue('email', 'error', `Not an email address (“${mail.slice(0, 60)}”)`);
  if (!value.has('phone') && !value.has('email')) {
    issue('phone', 'review', 'No phone number and no email');
  }

  const salary = (field: 'currentSalary' | 'expectedSalary') => {
    const c = value.get(field);
    if (c === undefined) return null;
    const result = readSalary(c);
    if (result === undefined) {
      issue(field, 'error', `Not a plain amount like 20000 (“${cellText(c).slice(0, 60)}”)`);
      return null;
    }
    if ('empty' in result) {
      issue(field, 'review', result.empty);
      return null;
    }
    if (result.note) issue(field, 'review', result.note);
    return {
      amount: result.amount,
      period: result.perYear ? ('YEAR' as const) : options.salaryPeriod,
    };
  };
  let current = salary('currentSalary');
  let expected = salary('expectedSalary');
  // One period per row: an amount of the other period is left empty, never converted.
  if (current && expected && current.period !== expected.period) {
    const keepCurrent = current.period === options.salaryPeriod;
    const dropped: 'currentSalary' | 'expectedSalary' = keepCurrent
      ? 'expectedSalary'
      : 'currentSalary';
    // Only the reason it is empty: the "read as …" note no longer applies.
    issues.splice(0, issues.length, ...issues.filter((i) => i.field !== dropped));
    issue(
      dropped,
      'review',
      'Per year, while the other salary is per month: left empty (kept in the original row)',
    );
    if (keepCurrent) expected = null;
    else current = null;
  }
  const salaryPeriod = current?.period ?? expected?.period ?? null;
  for (const [field, s] of [
    ['currentSalary', current],
    ['expectedSalary', expected],
  ] as const) {
    if (!s) continue;
    const [low, high] = USUAL[s.period];
    if (s.amount < low || s.amount > high) {
      issue(
        field,
        'review',
        `Unusual for one ${s.period === 'MONTH' ? 'month' : 'year'}: ${s.amount}`,
      );
    }
  }
  const currentSalary = current?.amount ?? null;
  const expectedSalary = expected?.amount ?? null;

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

  const notice = (() => {
    const c = value.get('noticePeriod');
    if (c === undefined) return null;
    const result = readNoticeLoose(c);
    if (!result) {
      issue(
        'noticePeriod',
        'error',
        `Not a notice period like 30 days (“${cellText(c).slice(0, 60)}”)`,
      );
      return null;
    }
    if (result.note) issue('noticePeriod', 'review', result.note);
    return result.days;
  })();

  const experienceBandId = word('experienceBand', 'experienceBand');
  let experienceYears = read('experienceYears', readYears, 'Not a number of years');
  // "3 years" in the band column is the exact number of years too.
  if (experienceYears === null && experienceBandId && value.has('experienceBand')) {
    experienceYears = yearsFromText(cellText(value.get('experienceBand')!)) ?? null;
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
      receivedDate: received,
      fullName,
      sourceId: word('source', 'source'),
      recruiterName: text('recruiterName'),
      phone: phoneNormalized ? phone : null,
      email: validMail ? mail : null,
      currentLocation: text('currentLocation'),
      jobRole: text('jobRole'),
      domainId: word('domain', 'domain'),
      experienceBandId,
      experienceYears,
      currentCompany: text('currentCompany'),
      currentDesignation: text('currentDesignation'),
      qualification: text('qualification'),
      currentSalary,
      expectedSalary,
      salaryPeriod,
      noticePeriodDays: notice,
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
