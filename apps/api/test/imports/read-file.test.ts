/** D2 — reading files safely, suggesting columns. No database. */
import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { columnLetter, filesBeingRead, readImportFile } from '../../src/imports/read-file';
import { suggestColumns, suggestHeaderRow } from '../../src/imports/suggest-columns';
import { COMPANY_HEADERS, makeXlsx } from './make-xlsx';

const xlsx = async (content: Buffer, name = 'a.xlsx') =>
  (await readImportFile(content, name)).sheets;
const csv = async (text: string | Buffer) =>
  (await readImportFile(Buffer.from(text as string), 'a.csv')).sheets[0]!.rows;
const refused = (content: Buffer, name: string, message: RegExp) =>
  expect(readImportFile(content, name)).rejects.toThrow(message);

describe('Excel', () => {
  it('keeps text exactly, numbers, true/false, and dates as dates', async () => {
    const [sheet] = await xlsx(
      makeXlsx({
        Data: [
          ['  two  spaces ', 9876500001, 0.5, true, null, '', 'ઉદાહરણ & <b>'],
          [{ date: '2024-11-25' }, { date: '2024-11-28', time: 0.4375 }, { date: '1999-12-31' }],
        ],
      }),
    );
    expect(sheet!.rows[0]!.slice(0, 4)).toEqual(['  two  spaces ', 9876500001, 0.5, true]);
    expect(sheet!.rows[0]![6]).toBe('ઉદાહરણ & <b>');
    expect(sheet!.rows[1]!.slice(0, 3)).toEqual([
      { date: '2024-11-25' },
      { date: '2024-11-28T10:30' },
      { date: '1999-12-31' },
    ]);
  });

  it('keeps spaces in text as Excel itself stores it', async () => {
    const [sheet] = await xlsx(
      makeXlsx({ Data: [[{ shared: '  two  spaces ' }, { shared: ' x ', keepSpaces: false }]] }),
    );
    expect(sheet!.rows[0]).toEqual(['  two  spaces ', ' x ']);
  });

  it('row numbers stay right when rows and columns at the start are missing', async () => {
    const [sheet] = await xlsx(makeXlsx({ Data: [null, null, [null, 'B3'], null, [null, 'B5']] }));
    expect(sheet!.rows[2]![1]).toBe('B3');
    expect(sheet!.rows[4]![1]).toBe('B5');
  });

  it('every sheet; a formula is its saved value and nothing is run', async () => {
    const sheets = await xlsx(
      makeXlsx({ One: [[{ formula: '10000+10000', saved: 20000 }]], 'Two & more': [['x']] }),
    );
    expect(sheets.map((s) => s.name)).toEqual(['One', 'Two & more']);
    expect(sheets[0]!.rows[0]![0]).toBe(20000);
  });

  it('refuses macros, old and protected files, other files and damaged ones', async () => {
    const good = { Data: [['x']] };
    await refused(makeXlsx(good, { 'xl/vbaProject.bin': strToU8('x') }), 'a.xlsx', /macros/);
    const types =
      '<?xml version="1.0"?><Types><Override ContentType="application/vnd.ms-excel.sheet.macroEnabled.main+xml"/></Types>';
    await refused(makeXlsx(good, { '[Content_Types].xml': strToU8(types) }), 'a.xlsx', /macros/);
    const ole = Buffer.concat([Buffer.from([0xd0, 0xcf, 0x11, 0xe0]), Buffer.alloc(600)]);
    await refused(ole, 'a.xls', /Old Excel/);
    await refused(ole, 'a.xlsx', /password/);
    await refused(Buffer.from('%PDF-1.7'), 'a.pdf', /choose an Excel/);
    await refused(makeXlsx(good), 'a.csv', /does not match/);
    await refused(Buffer.from('a,b\n1,2'), 'a.xlsx', /does not match/);
    await refused(Buffer.alloc(0), 'a.xlsx', /empty/);
    await refused(makeXlsx(good).subarray(0, 400), 'a.xlsx', /damaged/);
    await refused(
      Buffer.from(zipSync({ 'word/document.xml': strToU8('x') })),
      'a.xlsx',
      /not an Excel/,
    );
    await refused(makeXlsx({ Data: [[null, '']] }), 'a.xlsx', /no data/);
    await refused(makeXlsx({ Data: [Array(201).fill('x') as string[]] }), 'a.xlsx', /200 columns/);
  });

  it('refuses a small file that unpacks into an enormous one', async () => {
    const huge = { 'xl/worksheets/sheet9.xml': new Uint8Array(31 * 1024 * 1024) };
    const bomb = makeXlsx({ Data: [['x']] }, huge);
    expect(bomb.length).toBeLessThan(200 * 1024);
    await refused(bomb, 'a.xlsx', /too large when unpacked/);
    const part = new Uint8Array(13 * 1024 * 1024);
    const many = Object.fromEntries([1, 2, 3, 4].map((n) => [`xl/media/${n}.bin`, part]));
    await refused(makeXlsx({ Data: [['x']] }, many), 'a.xlsx', /too large when unpacked/);
    const entries = Object.fromEntries(
      Array.from({ length: 2100 }, (_, i) => [`xl/media/${i}.txt`, strToU8('x')]),
    );
    await refused(makeXlsx({ Data: [['x']] }, entries), 'a.xlsx', /too large when unpacked/);
  });

  it('a file that lies about its unpacked size gets no extra room', async () => {
    const big = new Uint8Array(40 * 1024 * 1024).fill(0x20);
    const content = makeXlsx({ Data: [['x']] }, { 'xl/worksheets/sheet1.xml': big });
    // Overwrite every "unpacked size" that says 40 MB with 100 bytes.
    const lie = Buffer.from(content);
    const real = Buffer.alloc(4);
    real.writeUInt32LE(big.length);
    for (let at = lie.indexOf(real); at >= 0; at = lie.indexOf(real, at + 4)) {
      lie.writeUInt32LE(100, at);
    }
    const before = process.memoryUsage().arrayBuffers;
    await expect(readImportFile(lie, 'a.xlsx')).rejects.toThrow();
    expect(process.memoryUsage().arrayBuffers - before).toBeLessThan(30 * 1024 * 1024);
  });

  it('refuses any XML type declaration, even a harmless-looking one', async () => {
    const main = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
    const sheet = `<?xml version="1.0"?><!DOCTYPE worksheet><worksheet xmlns="${main}"><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>ok</t></is></c></row></sheetData></worksheet>`;
    const extra = { 'xl/worksheets/sheet1.xml': strToU8(sheet) };
    await refused(makeXlsx({ Data: [['x']] }, extra), 'a.xlsx', /damaged/);
  });

  it('refuses XML tricks (entities), and does not load anything from outside', async () => {
    const evil =
      '<?xml version="1.0"?><!DOCTYPE x [<!ENTITY a SYSTEM "file:///c:/windows/win.ini">]><worksheet/>';
    const extra = { 'xl/worksheets/sheet1.xml': strToU8(evil) };
    await refused(makeXlsx({ Data: [['x']] }, extra), 'a.xlsx', /damaged/);
  });
});

describe('other people do not wait', () => {
  const big = () =>
    makeXlsx({
      Data: [
        COMPANY_HEADERS,
        ...Array.from({ length: 5000 }, (_, i) => COMPANY_HEADERS.map((h) => `${h} ${i}`)),
      ],
    });

  it('a full file is read without blocking the server', async () => {
    const content = big();
    let last = performance.now();
    let longest = 0;
    const timer = setInterval(() => {
      longest = Math.max(longest, performance.now() - last);
      last = performance.now();
    }, 10);
    const { sheets } = await readImportFile(content, 'a.xlsx');
    const took = longest;
    clearInterval(timer);
    expect(sheets[0]!.rows).toHaveLength(5001);
    expect(took).toBeLessThan(700);
  });

  it('a file that takes too long is stopped, and the next one is read', async () => {
    await expect(readImportFile(big(), 'a.xlsx', 20)).rejects.toThrow(/too long/);
    expect((await xlsx(makeXlsx({ D: [['x']] })))[0]!.rows[0]![0]).toBe('x');
  });

  it('many files at once all get their turn, at most two at a time', async () => {
    let most = 0;
    const timer = setInterval(() => (most = Math.max(most, filesBeingRead())), 1);
    const all = await Promise.all(
      Array.from({ length: 7 }, (_, i) => xlsx(makeXlsx({ D: [[`file ${i}`]] }))),
    );
    clearInterval(timer);
    expect(all.map((s) => s[0]!.rows[0]![0])).toEqual(all.map((_, i) => `file ${i}`));
    expect(most).toBe(2);
    expect(filesBeingRead()).toBe(0);
  });
});

describe('CSV', () => {
  it('reads commas, semicolons and tabs, quotes and line breaks in cells', async () => {
    expect(await csv('a,"b, c","two\nlines"\n1,,x')).toEqual([
      ['a', 'b, c', 'two\nlines'],
      ['1', null, 'x'],
    ]);
    expect(await csv('a;b;c\n1,5;2;3')).toEqual([
      ['a', 'b', 'c'],
      ['1,5', '2', '3'],
    ]);
    expect(await csv('a\tb\n1\t2')).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ]);
  });

  it('keeps empty lines so row numbers stay right; numbers stay text', async () => {
    const rows = await csv('h1,h2\n\n007,9876500001');
    expect(rows).toHaveLength(3);
    expect(rows[2]).toEqual(['007', '9876500001']);
  });

  it('reads UTF-8 with and without mark, UTF-16, and the Windows encoding', async () => {
    expect(await csv('\uFEFFName\nઅ')).toEqual([['Name'], ['અ']]);
    expect(
      await csv(Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('Né\nx', 'utf16le')])),
    ).toEqual([['Né'], ['x']]);
    expect(await csv(Buffer.from([0x4e, 0xe9, 0x0a, 0x78]))).toEqual([['Né'], ['x']]);
  });

  it('refuses something that is not text', async () => {
    await refused(Buffer.from([0x4e, 0x00, 0x01, 0x02]), 'a.csv', /not an Excel/);
  });
});

describe('suggesting columns', () => {
  it('finds all 35 columns of the company’s file, and the three interviews by position', () => {
    const found = suggestColumns(COMPANY_HEADERS);
    expect(found.every(Boolean)).toBe(true);
    expect(new Set(found).size).toBe(35);
    expect(found.slice(19, 31)).toEqual(
      [1, 2, 3].flatMap((n) =>
        ['Date', 'Interviewer', 'Result', 'Remarks'].map((p) => `interview${n}${p}`),
      ),
    );
    expect(found[0]).toBe('receivedDate');
    expect(found.slice(10, 12)).toEqual(['currentCompany', 'currentDesignation']);
    expect(found.slice(31)).toEqual([
      'lastContacted',
      'contactedBy',
      'finalDecision',
      'linkedinUrl',
    ]);
  });

  it('other spellings; unknown and repeated headings are left to HR', () => {
    expect(
      suggestColumns([
        'Name',
        'MOBILE NO.',
        'E-mail ID',
        'CTC?',
        'Remarks',
        'Name',
        'Joining Date',
        '',
      ]),
    ).toEqual(['fullName', 'phone', 'email', null, null, null, 'joiningDate', null]);
  });

  it('finds the heading row under a title', () => {
    expect(suggestHeaderRow([['ITCG Recruitment data'], [], COMPANY_HEADERS, ['x']])).toBe(3);
    expect(suggestHeaderRow([['a'], ['b']])).toBe(1);
  });

  it('names columns as Excel does', () => {
    expect([0, 25, 26, 34, 701, 702].map(columnLetter)).toEqual([
      'A',
      'Z',
      'AA',
      'AI',
      'ZZ',
      'AAA',
    ]);
  });
});
