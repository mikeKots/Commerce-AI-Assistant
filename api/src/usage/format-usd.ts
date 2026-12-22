// Exact, from integer nano-USD: one query costs ~600, rounding would show 0.
export function formatUsd(nano: number): string {
  const fraction = String(nano % 1e9).padStart(9, '0');
  return `${Math.floor(nano / 1e9)}.${fraction}`;
}
