/**
 * Adds our own fields to Express's `Request` type:
 *   req.user  — the signed-in user (set by `authenticate`)
 *   req.audit — write an audit-log row for this request (set by `attachAudit`)
 */
import type { CurrentUser } from '@hr/shared';
import type { AuditEntry } from '../audit/audit-log';

declare global {
  namespace Express {
    interface Request {
      user?: CurrentUser;
      audit: (entry: AuditEntry) => Promise<void>;
    }
  }
}

export {};
