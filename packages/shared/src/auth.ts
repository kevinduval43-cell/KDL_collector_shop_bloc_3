import type { FastifyReply, FastifyRequest } from 'fastify';
import { createRemoteJWKSet, errors, jwtVerify, type JWTVerifyGetKey } from 'jose';
import { z } from 'zod';
import { AppError, UnavailableError } from './errors.js';

export const ROLES = ['buyer', 'seller', 'admin'] as const;
export type Role = (typeof ROLES)[number];

export interface User {
  id: string;
  roles: string[];
}

declare module 'fastify' {
  interface FastifyRequest {
    user: User | null;
  }
}

const claimsSchema = z.object({
  sub: z.string().min(1).max(255),
  realm_access: z.object({ roles: z.array(z.string()) }).optional(),
});

export type TokenVerifier = (token: string) => Promise<User>;

export interface TokenOptions {
  issuer: string;
  audience: string;
  keys: JWTVerifyGetKey;
}

export function remoteKeys(url: string): JWTVerifyGetKey {
  return createRemoteJWKSet(new URL(url), { timeoutDuration: 5000, cooldownDuration: 10_000 });
}

/** Erreurs dues au jeton lui-même. Les autres viennent du fournisseur d'identité. */
const TOKEN_ERRORS = [
  errors.JWTExpired,
  errors.JWTClaimValidationFailed,
  errors.JWTInvalid,
  errors.JWSInvalid,
  errors.JWSSignatureVerificationFailed,
  errors.JOSEAlgNotAllowed,
  errors.JOSENotSupported,
  errors.JWKSNoMatchingKey,
  errors.JWKSMultipleMatchingKeys,
];

export function createTokenVerifier({ issuer, audience, keys }: TokenOptions): TokenVerifier {
  return async (token) => {
    try {
      const { payload } = await jwtVerify(token, keys, {
        issuer,
        audience,
        algorithms: ['RS256'],
        requiredClaims: ['sub', 'exp'],
        clockTolerance: 5,
      });
      const claims = claimsSchema.parse(payload);
      return { id: claims.sub, roles: claims.realm_access?.roles ?? [] };
    } catch (error) {
      if (error instanceof z.ZodError || TOKEN_ERRORS.some((type) => error instanceof type)) {
        throw new AppError(401, 'UNAUTHENTICATED', 'Jeton invalide ou expiré.');
      }
      throw new UnavailableError("Le service d'identité ne répond pas.", { cause: error });
    }
  };
}

/** Gardes Fastify, exécutées avant la lecture du corps de la requête. */
export function createGuards(verify: TokenVerifier) {
  const authenticate = async (request: FastifyRequest): Promise<void> => {
    const header = request.headers.authorization;
    if (header === undefined) return;
    const token = /^Bearer ([\w.~+/=-]+)$/i.exec(header)?.[1];
    if (!token) throw new AppError(401, 'UNAUTHENTICATED', 'Jeton invalide ou expiré.');
    request.user = await verify(token);
  };
  return {
    /** Identité facultative : un jeton présent doit tout de même être valide. */
    optional: authenticate,
    require:
      (role?: Role) =>
      async (request: FastifyRequest, _reply: FastifyReply): Promise<void> => {
        await authenticate(request);
        if (!request.user) throw new AppError(401, 'UNAUTHENTICATED', 'Connexion requise.');
        if (role && !request.user.roles.includes(role)) {
          throw new AppError(403, 'FORBIDDEN', "Votre compte n'a pas le rôle nécessaire.");
        }
      },
  };
}

export type Guards = ReturnType<typeof createGuards>;

export function currentUser(request: FastifyRequest): User {
  if (!request.user) throw new AppError(401, 'UNAUTHENTICATED', 'Connexion requise.');
  return request.user;
}
