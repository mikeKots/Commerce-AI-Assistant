export function isUniqueViolation(err: unknown): boolean {
  let e: unknown = err;
  while (e instanceof Error) {
    if ((e as Error & { code?: string }).code === '23505') return true;
    e = e.cause;
  }
  return false;
}
