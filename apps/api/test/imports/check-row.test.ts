/** D2 — checking one row. No database. */
import { describe, expect, it } from 'vitest';
import { IMPORT_FIELDS, type ImportCell, type ImportField, type ImportMapping } from '@hr/shared';
import {
  checkRow,
  readAmount,
  readDate,
  readLinkedIn,
  readNotice,
  readYears,
  type Lists,
} from '../../src/imports/check-row';

const fixed = (...values: string[]) => values.map((value) => ({ value, label: value }));
const lists: Lists = {
  options: {
    source: [
      { value: 's1', label: 'LinkedIn' },
      { value: 's2', label: 'Employee Referral' },
    ],
    domain: [{ value: 'd1', label: 'Human Resources' }],
    experienceBand: [
      { value: 'b1', label: '2–5 years' },
      { value: 'b2', label: '12+ years' },
    ],
    screening: fixed('PENDING', 'SELECTED', 'REJECTED', 'ON_HOLD'),
    interviewResult: fixed('SELECTED', 'REJECTED', 'ON_HOLD', 'PENDING_FEEDBACK'),
    finalDecision: fixed('JOINED', 'NOT_JOINED', 'REJECTED', 'SELECTED', 'NOT_RECORDED'),
  },
  bands: [
    { id: 'b1', min: 2, max: 5 },
    { id: 'b2', min: 12, max: null },
  ],
};
function check(
  values: Partial<Record<ImportField, ImportCell>>,
  extra: { words?: ImportMapping['words']; salaryPeriod?: 'MONTH' | 'YEAR' } = {},
) {
  const all: Partial<Record<ImportField, ImportCell>> = {
    fullName: 'Made Up',
    phone: '9876500001',
    ...values,
  };
  return checkRow(
    IMPORT_FIELDS.map((f) => all[f] ?? null),
    {
      columns: Object.fromEntries(IMPORT_FIELDS.map((f, i) => [i, f])),
      words: extra.words ?? {},
      salaryPeriod: extra.salaryPeriod ?? 'MONTH',
      lists,
      today: '2026-11-25',
      knownRequests: new Set(['HR-2026-0001']),
    },
  );
}
const issues = (values: Parameters<typeof check>[0], extra?: Parameters<typeof check>[1]) =>
  check(values, extra).issues.map((i) => `${i.severity} ${i.field}`);

describe('a full row', () => {
  it('becomes the system’s terms', () => {
    const r = check({
      receivedDate: { date: '2024-11-25' },
      fullName: '  Made   Up ',
      source: ' linkedin ',
      recruiterName: 'R One',
      email: 'Made.Up@Example.com',
      currentLocation: 'Ahmedabad',
      jobRole: 'Executive',
      domain: 'HUMAN  resources',
      experienceBand: '2-5 years',
      currentSalary: 20000,
      expectedSalary: '25,000',
      noticePeriod: '1 month',
      screening: 'Shortlisted',
      interview1Date: '28-11-2024',
      interview1Result: 'selected',
      interview3Remarks: 'called later',
      lastContacted: '02/12/2024',
      contactedBy: 'R One',
      finalDecision: 'Joined',
      joiningDate: '01.01.2025',
      linkedinUrl: 'linkedin.com/in/made-up',
    });
    expect(r.issues).toEqual([]);
    expect(r).toMatchObject({
      emailNormalized: 'made.up@example.com',
      phoneNormalized: '919876500001',
      unknown: [],
      mapped: {
        receivedDate: '2024-11-25',
        fullName: 'Made Up',
        sourceId: 's1',
        domainId: 'd1',
        experienceBandId: 'b1',
        email: 'Made.Up@Example.com',
        currentSalary: 20000,
        expectedSalary: 25000,
        salaryPeriod: 'MONTH',
        noticePeriodDays: 30,
        screeningStatus: 'SELECTED',
        lastContacted: '2024-12-02',
        finalDecision: 'JOINED',
        joiningDate: '2025-01-01',
        linkedinUrl: 'https://linkedin.com/in/made-up',
        requestId: null,
        interviews: [
          { round: 1, date: '2024-11-28', interviewer: null, result: 'SELECTED', remarks: null },
          { round: 3, date: null, interviewer: null, result: null, remarks: 'called later' },
        ],
      },
    });
  });

  it('an almost empty row: nothing is invented', () => {
    const { mapped, issues: found } = check({ phone: null });
    expect(found).toEqual([
      { field: 'phone', severity: 'review', message: 'No phone number and no email' },
    ]);
    expect(mapped).toMatchObject({
      receivedDate: null,
      sourceId: null,
      salaryPeriod: null,
      interviews: [],
      finalDecision: 'NOT_RECORDED',
      screeningStatus: null,
      joiningDate: null,
    });
  });
});

describe('problems', () => {
  it.each([
    [{ fullName: null }, 'error fullName'],
    [{ fullName: '   ' }, 'error fullName'],
    [{ fullName: 'x'.repeat(151) }, 'error fullName'],
    [{ phone: 'abc' }, 'error phone'],
    [{ phone: '9876500001 / 9876500002' }, 'error phone'],
    [{ phone: 12345 }, 'error phone'],
    [{ email: 'not-an-email' }, 'error email'],
    [{ email: 'a@b.co, c@d.co' }, 'error email'],
    [{ receivedDate: '31-02-2024' }, 'error receivedDate'],
    [{ receivedDate: '11/25/2024' }, 'error receivedDate'],
    [{ receivedDate: '25-11-24' }, 'error receivedDate'],
    [{ receivedDate: 45000 }, 'error receivedDate'],
    [{ receivedDate: 'last week' }, 'error receivedDate'],
    [{ receivedDate: '26-11-2026' }, 'review receivedDate'],
    [{ currentSalary: 'negotiable' }, 'error currentSalary'],
    [{ currentSalary: '6 LPA' }, 'error currentSalary'],
    [{ currentSalary: -1 }, 'error currentSalary'],
    [{ expectedSalary: 6 }, 'review expectedSalary'],
    [{ expectedSalary: 600000 }, 'review expectedSalary'],
    [{ noticePeriod: 'soon' }, 'error noticePeriod'],
    [{ noticePeriod: '400 days' }, 'error noticePeriod'],
    [{ experienceYears: 'many' }, 'error experienceYears'],
    [{ source: 'Job fair' }, 'error source'],
    [{ domain: 'Moon' }, 'error domain'],
    [{ experienceBand: '3-4' }, 'error experienceBand'],
    [{ screening: 'maybe' }, 'error screening'],
    [{ interview2Result: 'ok-ish' }, 'error interview2Result'],
    [{ interview2Date: 'tomorrow' }, 'error interview2Date'],
    [{ finalDecision: 'ghosted' }, 'error finalDecision'],
    [{ contactedBy: 'R One' }, 'review contactedBy'],
    [{ joiningDate: '01-01-2025' }, 'review joiningDate'],
    [{ requestId: 'HR-2020-9999' }, 'review requestId'],
    [{ requestId: 'x'.repeat(51) }, 'error requestId'],
  ] as [Parameters<typeof check>[0], string][])('%j → %s', (values, expected) => {
    expect(issues(values)).toEqual([expected]);
  });

  it('a value that is not understood is empty, never half used', () => {
    const { mapped, emailNormalized, phoneNormalized } = check({
      phone: 'abc',
      email: 'bad',
      currentSalary: '6 LPA',
      source: 'Job fair',
    });
    expect(mapped).toMatchObject({ phone: null, email: null, currentSalary: null, sourceId: null });
    expect([emailNormalized, phoneNormalized]).toEqual([null, null]);
  });

  it('an approved request number is accepted, in any capitals', () => {
    expect(issues({ requestId: 'hr-2026-0001' })).toEqual([]);
  });

  it('yearly files have other usual amounts', () => {
    expect(issues({ expectedSalary: 600000 }, { salaryPeriod: 'YEAR' })).toEqual([]);
    expect(issues({ expectedSalary: 6000 }, { salaryPeriod: 'YEAR' })).toEqual([
      'review expectedSalary',
    ]);
  });
});

describe('words', () => {
  it('HR’s choice is used, whatever the capitals and spaces; null leaves it empty', () => {
    const words = { source: { ' JOB   Fair': 's2' }, finalDecision: { ghosted: null } };
    const r = check({ source: 'job fair', finalDecision: 'Ghosted' }, { words });
    expect(r.issues).toEqual([]);
    expect(r.mapped).toMatchObject({ sourceId: 's2', finalDecision: 'NOT_RECORDED' });
  });

  it('a choice that is not in the list any more is not used', () => {
    const r = check({ source: 'Job fair' }, { words: { source: { 'job fair': 'gone' } } });
    expect(r.issues.map((i) => i.severity)).toEqual(['error']);
    expect(r.unknown).toEqual([{ field: 'source', word: 'Job fair' }]);
  });

  it('a choice for one list does not count for another', () => {
    const r = check({ domain: 'x' }, { words: { source: { x: 's1' } } });
    expect(r.unknown).toEqual([{ field: 'domain', word: 'x' }]);
  });

  it.each([
    ['2 - 5 yrs', 'b1'],
    ['2–5', 'b1'],
    ['2 to 5 years', 'b1'],
    ['12+', 'b2'],
    ['12 + years', 'b2'],
  ])('experience band %s', (text, id) => {
    expect(check({ experienceBand: text }).mapped.experienceBandId).toBe(id);
  });
});

describe('reading values', () => {
  it('dates: day first, never guessed', () => {
    const ok: [ImportCell, string][] = [
      ['25-11-2024', '2024-11-25'],
      [' 5/1/2024 ', '2024-01-05'],
      ['03/04/2021', '2021-04-03'],
      ['2024-02-29', '2024-02-29'],
      [{ date: '2024-11-28T10:30' }, '2024-11-28'],
    ];
    for (const [value, date] of ok) expect(readDate(value)).toBe(date);
    for (const value of [
      '29-02-2023',
      '2024/11/25',
      '25 Nov 2024',
      '00-01-2024',
      '25-11-1969',
      true,
    ]) {
      expect(readDate(value), String(value)).toBeUndefined();
    }
  });

  it('amounts', () => {
    for (const value of [20000, '20000', '20,000', '₹ 20,000', 'Rs. 20000/-', 'INR 20,000.00']) {
      expect(readAmount(value), String(value)).toBe(20000);
    }
    expect(readAmount('1,25,000')).toBe(125000);
    expect(readAmount(0)).toBe(0);
    for (const value of ['20k', '2,0000', '20000-25000', '20.000,00', '', 1e12, NaN]) {
      expect(readAmount(value), String(value)).toBeUndefined();
    }
  });

  it('notice periods, years, LinkedIn', () => {
    expect(
      ['Immediate', 'immediate joiner', 0, 15, '15 Days', '2 weeks', '3 months'].map(readNotice),
    ).toEqual([0, 0, 0, 15, 15, 14, 90]);
    expect(['3', 2.5, '2.5 Years', '0'].map(readYears)).toEqual([3, 2.5, 2.5, 0]);
    expect(readYears('51')).toBeUndefined();
    expect(readLinkedIn('https://in.linkedin.com/in/x')).toBe('https://in.linkedin.com/in/x');
    for (const value of [
      'https://evil.com/linkedin.com/in/x',
      'javascript:alert(1)',
      'resume.pdf',
      'https://linkedin.com.evil.io/x',
    ]) {
      expect(readLinkedIn(value), value).toBeNull();
    }
  });
});
