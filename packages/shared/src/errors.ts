import type { ZodType } from 'zod';

export class AppError extends Error {
  constructor(
    readonly statusCode: number,
    readonly code: string,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = 'AppError';
  }
}

/** Une dépendance (base, broker, fournisseur d'identité) ne répond pas : à réessayer. */
export class UnavailableError extends AppError {
  constructor(message = 'Service momentanément indisponible.', options?: { cause?: unknown }) {
    super(503, 'UNAVAILABLE', message);
    this.cause = options?.cause;
  }
}

/** Valide une entrée externe, ou répond 400 avec la liste des champs fautifs. */
export function parseInput<T>(schema: ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input);
  if (result.success) return result.data;
  throw new AppError(
    400,
    'VALIDATION_ERROR',
    'Requête invalide.',
    result.error.issues.map((issue) => ({ field: issue.path.join('.'), message: issue.message })),
  );
}
