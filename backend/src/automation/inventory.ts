import type { Page } from 'playwright';
import type { VehicleSummary } from '../types/index.js';
import type { AutomationContext } from './context.js';
import { absoluteUrl, sameSite } from '../utils/url.js';
import { clean, extractVin, sleep } from '../utils/text.js';

export interface RawListingLink {
  href: string;
  text: string;
  cardText: string;
}

export interface VehicleCandidate extends VehicleSummary {
  score: number;
}

const DETAIL_URL = /(vehicle-?details?|\/vdp\b|\/detail(s)?(\.aspx|\.htm|\/)|\/inventory\/(new-)?(19|20)\d\d-|\/new-[a-z-]*(19|20)\d\d-|\/new\/[^/]+\/(19|20)\d\d-|\/auto\/|\/vehicle\/|\/(19|20)\d\d-[a-z]+-[a-z0-9-]+\.htm)/i;
const NOT_DETAIL = /(compare|print|window-?sticker|carfax|autocheck|brochure|\/specials?\b|credit|finance|trade|schedule|javascript:|mailto:|tel:)/i;
const USED = /\b(used|pre-?owned|certified|cpo)\b/i;
const YEAR_MAKE = /\b(19[89]\d|20[0-4]\d)\s+[A-Z][A-Za-z-]+(\s+[A-Za-z0-9-]+){0,6}/;

/** Scores how likely a link on an inventory page opens one new vehicle's details. Pure function. */
export function scoreListingLink(link: RawListingLink): number {
  let path = link.href;
  try {
    const u = new URL(link.href);
    path = `${u.pathname}${u.search}`;
  } catch {
    /* keep raw */
  }
  if (NOT_DETAIL.test(path)) return -100;
  let score = 0;
  if (extractVin(path)) score += 50;
  if (DETAIL_URL.test(path)) score += 35;
  if (/(19|20)\d\d/.test(path)) score += 5;
  if (YEAR_MAKE.test(link.text)) score += 15;
  else if (YEAR_MAKE.test(link.cardText)) score += 8;
  if (/\bnew\b/i.test(path) || /^\s*new\b/i.test(link.cardText)) score += 5;
  if (USED.test(path) || USED.test(link.text) || /^\s*(used|pre-?owned|certified)\b/i.test(link.cardText)) score -= 70;
  // Filter links on an inventory page (e.g. ?model=Camry) are not vehicles.
  if (/[?&](model|make|year|body|trim|page|sort)=/i.test(path) && !extractVin(path)) score -= 30;
  return score;
}

export function titleFromCard(link: RawListingLink): string {
  for (const source of [link.text, ...link.cardText.split('\n')]) {
    const match = clean(source).match(/((new|certified|used)\s+)?(19[89]\d|20[0-4]\d)\s+[A-Z][\w-]+(\s+[\w.-]+){0,8}/);
    if (match) return match[0].slice(0, 100);
  }
  try {
    const slug = new URL(link.href).pathname.split('/').filter(Boolean).pop() ?? '';
    return clean(slug.replace(/\.(htm|html|aspx)$/i, '').replace(/[-_]+/g, ' ')).slice(0, 100) || 'Vehicle';
  } catch {
    return clean(link.text) || 'Vehicle';
  }
}

async function collectListingLinks(page: Page): Promise<RawListingLink[]> {
  return page
    .evaluate(() => {
      const out: Array<{ href: string; text: string; cardText: string }> = [];
      document.querySelectorAll('a[href]').forEach((a) => {
        const el = a as HTMLAnchorElement;
        let card: HTMLElement | null = el;
        // Walk up to the vehicle card: the first ancestor with a reasonable amount of text.
        for (let i = 0; i < 8 && card; i++) {
          const len = (card.innerText || '').length;
          if (len > 60 && len < 2000) break;
          card = card.parentElement;
        }
        out.push({
          href: el.href,
          text: (el.innerText || el.getAttribute('aria-label') || el.title || '').trim().slice(0, 200),
          cardText: (card?.innerText || '').slice(0, 1500),
        });
      });
      return out;
    })
    .catch(() => []);
}

/**
 * Finds new-vehicle detail links on an inventory page. Listings are often
 * rendered by JavaScript and lazy-loaded, so this scrolls and waits.
 */
export async function findVehicleCandidates(ctx: AutomationContext, maxWaitMs = 20_000): Promise<VehicleCandidate[]> {
  const { page } = ctx;
  const deadline = Date.now() + maxWaitMs;
  let best: VehicleCandidate[] = [];
  let round = 0;
  while (Date.now() < deadline) {
    ctx.checkpoint();
    const raw = await collectListingLinks(page);
    best = rankCandidates(raw, page.url());
    if (best.length >= 3 || (best.length > 0 && round >= 2)) break;
    round++;
    await page.mouse.wheel(0, 1400).catch(() => undefined);
    await sleep(1500);
  }
  return best;
}

export function rankCandidates(raw: RawListingLink[], pageUrl: string): VehicleCandidate[] {
  const byUrl = new Map<string, VehicleCandidate>();
  for (const link of raw) {
    const url = absoluteUrl(link.href, pageUrl);
    if (!url || !sameSite(url, pageUrl) || url === pageUrl) continue;
    const score = scoreListingLink({ ...link, href: url });
    if (score < 40) continue;
    const existing = byUrl.get(url);
    const candidate: VehicleCandidate = {
      url,
      title: titleFromCard({ ...link, href: url }),
      vin: extractVin(url) ?? extractVin(link.cardText),
      price: link.cardText.match(/\$\s?\d{1,3}(,\d{3})+/)?.[0],
      condition: 'New',
      score,
    };
    if (!existing || existing.score < score) byUrl.set(url, candidate);
  }
  return [...byUrl.values()].sort((a, b) => b.score - a.score);
}
