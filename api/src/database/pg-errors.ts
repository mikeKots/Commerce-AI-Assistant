// Names follow the PostgreSQL docs, Appendix A "Error Codes".
export const PG_ERROR = {
  uniqueViolation: '23505',
  checkViolation: '23514',
} as const;

export type PgErrorCode = (typeof PG_ERROR)[keyof typeof PG_ERROR];

type PgError = Error & { code?: string; constraint?: string };

/**
 * Walks `err` and its `cause` chain (drizzle wraps the driver error).
 * Returns the violated constraint name if an error with `code` is found,
 * '' if found but the driver gave no name, null if not found.
 */
export function violatedConstraint(
  err: unknown,
  code: PgErrorCode,
): string | null {
  let e: unknown = err;
  while (e instanceof Error) {
    const pg = e as PgError;
    if (pg.code === code) return pg.constraint ?? '';
    e = e.cause;
  }
  return null;
}
