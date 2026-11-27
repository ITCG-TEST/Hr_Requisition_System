// @ts-check
/**
 * Reads one .xlsx or .csv file in its own thread (see read-file.ts), so a large file
 * never makes other people wait. Plain JavaScript: a worker thread is started by Node
 * itself, without the TypeScript loader.
 *
 * - The content decides what the file is, not its name. Macro files, old .xls and
 *   password-protected files are refused.
 * - A small file can unpack into an enormous one ("zip bomb"), so unpacking is
 *   limited, and only the parts needed to read cells are handed to the reader.
 * - Nothing in the file is run; a formula is read as its last saved value.
 * - Not a virus scan.
 */
import { Buffer } from 'node:buffer';
import { TextDecoder } from 'node:util';
import { parentPort, workerData } from 'node:worker_threads';
import { parse as parseCsv } from 'csv-parse/sync';
import { unzipSync, zipSync } from 'fflate';
import readXlsxFile from 'read-excel-file/node';

const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const MB = 1024 * 1024;
const MAX_ENTRIES = 2000;
const MAX_ENTRY_BYTES = 30 * MB;
const MAX_TOTAL_BYTES = 50 * MB;
const MAX_COLUMNS = 200;

/** A problem HR can do something about. */
class UnreadableFile extends Error {}

/** @param {Buffer} content @param {number[]} bytes */
const startsWith = (content, bytes) => content.subarray(0, bytes.length).equals(Buffer.from(bytes));

/** Unpacks within limits and keeps only the workbook's own XML. @param {Buffer} content */
function safeWorkbook(content) {
  let entries = 0;
  let total = 0;
  /** @type {string[]} */
  const names = [];
  /** @type {Record<string, Uint8Array>} */
  let files;
  try {
    files = unzipSync(content, {
      filter: (file) => {
        entries += 1;
        total += file.originalSize;
        if (
          entries > MAX_ENTRIES ||
          file.originalSize > MAX_ENTRY_BYTES ||
          total > MAX_TOTAL_BYTES
        ) {
          throw new UnreadableFile('The file is too large when unpacked');
        }
        names.push(file.name);
        return /^(\[Content_Types\]\.xml|_rels\/\.rels|xl\/.*\.(xml|rels))$/.test(file.name);
      },
    });
  } catch (err) {
    if (err instanceof UnreadableFile) throw err;
    throw new UnreadableFile('The Excel file is damaged and cannot be read');
  }
  if (names.some((n) => /vbaProject\.bin$/i.test(n))) {
    throw new UnreadableFile('Excel files with macros are not accepted. Save it as .xlsx');
  }
  const types = files['[Content_Types].xml'];
  if (!files['xl/workbook.xml'] || !types) {
    throw new UnreadableFile('This is not an Excel (.xlsx) file');
  }
  if (Buffer.from(types).includes('macroEnabled')) {
    throw new UnreadableFile('Excel files with macros are not accepted. Save it as .xlsx');
  }
  // Office never writes these; they are only useful for attacks on XML readers.
  for (const xml of Object.values(files)) {
    if (Buffer.from(xml.subarray(0, 4096)).includes('<!DOCTYPE')) {
      throw new UnreadableFile('The Excel file is damaged and cannot be read');
    }
  }
  return Buffer.from(zipSync(files, { level: 0 }));
}

/** @param {unknown} value @returns {import('@hr/shared').ImportCell} */
function cell(value) {
  if (value === null || value === undefined || value === '') return null;
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return null;
    const iso = value.toISOString(); // Excel dates have no time zone; the reader uses UTC.
    return { date: iso.endsWith('T00:00:00.000Z') ? iso.slice(0, 10) : iso.slice(0, 16) };
  }
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  return typeof value === 'string' ? value : JSON.stringify(value);
}

/** @param {Buffer} content */
async function readXlsx(content) {
  const workbook = safeWorkbook(content);
  try {
    // trim: false keeps the original text exactly.
    const sheets = await readXlsxFile(workbook, { trim: false });
    return sheets.map((s) => ({ name: s.sheet, rows: s.data.map((row) => row.map(cell)) }));
  } catch {
    throw new UnreadableFile('The Excel file is damaged and cannot be read');
  }
}

/** @param {Buffer} content */
function decode(content) {
  if (startsWith(content, [0xff, 0xfe])) return new TextDecoder('utf-16le').decode(content);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(content);
  } catch {
    // Excel on Windows saves "CSV" in this encoding.
    return new TextDecoder('windows-1252').decode(content);
  }
}

/** @param {Buffer} content */
function readCsv(content) {
  const text = decode(content);
  if (text.includes('\u0000')) throw new UnreadableFile('This is not an Excel (.xlsx) or CSV file');
  const firstLine =
    text
      .slice(0, 10_000)
      .split(/\r?\n/)
      .find((l) => l.trim() !== '') ?? '';
  const count = (/** @type {string} */ sign) => firstLine.split(sign).length;
  const delimiter = [',', ';', '\t'].reduce((a, b) => (count(b) > count(a) ? b : a));
  try {
    /** @type {string[][]} */
    const rows = parseCsv(text, {
      bom: true,
      delimiter,
      relaxColumnCount: true,
      relaxQuotes: true,
      skipEmptyLines: false,
      maxRecordSize: MB,
    });
    return [{ name: 'CSV', rows: rows.map((row) => row.map(cell)) }];
  } catch {
    throw new UnreadableFile('The CSV file is damaged and cannot be read');
  }
}

/** @param {Buffer} content @param {string} fileName */
async function read(content, fileName) {
  const name = fileName.toLowerCase();
  if (content.length === 0) throw new UnreadableFile('The file is empty');
  if (startsWith(content, [0xd0, 0xcf, 0x11, 0xe0])) {
    throw new UnreadableFile(
      'Old Excel (.xls) and password-protected files are not accepted. Save it as .xlsx without a password',
    );
  }
  const isZip = startsWith(content, [0x50, 0x4b]);
  if (isZip !== name.endsWith('.xlsx') || (!isZip && !name.endsWith('.csv'))) {
    throw new UnreadableFile(
      /\.(xlsx|csv)$/.test(name)
        ? 'The file’s content does not match its name'
        : 'Please choose an Excel (.xlsx) or CSV file',
    );
  }
  const sheets = isZip ? await readXlsx(content) : readCsv(content);
  for (const sheet of sheets) {
    if (sheet.rows.some((row) => row.length > MAX_COLUMNS)) {
      throw new UnreadableFile(`“${sheet.name}” has more than ${MAX_COLUMNS} columns`);
    }
  }
  if (!sheets.some((s) => s.rows.some((row) => row.some((c) => c !== null)))) {
    throw new UnreadableFile('The file has no data');
  }
  return {
    extension: isZip ? 'xlsx' : 'csv',
    mimeType: isZip ? XLSX_TYPE : 'text/csv',
    sheets,
  };
}

/** @type {{ content: Uint8Array, fileName: string }} */
const { content, fileName } = workerData;
read(Buffer.from(content.buffer, content.byteOffset, content.byteLength), fileName).then(
  (file) => parentPort?.postMessage({ file }),
  (err) =>
    parentPort?.postMessage(
      err instanceof UnreadableFile ? { refused: err.message } : { failed: String(err) },
    ),
);
