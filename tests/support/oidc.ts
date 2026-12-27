import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { exportJWK, generateKeyPair, SignJWT, type CryptoKey } from 'jose';

export const ISSUER = 'https://collector.test/auth/realms/collector';
export const AUDIENCE = 'collector-api';

export interface TokenOverrides {
  sub?: string;
  roles?: string[];
  issuer?: string;
  audience?: string;
  /** Validité en secondes ; négative, le jeton est déjà expiré. */
  expiresIn?: number;
  key?: CryptoKey;
}

/** Fournisseur d'identité de test : de vraies signatures RS256, vérifiées par le vrai code. */
export class TestIdentityProvider {
  private constructor(
    private readonly server: Server,
    private readonly privateKey: CryptoKey,
    readonly jwksUrl: string,
  ) {}

  static async start(): Promise<TestIdentityProvider> {
    const { publicKey, privateKey } = await generateKeyPair('RS256');
    const jwk = { ...(await exportJWK(publicKey)), kid: 'test', alg: 'RS256', use: 'sig' };
    const server = createServer((_request, response) => {
      response.setHeader('content-type', 'application/json').end(JSON.stringify({ keys: [jwk] }));
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    return new TestIdentityProvider(server, privateKey, `http://127.0.0.1:${port}/certs`);
  }

  async token(overrides: TokenOverrides = {}): Promise<string> {
    const now = Math.floor(Date.now() / 1000);
    return new SignJWT({ realm_access: { roles: overrides.roles ?? [] } })
      .setProtectedHeader({ alg: 'RS256', kid: 'test' })
      .setSubject(overrides.sub ?? 'user-1')
      .setIssuer(overrides.issuer ?? ISSUER)
      .setAudience(overrides.audience ?? AUDIENCE)
      .setIssuedAt(now - 7200)
      .setExpirationTime(now + (overrides.expiresIn ?? 600))
      .sign(overrides.key ?? this.privateKey);
  }

  async stop(): Promise<void> {
    await new Promise((resolve) => this.server.close(resolve));
  }
}
