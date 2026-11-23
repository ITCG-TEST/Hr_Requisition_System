/**
 * Writes rows to the append-only `audit_logs` table (the database itself
 * blocks UPDATE/DELETE on it — see the Level 3 triggers).
 *
 * Every request gets `req.audit(entry)`, which fills in the request ID,
 * IP address and browser automatically. Writing an audit row never breaks the
 * user's request: if it fails, the failure is logged instead.
 */
import type { RequestHandler } from 'express';
import type { PrismaClient } from '../db/client';
import type { Prisma } from '../generated/prisma/client';

export interface AuditEntry {
  action: string;
  entityType: string;
  entityId?: string | null;
  outcome?: 'SUCCESS' | 'DENIED' | 'FAILED';
  /** Defaults to the signed-in user, if any. */
  actorId?: string | null;
  changes?: Prisma.InputJsonValue;
}

export function attachAudit(prisma: PrismaClient): RequestHandler {
  return (req, _res, next) => {
    req.audit = async (entry) => {
      try {
        await prisma.auditLog.create({
          data: {
            action: entry.action,
            entityType: entry.entityType,
            entityId: entry.entityId ?? null,
            outcome: entry.outcome ?? 'SUCCESS',
            actorId: entry.actorId !== undefined ? entry.actorId : (req.user?.id ?? null),
            ...(entry.changes !== undefined ? { changes: entry.changes } : {}),
            requestId: String(req.id).slice(0, 100),
            ipAddress: req.ip ?? null,
            userAgent: req.get('user-agent')?.slice(0, 500) ?? null,
          },
        });
      } catch (err) {
        req.log.error({ err, audit: entry.action }, 'Could not write audit log');
      }
    };
    next();
  };
}
