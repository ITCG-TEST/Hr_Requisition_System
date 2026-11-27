/** Builds small .xlsx files for tests (all people in them are made up). */
import { strToU8, zipSync, type Zippable } from 'fflate';

export type TestCell =
  | string
  | number
  | boolean
  | null
  | { date: string; time?: number }
  | { formula: string; saved?: number }
  | { error: string }
  /** Text kept in the shared list, as Excel writes text. Some programs leave out "keep spaces". */
  | { shared: string; keepSpaces?: boolean };

const xml = (s: string) =>
  s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;');
const letter = (i: number): string =>
  (i >= 26 ? letter(Math.floor(i / 26) - 1) : '') + String.fromCharCode(65 + (i % 26));
/** Excel's day number. */
const serial = (iso: string) => Date.parse(`${iso}T00:00:00Z`) / 86_400_000 + 25_569;

function cellXml(value: TestCell, ref: string, shared: string[]): string {
  if (value !== null && typeof value === 'object' && 'shared' in value) {
    const space = value.keepSpaces === false ? '' : ' xml:space="preserve"';
    shared.push(`<si><t${space}>${xml(value.shared)}</t></si>`);
    return `<c r="${ref}" t="s"><v>${shared.length - 1}</v></c>`;
  }
  if (value === null) return '';
  if (typeof value === 'string') {
    return `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${xml(value)}</t></is></c>`;
  }
  if (typeof value === 'number') return `<c r="${ref}"><v>${value}</v></c>`;
  if (typeof value === 'boolean') return `<c r="${ref}" t="b"><v>${value ? 1 : 0}</v></c>`;
  if ('date' in value) {
    return `<c r="${ref}" s="1"><v>${serial(value.date) + (value.time ?? 0)}</v></c>`;
  }
  if ('error' in value) return `<c r="${ref}" t="e"><v>${value.error}</v></c>`;
  return `<c r="${ref}"><f>${xml(value.formula)}</f>${value.saved === undefined ? '' : `<v>${value.saved}</v>`}</c>`;
}

/** rows: null = the row is missing in the file, as Excel writes empty rows. */
export function makeXlsx(
  sheets: Record<string, (TestCell[] | null)[]>,
  extra: Zippable = {},
): Buffer {
  const names = Object.keys(sheets);
  const main = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const pack = 'http://schemas.openxmlformats.org/package/2006';
  const files: Zippable = {
    '[Content_Types].xml': strToU8(
      `<?xml version="1.0"?><Types xmlns="${pack}/content-types"><Default Extension="xml" ContentType="application/xml"/></Types>`,
    ),
    '_rels/.rels': strToU8(
      `<?xml version="1.0"?><Relationships xmlns="${pack}/relationships"><Relationship Id="r1" Type="${rel}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    ),
    'xl/workbook.xml': strToU8(
      `<?xml version="1.0"?><workbook xmlns="${main}" xmlns:r="${rel}"><workbookPr/><sheets>${names
        .map((n, i) => `<sheet name="${xml(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`)
        .join('')}</sheets></workbook>`,
    ),
    'xl/_rels/workbook.xml.rels': strToU8(
      `<?xml version="1.0"?><Relationships xmlns="${pack}/relationships">${names
        .map(
          (_, i) =>
            `<Relationship Id="rId${i + 1}" Type="${rel}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`,
        )
        .join(
          '',
        )}<Relationship Id="rIdS" Type="${rel}/styles" Target="styles.xml"/></Relationships>`,
    ),
    'xl/styles.xml': strToU8(
      `<?xml version="1.0"?><styleSheet xmlns="${main}"><cellXfs><xf numFmtId="0"/><xf numFmtId="14" applyNumberFormat="1"/></cellXfs></styleSheet>`,
    ),
  };
  const shared: string[] = [];
  names.forEach((name, i) => {
    const rows = sheets[name]!.map((cells, r) =>
      cells === null
        ? ''
        : `<row r="${r + 1}">${cells.map((c, col) => cellXml(c, `${letter(col)}${r + 1}`, shared)).join('')}</row>`,
    ).join('');
    files[`xl/worksheets/sheet${i + 1}.xml`] = strToU8(
      `<?xml version="1.0"?><worksheet xmlns="${main}"><sheetData>${rows}</sheetData></worksheet>`,
    );
  });
  if (shared.length > 0) {
    files['xl/sharedStrings.xml'] = strToU8(
      `<?xml version="1.0"?><sst xmlns="${main}">${shared.join('')}</sst>`,
    );
    const rels = new TextDecoder().decode(files['xl/_rels/workbook.xml.rels'] as Uint8Array);
    files['xl/_rels/workbook.xml.rels'] = strToU8(
      rels.replace(
        '</Relationships>',
        `<Relationship Id="rIdT" Type="${rel}/sharedStrings" Target="sharedStrings.xml"/></Relationships>`,
      ),
    );
  }
  return Buffer.from(zipSync({ ...files, ...extra }));
}

/** The headings of the company's old file, exactly as received. */
export const COMPANY_HEADERS = [
  'Date',
  'Candidate Name',
  'Source',
  'Recruiter Name',
  'Phone',
  'Email',
  'Location',
  'Job Role',
  'Department / Domain',
  'Experience Band',
  'Last/ Current Company',
  'Last/Current Designation',
  'Qualification',
  'Current Salary',
  'Expected Salary',
  'Notice Period',
  'Reason for job change',
  'HR Screening',
  'Screening Remarks',
  'Intervuew 1 Date',
  'Interviewer',
  'Interview Result',
  'Remarks',
  'Interview 2 - Date',
  'Interviewer',
  'Interview Result',
  'Remarks',
  'Interview 3 Date',
  'Interviewer',
  'Interview Result',
  'Remarks',
  'Last Contacted',
  'Contacted by',
  'Final Decision',
  'Resume/Linkedin',
];
