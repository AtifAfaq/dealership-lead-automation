import type { Page } from 'playwright';
import { clean } from '../utils/text.js';

export interface DealerInfo {
  name?: string;
  zip?: string;
}

const US_ZIP_WITH_STATE = /\b(?:A[LKZR]|C[AOT]|D[EC]|FL|GA|HI|I[DLNA]|K[SY]|LA|M[EDAINSOT]|N[EVHJMYCD]|O[HKR]|PA|RI|S[CD]|T[NX]|UT|V[TA]|W[AVIY])\.?,?\s+(\d{5})(?:-\d{4})?\b/g;

/**
 * Reads the dealer's public name and ZIP code from structured data (JSON-LD,
 * microdata) and falls back to address text such as "Houston, TX 77074".
 */
export async function extractDealerInfo(page: Page): Promise<DealerInfo> {
  const raw = await page
    .evaluate(() => {
      const ld: string[] = [];
      document.querySelectorAll('script[type="application/ld+json"]').forEach((s) => ld.push(s.textContent ?? ''));
      const micro = Array.from(document.querySelectorAll('[itemprop="postalCode"]')).map((e) => e.textContent ?? '');
      const footer = Array.from(document.querySelectorAll('footer, [class*="footer" i], address, [class*="address" i]'))
        .map((e) => (e as HTMLElement).innerText ?? '')
        .join('\n');
      return {
        ld,
        micro,
        footer,
        body: document.body?.innerText ?? '',
        ogSite: document.querySelector('meta[property="og:site_name"]')?.getAttribute('content') ?? '',
        title: document.title,
      };
    })
    .catch(() => null);
  if (!raw) return {};

  const info: DealerInfo = {};
  for (const block of raw.ld) {
    try {
      const parsed = JSON.parse(block) as unknown;
      walkJsonLd(parsed, info);
    } catch {
      /* malformed JSON-LD is common: ignore */
    }
    if (info.zip && info.name) break;
  }
  if (!info.zip) {
    const micro = raw.micro.map((z) => clean(z).match(/\d{5}/)?.[0]).find(Boolean);
    if (micro) info.zip = micro;
  }
  if (!info.zip) info.zip = mostCommonZip(raw.footer) ?? mostCommonZip(raw.body);
  if (!info.name) info.name = clean(raw.ogSite) || clean(raw.title).split(/[|\-–]/)[0]?.trim() || undefined;
  return info;
}

function walkJsonLd(node: unknown, info: DealerInfo): void {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    node.forEach((n) => walkJsonLd(n, info));
    return;
  }
  const obj = node as Record<string, unknown>;
  const type = String(obj['@type'] ?? '');
  const isDealer = /AutoDealer|AutomotiveBusiness|LocalBusiness|Organization|CarDealer|Store/i.test(type);
  const address = obj['address'] as Record<string, unknown> | Array<Record<string, unknown>> | undefined;
  const addr = Array.isArray(address) ? address[0] : address;
  if (isDealer) {
    if (!info.name && typeof obj['name'] === 'string') info.name = clean(obj['name']);
    const postal = addr && typeof addr === 'object' ? addr['postalCode'] : undefined;
    if (!info.zip && postal) {
      const zip = String(postal).match(/\d{5}/)?.[0];
      if (zip) info.zip = zip;
    }
  }
  if (obj['@graph']) walkJsonLd(obj['@graph'], info);
  for (const value of Object.values(obj)) if (value && typeof value === 'object') walkJsonLd(value, info);
}

export function mostCommonZip(text: string): string | undefined {
  const counts = new Map<string, number>();
  for (const match of text.matchAll(US_ZIP_WITH_STATE)) {
    const zip = match[1]!;
    counts.set(zip, (counts.get(zip) ?? 0) + 1);
  }
  let best: string | undefined;
  let bestCount = 0;
  for (const [zip, count] of counts) {
    if (count > bestCount) {
      best = zip;
      bestCount = count;
    }
  }
  return best;
}
