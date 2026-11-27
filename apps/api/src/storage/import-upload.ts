/** Receives one Excel or CSV file to import, within the size limit (Module 2, D2). */
import type { Request, RequestHandler } from 'express';
import multer from 'multer';
import type { PrismaClient } from '../db/client';
import { AppError } from '../lib/errors';
import { loadImportSettings } from '../lib/settings';
import { fieldError } from '../requisitions/requisition-service';
import { cleanFileName } from './resume-upload';

export function receiveImport(prisma: PrismaClient): RequestHandler {
  return async (req, res, next) => {
    const { maxUploadMb } = await loadImportSettings(prisma);
    const upload = multer({
      storage: multer.memoryStorage(),
      limits: { fileSize: maxUploadMb * 1024 * 1024, files: 1, fields: 0, parts: 1 },
    }).single('file');

    upload(req, res, (err: unknown) => {
      if (!err) return next();
      if (err instanceof multer.MulterError && err.code === 'LIMIT_FILE_SIZE') {
        return next(
          new AppError(413, 'PAYLOAD_TOO_LARGE', `The file must be at most ${maxUploadMb} MB`, [
            { path: 'file', message: `At most ${maxUploadMb} MB` },
          ]),
        );
      }
      req.log.warn({ err }, 'Upload refused');
      next(new AppError(400, 'VALIDATION_ERROR', 'The upload could not be read'));
    });
  };
}

export function uploadedImport(req: Request): { content: Buffer; originalName: string } {
  if (!req.file) throw fieldError([{ path: 'file', message: 'Please choose a file' }]);
  return {
    content: req.file.buffer,
    originalName: cleanFileName(req.file.originalname) || 'file',
  };
}
