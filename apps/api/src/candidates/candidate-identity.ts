/**
 * Recognising the same person by phone or email. Anything that creates candidates
 * must call lockIdentity first, so two HR users cannot create the same person at once.
 */
import type { MatchedOn } from '@hr/shared';
import type { Prisma } from '../generated/prisma/client';

export interface Contact {
  emailNormalized: string | null;
  phoneNormalized: string | null;
}

/** Conditions for an OR: same phone or same email. Empty = nothing to compare. */
export const contactWhere = (c: Contact) => [
  ...(c.emailNormalized ? [{ emailNormalized: c.emailNormalized }] : []),
  ...(c.phoneNormalized ? [{ phoneNormalized: c.phoneNormalized }] : []),
];

export const matchedOn = (a: Contact, b: Contact): MatchedOn[] => [
  ...(a.phoneNormalized && a.phoneNormalized === b.phoneNormalized ? ['phone' as const] : []),
  ...(a.emailNormalized && a.emailNormalized === b.emailNormalized ? ['email' as const] : []),
];

/** Anyone else adding this phone or email waits until this transaction ends. */
export async function lockIdentity(tx: Prisma.TransactionClient, c: Contact) {
  const keys = [c.emailNormalized, c.phoneNormalized].filter((k) => k !== null).sort();
  for (const key of keys) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`candidate:${key}`}, 0))`;
  }
}
