/**
 * Where documents are kept. Development: a folder on this computer. Production:
 * SharePoint, which will implement the same interface (CR-001).
 *
 * Files are never reachable by a link; they are read through the API only.
 */
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, resolve, sep } from 'node:path';

export interface StoredFile {
  /** Opaque key for read/remove. */
  itemId: string;
  fileName: string;
}

export interface FileStorage {
  readonly provider: 'LOCAL' | 'SHAREPOINT';
  /** Never overwrites: if the name is taken, _2, _3 … is appended (D-006). */
  save(file: {
    folder: string;
    baseName: string;
    extension: string;
    content: Buffer;
  }): Promise<StoredFile>;
  read(itemId: string): Promise<Buffer>;
  remove(itemId: string): Promise<void>;
}

/** `name_designation` in a–z and 0–9 only; no designation → `fresher` (D-006). */
export function storedBaseName(name: string, designation: string | null | undefined) {
  const clean = (s: string) =>
    s
      .normalize('NFKD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]/g, '')
      .slice(0, 80);
  // A name with no Latin letters (e.g. in Devanagari) leaves nothing to use.
  return `${clean(name) || 'candidate'}_${clean(designation ?? '') || 'fresher'}`;
}

export class LocalStorage implements FileStorage {
  readonly provider = 'LOCAL' as const;
  private readonly root: string;

  constructor(root: string) {
    this.root = resolve(root);
  }

  /** Refuse anything that would leave the storage folder. */
  private path(itemId: string) {
    const full = resolve(this.root, itemId);
    if (!full.startsWith(this.root + sep)) throw new Error('Invalid storage path');
    return full;
  }

  async save(file: { folder: string; baseName: string; extension: string; content: Buffer }) {
    for (let n = 1; n <= 1000; n++) {
      const fileName = `${file.baseName}${n === 1 ? '' : `_${n}`}.${file.extension}`;
      const itemId = `${file.folder}/${fileName}`;
      const full = this.path(itemId);
      await mkdir(dirname(full), { recursive: true });
      try {
        await writeFile(full, file.content, { flag: 'wx' }); // fails if it exists
        return { itemId, fileName };
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
      }
    }
    throw new Error('Too many files with the same name');
  }

  read(itemId: string) {
    return readFile(this.path(itemId));
  }

  async remove(itemId: string) {
    await rm(this.path(itemId), { force: true });
  }
}

/**
 * Default: outside the project, because the project folder is synced by OneDrive
 * and resumes must not be copied to everyone who can open it.
 */
export function localStorageRoot(configured: string | undefined) {
  if (!configured) return join(homedir(), '.hr-recruitment-storage');
  return isAbsolute(configured) ? configured : resolve('../..', configured);
}
