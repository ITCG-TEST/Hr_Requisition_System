/** R2 — file names (D-006), local storage, file content checks, phone/email matching. */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { normalizeEmail, normalizePhone } from '@hr/shared';
import { detectDocument } from '../../src/storage/resume-upload';
import { localStorageRoot, storedBaseName } from '../../src/storage/storage';
import { testStorage as storage, testStorageRoot } from '../http/helpers';

describe('stored file name (D-006)', () => {
  it.each([
    ['Helee Patel', 'Software Engineer', 'heleepatel_softwareengineer'],
    ['Helee Patel', '', 'heleepatel_fresher'],
    ['José Núñez', 'Sr. C++ Dev', 'josenunez_srcdev'],
    ['../../etc/passwd', 'x/../y', 'etcpasswd_xy'],
    ['अनिल', null, 'candidate_fresher'],
  ])('%s + %s → %s', (name, designation, expected) => {
    expect(storedBaseName(name, designation)).toBe(expected);
  });
});

describe('local storage', () => {
  const file = { folder: 'Referrals/T-1', baseName: 'a_b', extension: 'pdf' };

  it('never overwrites: adds _2, _3; even when saved at the same moment', async () => {
    const saved = await Promise.all(
      ['one', 'two', 'three'].map((t) => storage.save({ ...file, content: Buffer.from(t) })),
    );
    expect(saved.map((s) => s.fileName).sort()).toEqual(['a_b.pdf', 'a_b_2.pdf', 'a_b_3.pdf']);
    const contents = await Promise.all(
      saved.map(async (s) => String(await storage.read(s.itemId))),
    );
    expect(contents.sort()).toEqual(['one', 'three', 'two']);
  });

  it('removes a file', async () => {
    const s = await storage.save({ ...file, folder: 'Referrals/T-2', content: Buffer.from('x') });
    expect(existsSync(join(testStorageRoot, s.itemId))).toBe(true);
    await storage.remove(s.itemId);
    expect(existsSync(join(testStorageRoot, s.itemId))).toBe(false);
  });

  it('refuses to leave its folder', async () => {
    for (const bad of ['../secret', 'Referrals/../../x', '..\\x', '']) {
      await expect((async () => storage.read(bad))()).rejects.toThrow('Invalid storage path');
    }
  });

  it('by default is not inside the project (which OneDrive syncs)', () => {
    expect(localStorageRoot(undefined)).not.toMatch(/onedrive/i);
  });
});

describe('what a file really is', () => {
  const zip = Buffer.from([0x50, 0x4b, 0x03, 0x04]);
  const docx = Buffer.concat([zip, Buffer.from('[Content_Types].xml word/document.xml')]);
  it('recognises PDF and Word by content', () => {
    expect(detectDocument(Buffer.from('%PDF-1.7 ...'))?.extension).toBe('pdf');
    expect(detectDocument(docx)?.extension).toBe('docx');
  });
  it.each([
    ['a program', Buffer.from('MZ\x90\x00 program')],
    ['a web page', Buffer.from('<html><script>alert(1)</script>')],
    ['a plain zip', Buffer.concat([zip, Buffer.from('evil.exe')])],
    ['an Excel file', Buffer.concat([zip, Buffer.from('[Content_Types].xml xl/workbook.xml')])],
    ['Word with macros', Buffer.concat([docx, Buffer.from('word/vbaProject.bin')])],
    ['nothing', Buffer.alloc(0)],
  ])('refuses %s', (_label, content) => {
    expect(detectDocument(content)).toBeNull();
  });
});

describe('phone and email in one comparable form', () => {
  it.each(['9876543210', '098765 43210', '+91 98765-43210', '(98765) 43210', '00919876543210'])(
    '%s is the same phone',
    (phone) => expect(normalizePhone(phone)).toBe('919876543210'),
  );
  it.each(['12345', 'call me', '+91 12345', '', '98765abc43210'])('"%s" is not a phone', (phone) =>
    expect(normalizePhone(phone)).toBeNull(),
  );
  it('keeps other countries, ignores case in emails', () => {
    expect(normalizePhone('+1 (415) 555-0132')).toBe('14155550132');
    expect(normalizeEmail('  Anil@Example.COM ')).toBe('anil@example.com');
  });
});
