/**
 * "May this person do this?" — put in front of a route:
 *
 *   router.post('/requisitions/:id/hr-approve', requirePermission('requisition.approve_hr'), handler)
 *
 * Refusals are recorded in the audit log (outcome DENIED) so attempts to
 * reach screens or actions someone isn't allowed to use are visible.
 *
 * Note: a permission answers "can this KIND of user do this?". Whether this
 * particular record is theirs (e.g. "is this requisition from my direct
 * report?") is checked by each feature in later levels.
 */
import type { Request, RequestHandler } from 'express';
import type { CurrentUser, Permission } from '@hr/shared';
import { forbidden, unauthenticated } from '../lib/errors';

/** The signed-in user. Use inside routes that run after `authenticate`. */
export function currentUser(req: Request): CurrentUser {
  if (!req.user) throw unauthenticated();
  return req.user;
}

export function requirePermission(permission: Permission): RequestHandler {
  return async (req, _res, next) => {
    const user = currentUser(req);
    if (!user.permissions.includes(permission)) {
      await req.audit({
        action: 'auth.access_denied',
        entityType: 'permission',
        outcome: 'DENIED',
        changes: { permission, method: req.method, path: req.originalUrl.slice(0, 200) },
      });
      throw forbidden();
    }
    next();
  };
}
