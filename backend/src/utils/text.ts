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

/**
 * Picks the vehicle price from page text: a labelled price (MSRP, price, sale
 * price) first, otherwise the largest dollar amount that looks like a car price.
 * Small amounts such as discounts or rebates are ignored.
 */
export function pickPrice(text: string): string | undefined {
  const labelled = text.match(/(?:msrp|price|sale price|our price|internet price|selling price)[^$\n]{0,30}(\$\s?\d{1,3}(?:,\d{3})+)/i)?.[1];
  const amount = (s: string) => Number(s.replace(/[^\d]/g, ''));
  if (labelled && amount(labelled) >= 5000) return labelled.replace(/\s/g, '');
  const all = (text.match(/\$\s?\d{1,3}(?:,\d{3})+/g) ?? []).filter((p) => amount(p) >= 5000);
  if (!all.length) return undefined;
  return all.sort((a, b) => amount(b) - amount(a))[0]!.replace(/\s/g, '');
}
