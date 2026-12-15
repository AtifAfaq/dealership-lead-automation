import type { Page } from 'playwright';
import type { AutomationContext, LinkInfo } from './context.js';
import { absoluteUrl, sameSite } from '../utils/url.js';
import { clean } from '../utils/text.js';

export interface ScoredLink {
  url: string;
  text: string;
  score: number;
  source: 'link' | 'sitemap' | 'common-path';
}

const POSITIVE_TEXT: Array<[RegExp, number]> = [
  [/\b(view|shop|search|browse|see) all new\b/i, 60],
  [/\ball new (inventory|vehicles|cars)\b/i, 55],
  [/\bnew (vehicle )?inventory\b/i, 55],
  [/\b(shop|search|browse) new\b/i, 45],
  [/\bnew (vehicles|cars|trucks|suvs|cars & trucks|cars and trucks)\b/i, 45],
  [/\bnew\b.*\bfor sale\b/i, 35],
  [/^new$/i, 25],
  [/\bnew [a-z-]+ (inventory|vehicles|models)\b/i, 30],
];

const NEGATIVE_TEXT: Array<[RegExp, number]> = [
  [/\b(used|pre-?owned|certified|cpo|second hand)\b/i, -80],
  [/\b(service|parts|finance|financing|lease|credit|trade|value your|sell (us )?your|schedule|appointment|career|about|contact|directions|hours|blog|review)\b/i, -40],
  [/\b(research|showroom|compare|model info|build (&|and) price|build your)\b/i, -20],
  [/\b(special|offer|incentive|deal)s?\b/i, -10],
  [/\b(commercial|fleet|wholesale|rental)\b/i, -15],
  [/\b(coming soon|in transit|on order|reserve)\b/i, -5],
];

const POSITIVE_URL: Array<[RegExp, number]> = [
  [/\/new-inventory\b/i, 45],
  [/\/(search)?new(\.aspx|\/|$)/i, 30],
  [/\/new-(vehicles|cars|trucks)\b/i, 40],
  [/\/inventory\/new\b/i, 40],
  [/\/searchnew/i, 45],
  [/[?&](type|condition|search_type|listingtype|stocktype|status)=new\b/i, 40],
  [/\/new\/[a-z-]*inventory/i, 25],
  [/\/new-[a-z-]+-for-sale/i, 25],
  [/\/(vehicles|cars)\/new\b/i, 30],
];

const NEGATIVE_URL: Array<[RegExp, number]> = [
  [/(used|pre-?owned|certified|cpo)/i, -80],
  [/\/(service|parts|finance|financing|credit|trade|value|schedule|careers?|about|contact|blog|specials?)\b/i, -40],
  [/\.(pdf|jpg|png)(\?|$)/i, -100],
  [/\/(model-research|showroom|research|compare)/i, -20],
  [/(tel:|mailto:|javascript:)/i, -100],
];

/** Scores how likely a link points to the new-vehicle inventory listing. Pure function, unit-tested. */
export function scoreInventoryLink(link: Pick<LinkInfo, 'href' | 'text' | 'ariaLabel' | 'title' | 'inNav'>): number {
  const label = clean(`${link.text} ${link.ariaLabel} ${link.title}`).slice(0, 120);
  let path = link.href;
  try {
    const u = new URL(link.href);
    path = `${u.pathname}${u.search}`;
  } catch {
    /* keep raw */
  }
  let score = 0;
  for (const [re, pts] of POSITIVE_TEXT) if (re.test(label)) score += pts;
  for (const [re, pts] of NEGATIVE_TEXT) if (re.test(label)) score += pts;
  for (const [re, pts] of POSITIVE_URL) if (re.test(path)) score += pts;
  for (const [re, pts] of NEGATIVE_URL) if (re.test(path)) score += pts;
  if (link.inNav && score > 0) score += 5;
  // A label much longer than a menu item is usually a promo card, not navigation.
  if (label.length > 80) score -= 10;
  return score;
}

/** Collects every anchor on the page (including hidden menu items) with its visible text. */
export async function collectLinks(page: Page): Promise<LinkInfo[]> {
  const links = await page
    .evaluate(() =>
      Array.from(document.querySelectorAll('a[href]')).map((a) => {
        const el = a as HTMLAnchorElement;
        return {
          href: el.href,
          text: (el.innerText || el.textContent || '').trim(),
          ariaLabel: el.getAttribute('aria-label') ?? '',
          title: el.getAttribute('title') ?? '',
          inNav: !!el.closest('nav, header, [role="navigation"], [class*="menu" i], [class*="nav" i]'),
        };
      }),
    )
    .catch(() => [] as LinkInfo[]);
  return links;
}

/**
 * Generic URL paths used by the major dealer website platforms (Dealer.com,
 * DealerInspire, DealerOn, Dealer eProcess, Sincro, etc.). These are platform
 * conventions, not dealer-specific URLs, and are only tried as a last resort.
 */
export const COMMON_NEW_INVENTORY_PATHS = [
  '/new-inventory/index.htm',
  '/new-vehicles/',
  '/searchnew.aspx',
  '/inventory/new',
  '/new-inventory',
  '/search/new/',
  '/new-cars-for-sale',
  '/inventory?type=new',
];

const LOCATION_LINK = /(visit (this|our)? ?(location|website|site|store|dealership)|shop (this|our) (location|store|inventory)|view (location|website|inventory)|go to (site|website))/i;

/**
 * Dealer-group landing pages have no inventory of their own and link out to
 * each location's website. Returns the first such location link, if any.
 */
export async function findGroupLocationLink(page: Page): Promise<string | null> {
  const base = page.url();
  const links = await collectLinks(page);
  const external = links
    .map((l) => ({ ...l, url: absoluteUrl(l.href, base) }))
    .filter((l): l is LinkInfo & { url: string } => !!l.url && !sameSite(l.url, base));
  const labelled = external.find((l) => LOCATION_LINK.test(`${l.text} ${l.ariaLabel} ${l.title}`));
  if (labelled) return labelled.url;
  // A tiny homepage whose only real outbound links are other dealer sites.
  if (links.length <= 25) {
    const dealerLike = external.find((l) => /(ford|toyota|honda|chevy|chevrolet|nissan|hyundai|kia|lexus|bmw|mazda|subaru|jeep|dodge|ram|gmc|buick|cadillac|volkswagen|vw|audi|mercedes|acura|infiniti|volvo|motors|auto)/i.test(new URL(l.url).hostname));
    if (dealerLike) return dealerLike.url;
  }
  return null;
}

/** Ranks inventory candidates from the homepage links, then sitemap entries, then platform conventions. */
export async function discoverInventoryCandidates(ctx: AutomationContext): Promise<ScoredLink[]> {
  const { page } = ctx;
  const base = page.url();
  const seen = new Map<string, ScoredLink>();

  const links = await collectLinks(page);
  ctx.log(`Found ${links.length} links on homepage`);
  for (const link of links) {
    const url = absoluteUrl(link.href, base);
    if (!url || !sameSite(url, base)) continue;
    const score = scoreInventoryLink({ ...link, href: url });
    if (score < 30) continue;
    const existing = seen.get(url);
    if (!existing || existing.score < score) {
      seen.set(url, { url, text: clean(link.text).slice(0, 80), score, source: 'link' });
    }
  }

  let ranked = [...seen.values()].sort((a, b) => b.score - a.score);
  if (ranked.length === 0) {
    ctx.log('No inventory link scored high enough on the homepage; checking sitemap.xml', 'warn');
    ranked = await candidatesFromSitemap(ctx, base);
  }
  const origin = new URL(base).origin;
  const fallbacks: ScoredLink[] = COMMON_NEW_INVENTORY_PATHS.map((p) => ({
    url: `${origin}${p}`,
    text: 'platform convention',
    score: 1,
    source: 'common-path' as const,
  })).filter((c) => !ranked.some((r) => r.url === c.url));
  return [...ranked, ...fallbacks];
}

async function candidatesFromSitemap(ctx: AutomationContext, base: string): Promise<ScoredLink[]> {
  const origin = new URL(base).origin;
  try {
    const response = await ctx.page.request.get(`${origin}/sitemap.xml`, { timeout: 15_000 });
    if (!response.ok()) return [];
    const xml = await response.text();
    const urls = [...xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/gi)].map((m) => m[1]!).slice(0, 5000);
    return urls
      .filter((u) => sameSite(u, base))
      .map((u) => ({ url: u, text: 'sitemap', score: scoreInventoryLink({ href: u, text: '', ariaLabel: '', title: '', inNav: false }), source: 'sitemap' as const }))
      .filter((c) => c.score >= 30)
      .sort((a, b) => b.score - a.score || a.url.length - b.url.length)
      .slice(0, 5);
  } catch (error) {
    ctx.log(`Sitemap lookup failed: ${(error as Error).message}`, 'warn');
    return [];
  }
}
