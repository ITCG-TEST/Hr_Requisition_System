/**
 * Suggests which column is what, from the headings. Only a suggestion: HR decides.
 *
 * Headings repeat in the company's file ("Interviewer", "Interview Result" and
 * "Remarks" three times), so a repeated one belongs to the interview before it.
 */
import type { ImportField } from '@hr/shared';

const clean = (header: string) =>
  header
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

/** First match wins. */
const RULES: [RegExp, ImportField][] = [
  [/^(candidate|applicant|full)? ?name( of candidate)?$/, 'fullName'],
  [/^(candidate )?(phone|mobile|contact|contact phone)( (number|no))?$/, 'phone'],
  [/^(candidate )?e ?mail( id| address)?$/, 'email'],
  [/^(source|source of (candidate|hire))$/, 'source'],
  [/^recruiter( name)?$/, 'recruiterName'],
  [/^(current |candidate )?location$|^city$/, 'currentLocation'],
  [/^job (role|title|profile)$|^position$/, 'jobRole'],
  [/^(department|domain|department domain)$/, 'domain'],
  [/^experience band$/, 'experienceBand'],
  [/^(total )?experience( in)?( years| yrs)?$/, 'experienceYears'],
  [/^(last |current |last current )?(company|employer)$/, 'currentCompany'],
  [/^(last |current |last current )?designation$/, 'currentDesignation'],
  [/^(highest )?(qualification|education)$/, 'qualification'],
  [/^current (salary|ctc)$/, 'currentSalary'],
  [/^expected (salary|ctc)$/, 'expectedSalary'],
  [/^notice( period)?$/, 'noticePeriod'],
  [/^reason for (job )?change$/, 'reasonForJobChange'],
  [/^(hr )?screening( status| result)?$/, 'screening'],
  [/^(hr )?screening remarks?$/, 'screeningRemarks'],
  [/^last contacted( on| date)?$/, 'lastContacted'],
  [/^contacted by$/, 'contactedBy'],
  [/^final (decision|status|result)$/, 'finalDecision'],
  [/^(date of joining|joining date|doj)$/, 'joiningDate'],
  [/^(resume )?linked ?in( profile| url)?$|^resume( link)?$/, 'linkedinUrl'],
  [/^(request|requisition) (id|no|number)$/, 'requestId'],
  [/^(date|received (date|on)|date received)$/, 'receivedDate'],
];

export function suggestColumns(headers: string[]): (ImportField | null)[] {
  const used = new Set<ImportField>();
  let round: string | null = null;
  const take = (field: ImportField) => {
    if (used.has(field)) return null;
    used.add(field);
    return field;
  };

  return headers.map((header) => {
    const text = clean(header);
    // "Intervuew 1 Date", "Interview 2 - Date": small spelling mistakes are fine.
    const interview = /^int\w* (?:round )?([123]) date$/.exec(text);
    if (interview?.[1]) {
      round = interview[1];
      return take(`interview${round}Date` as ImportField);
    }
    if (round) {
      if (text === 'interviewer' || text === 'interviewer name') {
        return take(`interview${round}Interviewer` as ImportField);
      }
      if (text === 'interview result' || text === 'result') {
        return take(`interview${round}Result` as ImportField);
      }
      if (text === 'remarks' || text === 'remark') {
        return take(`interview${round}Remarks` as ImportField);
      }
      round = null; // another kind of column: the interview is over
    }
    const rule = RULES.find(([pattern]) => pattern.test(text));
    return rule ? take(rule[1]) : null;
  });
}

/** The row that looks most like headings, among the first 20. */
export function suggestHeaderRow(rows: string[][]): number {
  let best = { row: 1, score: 0 };
  rows.slice(0, 20).forEach((cells, i) => {
    const score = suggestColumns(cells).filter(Boolean).length;
    if (score > best.score) best = { row: i + 1, score };
  });
  return best.row;
}
