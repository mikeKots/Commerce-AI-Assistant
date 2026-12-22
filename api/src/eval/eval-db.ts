// Eval loads truncate products: refuse anything but a *_eval database, so a
// wrong DATABASE_URL can never wipe dev, test or production data.
export function assertEvalDatabase(url: string): void {
  const name = new URL(url).pathname.slice(1);
  if (!name.endsWith('_eval')) {
    throw new Error(`eval: refusing database "${name}" (must end with _eval)`);
  }
}
