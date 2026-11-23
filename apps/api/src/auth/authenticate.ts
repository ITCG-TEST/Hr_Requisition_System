/**
 * "Who is calling?" — runs before every protected endpoint.
 *
 * 401 UNAUTHENTICATED = we don't know who you are (no/invalid/expired sign-in).
 * 403 FORBIDDEN       = we know who you are, but you may not use the system
 *                       (account not set up in HR system, or deactivated).
 *
 * dev mode:   the `X-Dev-User` header names a test user by employee code.
 *             Only possible outside production (enforced in config/env.ts).
 * entra mode: `Authorization: Bearer <Microsoft access token>`.
 *             The X-Dev-User header is ignored completely.
 */
import type { Request, RequestHandler } from 'express';
import { DEV_USER_HEADER, type AuthMode } from '@hr/shared';
import { AppError, forbidden, unauthenticated } from '../lib/errors';
import { InvalidTokenError, type VerifyEntraToken } from './entra';
import type { LoadedUser, UserStore } from './user-store';

/** A new "sign-in" audit row is written at most this often per user. */
export const SIGN_IN_AUDIT_INTERVAL_MS = 60 * 60 * 1000;

export interface AuthenticateOptions {
  mode: AuthMode;
  users: UserStore;
  verifyEntraToken?: VerifyEntraToken;
  now?: () => Date;
}

const NOT_SET_UP = 'Your account is not set up in the HR system. Please contact HR.';

export function authenticate({
  mode,
  users,
  verifyEntraToken,
  now = () => new Date(),
}: AuthenticateOptions): RequestHandler {
  if (mode === 'entra' && !verifyEntraToken) {
    throw new Error('authenticate: entra mode needs a token verifier');
  }

  async function fromDevHeader(req: Request): Promise<LoadedUser> {
    const code = req.get(DEV_USER_HEADER)?.trim();
    if (!code) throw unauthenticated();
    const user = await users.byEmployeeCode(code);
    if (!user) throw unauthenticated(`Unknown test user "${code.slice(0, 30)}"`);
    return user;
  }

  async function fromEntraToken(req: Request): Promise<LoadedUser> {
    const header = req.get('authorization') ?? '';
    const match = /^Bearer ([A-Za-z0-9._~+/=-]+)$/.exec(header);
    if (!match?.[1]) throw unauthenticated();

    let identity;
    try {
      identity = await verifyEntraToken!(match[1]);
    } catch (err) {
      if (!(err instanceof InvalidTokenError)) throw err;
      req.log.warn({ reason: err.message }, 'Rejected access token');
      throw unauthenticated('Your sign-in is invalid or has expired. Please sign in again.');
    }

    const byOid = await users.byEntraObjectId(identity.objectId);
    if (byOid) return byOid;

    // First Microsoft sign-in: match the HR record by email, then link the account.
    const byEmail = identity.email ? await users.byEmail(identity.email) : null;
    if (byEmail && byEmail.entraObjectId === null) {
      await users.linkEntraObjectId(byEmail.current.id, identity.objectId);
      await req.audit({
        action: 'auth.account_linked',
        entityType: 'user',
        entityId: byEmail.current.id,
        actorId: byEmail.current.id,
      });
      return { ...byEmail, entraObjectId: identity.objectId };
    }

    // Unknown person, or the email already belongs to a DIFFERENT Microsoft account.
    await req.audit({
      action: 'auth.sign_in',
      entityType: 'user',
      entityId: byEmail?.current.id ?? null,
      actorId: null,
      outcome: 'DENIED',
      changes: { reason: byEmail ? 'account_mismatch' : 'not_registered', email: identity.email },
    });
    throw forbidden(NOT_SET_UP);
  }

  return async (req, res, next) => {
    let user: LoadedUser;
    try {
      user = mode === 'dev' ? await fromDevHeader(req) : await fromEntraToken(req);
    } catch (err) {
      if (mode === 'entra' && err instanceof AppError && err.status === 401) {
        res.setHeader('WWW-Authenticate', 'Bearer');
      }
      throw err;
    }

    if (!user.isActive) {
      await req.audit({
        action: 'auth.sign_in',
        entityType: 'user',
        entityId: user.current.id,
        actorId: user.current.id,
        outcome: 'DENIED',
        changes: { reason: 'inactive' },
      });
      throw forbidden('Your account has been deactivated. Please contact HR.');
    }

    req.user = user.current;

    const at = now();
    if (
      !user.lastLoginAt ||
      at.getTime() - user.lastLoginAt.getTime() >= SIGN_IN_AUDIT_INTERVAL_MS
    ) {
      await users.touchLastLogin(user.current.id, at);
      await req.audit({
        action: 'auth.sign_in',
        entityType: 'user',
        entityId: user.current.id,
        changes: { mode },
      });
    }
    next();
  };
}
