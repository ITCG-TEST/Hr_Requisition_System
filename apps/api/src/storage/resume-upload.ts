/**
 * Receives one uploaded resume and checks what it REALLY is. The file name and
 * the type sent by the browser are never trusted: the content decides.
 * Not a virus scan (see MODULE_3_REFERRALS.md §7).
 */
import type { Request, RequestHandler } from 'express';
import multer from 'multer';
import type { PrismaClient } from '../db/client';
import { AppError } from '../lib/errors';
import { loadReferralSettings } from '../lib/settings';
import { fieldError } from '../requisitions/requisition-service';

const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

/** What the bytes say; null = not a PDF or a macro-free Word document. */
export function detectDocument(content: Buffer): { extension: string; mimeType: string } | null {
  if (content.subarray(0, 5).toString('latin1') === '%PDF-') {
    return { extension: 'pdf', mimeType: 'application/pdf' };
  }
  const zip = content.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]));
  if (
    zip &&
    content.includes('[Content_Types].xml') &&
    content.includes('word/document.xml') &&
    !content.includes('vbaProject.bin')
  ) {
    return { extension: 'docx', mimeType: DOCX };
  }
  return null;
}

/** Browsers send the name as UTF-8 bytes; keep only the last part, no control characters. */
export function cleanFileName(name: string): string {
  return (
    Buffer.from(name, 'latin1')
      .toString('utf8')
      .split(/[\\/]/)
      .pop()!
      // eslint-disable-next-line no-control-regex -- removing control characters is the point
      .replace(/[\u0000-\u001f\u007f]/g, '')
      .slice(-255)
  );
}

export interface CheckedResume {
  content: Buffer;
  originalName: string;
  extension: string;
  mimeType: string;
}

export function checkResume(
  file: Express.Multer.File | undefined,
  allowedTypes: string[],
): CheckedResume {
  const refuse = (message: string) => fieldError([{ path: 'resume', message }]);
  if (!file || file.size === 0) throw refuse('Please attach the resume');

  const originalName = cleanFileName(file.originalname) || 'resume';

  const type = detectDocument(file.buffer);
  if (!type || !allowedTypes.includes(type.mimeType)) {
    throw refuse('The resume must be a PDF or Word (.docx) document');
  }
  if (!originalName.toLowerCase().endsWith(`.${type.extension}`)) {
    throw refuse('The file’s content does not match its name');
  }
  return { content: file.buffer, originalName, ...type };
}

/** Reads `data` (JSON text) and `resume` (file) from a multipart form, within the size limit. */
export function receiveResume(prisma: PrismaClient): RequestHandler {
  return async (req, res, next) => {
    const { maxUploadMb } = await loadReferralSettings(prisma);
    const upload = multer({
      storage: multer.memoryStorage(),
      limits: {
        fileSize: maxUploadMb * 1024 * 1024,
        files: 1,
        fields: 1,
        parts: 2,
        fieldSize: 200 * 1024,
      },
    }).single('resume');

    upload(req, res, (err: unknown) => {
      if (!err) return next();
      if (err instanceof multer.MulterError && err.code === 'LIMIT_FILE_SIZE') {
        return next(
          new AppError(413, 'PAYLOAD_TOO_LARGE', `The resume must be at most ${maxUploadMb} MB`, [
            { path: 'resume', message: `At most ${maxUploadMb} MB` },
          ]),
        );
      }
      req.log.warn({ err }, 'Upload refused');
      next(new AppError(400, 'VALIDATION_ERROR', 'The upload could not be read'));
    });
  };
}

/** The form fields, sent as JSON text in the `data` part. */
export function formData(req: Request): unknown {
  const raw = (req.body as { data?: unknown } | undefined)?.data;
  if (typeof raw !== 'string') return {};
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    throw new AppError(400, 'INVALID_JSON', 'The form data is not valid JSON');
  }
}
