/** Level 5 — the Microsoft token check accepts only genuine tokens for THIS API. */
import { SignJWT } from 'jose';
import { describe, expect, it } from 'vitest';
import { entraIssuer, entraV1Issuer, InvalidTokenError } from '../../src/auth/entra';
import { makeToken, OTHER_TENANT_ID, TENANT_ID, verifyTestToken } from './tokens';

const OID = 'AB12CD34-0000-4000-8000-000000000001';

describe('Entra access-token verification', () => {
  it('accepts a valid token and returns the account ID and email (lower-cased)', async () => {
    const token = await makeToken({
      claims: { oid: OID, preferred_username: 'Helee@ITCGIndia.com', name: 'Helee' },
    });
    await expect(verifyTestToken(token)).resolves.toEqual({
      objectId: OID.toLowerCase(),
      email: 'helee.patel@itcgindia.com',
      name: 'Helee',
    });
  });

  it.each([
    ['issued for a different application', { audience: 'some-other-api' }],
    ['issued by a different tenant', { issuer: entraIssuer(OTHER_TENANT_ID) }],
    ['issued (v1) by a different tenant', { issuer: entraV1Issuer(OTHER_TENANT_ID) }],
    ['expired more than a minute ago', { expiresAt: Math.floor(Date.now() / 1000) - 120 }],
    ['signed by a key that is not Microsoft’s', { signWithUntrustedKey: true }],
    ['missing the account ID (oid)', { claims: {} }],
    ['with an account ID that is not a GUID', { claims: { oid: 'not-a-guid' } }],
    ['whose tid claim does not match the tenant', { claims: { oid: OID, tid: OTHER_TENANT_ID } }],
  ])('rejects a token %s', async (_label, options) => {
    const token = await makeToken({ claims: { oid: OID }, ...options });
    await expect(verifyTestToken(token)).rejects.toBeInstanceOf(InvalidTokenError);
  });

  it('accepts a v1 token of our tenant (API manifest without requestedAccessTokenVersion 2)', async () => {
    const token = await makeToken({
      issuer: entraV1Issuer(TENANT_ID),
      claims: { oid: OID, upn: 'Helee@ITCGIndia.com', name: 'Helee' },
    });
    await expect(verifyTestToken(token)).resolves.toEqual({
      objectId: OID.toLowerCase(),
      email: 'helee@itcgindia.com',
      name: 'Helee',
    });
  });

  it('the log reason names the failing claim and what the token said', async () => {
    const token = await makeToken({ claims: { oid: OID }, audience: 'some-other-api' });
    await expect(verifyTestToken(token)).rejects.toThrow(
      'ERR_JWT_CLAIM_VALIDATION_FAILED: unexpected "aud" claim value (token has "some-other-api")',
    );
  });

  it('rejects a token signed with a shared secret (algorithm confusion)', async () => {
    const token = await new SignJWT({ oid: OID })
      .setProtectedHeader({ alg: 'HS256', kid: 'test-key' })
      .setIssuer(entraIssuer('11111111-2222-4333-8444-555555555555'))
      .setAudience('aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee')
      .setExpirationTime('10m')
      .sign(new TextEncoder().encode('a-guessable-secret-of-sufficient-length'));
    await expect(verifyTestToken(token)).rejects.toBeInstanceOf(InvalidTokenError);
  });

  it('rejects text that is not a token at all', async () => {
    await expect(verifyTestToken('hello')).rejects.toBeInstanceOf(InvalidTokenError);
  });
});
