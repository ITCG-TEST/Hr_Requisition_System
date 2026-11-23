/**
 * Fake "Microsoft" for tests: our own RSA key pair signs tokens shaped exactly
 * like Entra ID access tokens. The verifier is given only the PUBLIC key, just
 * as in production it only has Microsoft's public keys.
 */
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type JWTPayload } from 'jose';
import { createEntraVerifier, entraIssuer } from '../../src/auth/entra';

export const TENANT_ID = '11111111-2222-4333-8444-555555555555';
export const OTHER_TENANT_ID = '99999999-8888-4777-8666-555555555555';
export const API_CLIENT_ID = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';

const KID = 'test-key';
const trusted = await generateKeyPair('RS256');
const untrusted = await generateKeyPair('RS256');

const publicJwk = { ...(await exportJWK(trusted.publicKey)), kid: KID, alg: 'RS256' };
export const testKeys = createLocalJWKSet({ keys: [publicJwk] });

export const verifyTestToken = createEntraVerifier({
  tenantId: TENANT_ID,
  audiences: [API_CLIENT_ID],
  keys: testKeys,
});

export interface TokenOptions {
  claims?: JWTPayload;
  issuer?: string;
  audience?: string;
  expiresAt?: number | string;
  signWithUntrustedKey?: boolean;
}

/** A valid token by default; each option breaks one thing. */
export async function makeToken({
  claims = {},
  issuer = entraIssuer(TENANT_ID),
  audience = API_CLIENT_ID,
  expiresAt = '10m',
  signWithUntrustedKey = false,
}: TokenOptions = {}) {
  return new SignJWT({ tid: TENANT_ID, ...claims })
    .setProtectedHeader({ alg: 'RS256', kid: KID, typ: 'JWT' })
    .setIssuer(issuer)
    .setAudience(audience)
    .setIssuedAt()
    .setExpirationTime(expiresAt)
    .sign(signWithUntrustedKey ? untrusted.privateKey : trusted.privateKey);
}
