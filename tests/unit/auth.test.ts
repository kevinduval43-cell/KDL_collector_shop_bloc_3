import { generateKeyPair, SignJWT } from 'jose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTokenVerifier, remoteKeys, type TokenVerifier } from '@collector/shared';
import { AUDIENCE, ISSUER, TestIdentityProvider } from '../support/oidc.js';

describe('vérification des jetons', () => {
  let identity: TestIdentityProvider;
  let verify: TokenVerifier;
  beforeAll(async () => {
    identity = await TestIdentityProvider.start();
    verify = createTokenVerifier({ issuer: ISSUER, audience: AUDIENCE, keys: remoteKeys(identity.jwksUrl) });
  });
  afterAll(() => identity.stop());

  it('accepte un jeton valide et lit ses rôles', async () => {
    expect(await verify(await identity.token({ sub: 'u', roles: ['seller'] }))).toEqual({ id: 'u', roles: ['seller'] });
  });

  it.each([
    ['expiré', { expiresIn: -60 }],
    ['d’un autre émetteur', { issuer: 'https://ailleurs.test' }],
    ['pour une autre audience', { audience: 'account' }],
    ['sans sujet', { sub: '' }],
  ])('refuse un jeton %s', async (_label, overrides) => {
    await expect(verify(await identity.token(overrides))).rejects.toMatchObject({ statusCode: 401 });
  });

  it('refuse un jeton signé par une autre clé', async () => {
    const { privateKey } = await generateKeyPair('RS256');
    await expect(verify(await identity.token({ key: privateKey }))).rejects.toMatchObject({ statusCode: 401 });
  });

  it('refuse HS256, l’absence de signature et un texte quelconque', async () => {
    const hs256 = await new SignJWT({}).setProtectedHeader({ alg: 'HS256', kid: 'test' }).setSubject('u').setIssuer(ISSUER)
      .setAudience(AUDIENCE).setExpirationTime('5m').sign(new TextEncoder().encode('x'.repeat(32)));
    const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
    const unsigned = `${encode({ alg: 'none' })}.${encode({ sub: 'u', iss: ISSUER, aud: AUDIENCE, exp: 9_999_999_999 })}.`;
    for (const token of [hs256, unsigned, 'abc', 'a.b.c']) {
      await expect(verify(token)).rejects.toMatchObject({ statusCode: 401 });
    }
  });

  it('n’accepte que RS256, même avec une clé reconnue', async () => {
    const { publicKey, privateKey } = await generateKeyPair('PS256');
    const strict = createTokenVerifier({ issuer: ISSUER, audience: AUDIENCE, keys: async () => publicKey });
    const token = await new SignJWT({}).setProtectedHeader({ alg: 'PS256' }).setSubject('u').setIssuer(ISSUER)
      .setAudience(AUDIENCE).setExpirationTime('5m').sign(privateKey);
    await expect(strict(token)).rejects.toMatchObject({ statusCode: 401 });
  });

  it('répond 503, et non 401, si le fournisseur d’identité est injoignable', async () => {
    const offline = createTokenVerifier({ issuer: ISSUER, audience: AUDIENCE, keys: remoteKeys('http://127.0.0.1:1/certs') });
    await expect(offline(await identity.token())).rejects.toMatchObject({ statusCode: 503 });
  });
});
