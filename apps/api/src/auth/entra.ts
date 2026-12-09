/**
 * Checks a Microsoft Entra ID access token (a signed JWT).
 *
 * The browser signs the user in with Microsoft and sends us the token in
 * `Authorization: Bearer <token>`. We never see the password. We accept the
 * token only if ALL of these hold:
 *   - it is signed by Microsoft (keys downloaded from Microsoft's JWKS endpoint)
 *   - it was issued by OUR tenant (`iss` and `tid`)
 *   - it was issued FOR this API (`aud`)
 *   - it has not expired (small clock-skew allowance)
 *   - it carries the user's object ID (`oid`)
 */
import { createRemoteJWKSet, errors as joseErrors, jwtVerify, type JWTVerifyGetKey } from 'jose';

export interface EntraIdentity {
  objectId: string;
  email: string | null;
  name: string | null;
}

export type VerifyEntraToken = (token: string) => Promise<EntraIdentity>;

/** Thrown for any token we refuse. `reason` is for the server log only. */
export class InvalidTokenError extends Error {
  override name = 'InvalidTokenError';
}

export interface EntraVerifierOptions {
  tenantId: string;
  /** Accepted `aud` values: the API client ID and/or its Application ID URI. */
  audiences: string[];
  /** Tests pass local keys; production downloads Microsoft's public keys. */
  keys?: JWTVerifyGetKey;
}

const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function entraIssuer(tenantId: string) {
  return `https://login.microsoftonline.com/${tenantId}/v2.0`;
}

/**
 * The v1 issuer of the same tenant. Entra issues v1 access tokens for an API
 * unless its manifest sets requestedAccessTokenVersion = 2; both are signed
 * with the same Microsoft keys, so we accept either.
 */
export function entraV1Issuer(tenantId: string) {
  return `https://sts.windows.net/${tenantId}/`;
}

/** For the server log: which claim failed and what the token actually said (no secrets). */
function describe(err: unknown): string {
  if (err instanceof joseErrors.JWTClaimValidationFailed) {
    const seen = err.payload[err.claim];
    const value =
      typeof seen === 'string' || Array.isArray(seen) ? JSON.stringify(seen) : 'missing';
    return `${err.code}: ${err.message} (token has ${value})`;
  }
  return err instanceof joseErrors.JOSEError ? err.code : 'unreadable token';
}

export function createEntraVerifier({
  tenantId,
  audiences,
  keys,
}: EntraVerifierOptions): VerifyEntraToken {
  const jwks =
    keys ??
    createRemoteJWKSet(
      new URL(`https://login.microsoftonline.com/${tenantId}/discovery/v2.0/keys`),
    );

  return async (token) => {
    let payload;
    try {
      ({ payload } = await jwtVerify(token, jwks, {
        issuer: [entraIssuer(tenantId), entraV1Issuer(tenantId)],
        audience: audiences,
        algorithms: ['RS256'],
        clockTolerance: 60,
        requiredClaims: ['exp', 'oid', 'tid'],
      }));
    } catch (err) {
      throw new InvalidTokenError(describe(err));
    }

    if (payload['tid'] !== tenantId) throw new InvalidTokenError('wrong tenant');
    const oid = payload['oid'];
    if (typeof oid !== 'string' || !GUID.test(oid)) throw new InvalidTokenError('bad oid');

    // v2 tokens: preferred_username; v1 tokens: upn / unique_name.
    const emailClaim =
      payload['preferred_username'] ?? payload['email'] ?? payload['upn'] ?? payload['unique_name'];
    return {
      objectId: oid.toLowerCase(),
      email: typeof emailClaim === 'string' ? emailClaim.toLowerCase() : null,
      name: typeof payload['name'] === 'string' ? payload['name'] : null,
    };
  };
}
