/** Collapses whitespace and trims. */
export function clean(text: string | null | undefined): string {
  return (text ?? '').replace(/\s+/g, ' ').trim();
}

export function truncate(text: string, max = 200): string {
  const t = clean(text);
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Matches a 17 character VIN (no I, O or Q). */
export const VIN_PATTERN = /\b[A-HJ-NPR-Z0-9]{17}\b/;

export function extractVin(text: string): string | undefined {
  const upper = text.toUpperCase();
  const all = upper.match(new RegExp(VIN_PATTERN.source, 'g')) ?? [];
  // A real VIN contains both letters and digits.
  return all.find((v) => /\d/.test(v) && /[A-Z]/.test(v));
}
