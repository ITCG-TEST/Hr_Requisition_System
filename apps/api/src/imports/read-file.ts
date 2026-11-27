/**
 * Reads an uploaded .xlsx or .csv file (Module 2, D2) in a separate thread
 * (read-worker.mjs), so a large file never makes other people wait. The thread has
 * a time limit and a memory limit, and at most two files are read at once.
 */
import { Worker } from 'node:worker_threads';
import type { ImportCell } from '@hr/shared';

const TIME_LIMIT_MS = 60_000;
const MEMORY_LIMIT_MB = 768;
const AT_ONCE = 2;

/** A problem HR can do something about. */
export class UnreadableFile extends Error {}

export interface ReadSheet {
  name: string;
  /** Index 0 = row 1 of the sheet. */
  rows: ImportCell[][];
}
export interface ReadFile {
  extension: 'xlsx' | 'csv';
  mimeType: string;
  sheets: ReadSheet[];
}
type Answer = { file: ReadFile } | { refused: string } | { failed: string };

let running = 0;
/** For tests: how many files are being read right now. */
export const filesBeingRead = () => running;
const waiting: (() => void)[] = [];
async function myTurn() {
  if (running >= AT_ONCE) await new Promise<void>((go) => waiting.push(go));
  else running += 1;
}
function done() {
  const next = waiting.shift();
  if (next) next();
  else running -= 1;
}

export async function readImportFile(
  content: Buffer,
  fileName: string,
  timeLimitMs = TIME_LIMIT_MS,
): Promise<ReadFile> {
  await myTurn();
  try {
    const answer = await ask(Uint8Array.from(content), fileName, timeLimitMs);
    if ('file' in answer) return answer.file;
    if ('refused' in answer) throw new UnreadableFile(answer.refused);
    throw new Error(answer.failed);
  } finally {
    done();
  }
}

function ask(content: Uint8Array, fileName: string, timeLimitMs: number): Promise<Answer> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./read-worker.mjs', import.meta.url), {
      workerData: { content, fileName },
      transferList: [content.buffer as ArrayBuffer],
      execArgv: [],
      resourceLimits: { maxOldGenerationSizeMb: MEMORY_LIMIT_MB },
    });
    const timer = setTimeout(() => {
      finish(() => reject(new UnreadableFile('The file takes too long to read. Please split it')));
    }, timeLimitMs);
    const finish = (act: () => void) => {
      clearTimeout(timer);
      void worker.terminate();
      act();
    };
    worker.once('message', (answer: Answer) => finish(() => resolve(answer)));
    worker.once('error', (err: NodeJS.ErrnoException) =>
      finish(() =>
        reject(
          err.code === 'ERR_WORKER_OUT_OF_MEMORY'
            ? new UnreadableFile('The file is too large to read. Please split it')
            : err,
        ),
      ),
    );
  });
}

/** How a cell is shown to people. */
export function cellText(value: ImportCell | undefined): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'object') return value.date;
  return String(value);
}

export const isBlank = (value: ImportCell | undefined) => cellText(value).trim() === '';

/** 0 → A, 25 → Z, 26 → AA. */
export function columnLetter(index: number): string {
  let letters = '';
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) {
    letters = String.fromCharCode(65 + ((n - 1) % 26)) + letters;
  }
  return letters;
}
