import type { VehicleSummary } from '../types/index.js';
import type { AutomationContext } from './context.js';
import { gotoWithRetry } from './browser.js';
import { detectPageBlocker } from './blockers.js';
import { BlockedError } from '../utils/errors.js';
import { clean, extractVin } from '../utils/text.js';

export interface VehicleDetails extends VehicleSummary {
  looksLikeDetailsPage: boolean;
  isUsed: boolean;
}

/** Opens a vehicle details page (VDP) and reads what it shows about the vehicle. */
export async function openVehicleDetails(ctx: AutomationContext, candidate: VehicleSummary): Promise<VehicleDetails> {
  const response = await gotoWithRetry(ctx.page, candidate.url);
  const blocker = await detectPageBlocker(ctx.page, response);
  if (blocker) throw new BlockedError(blocker.kind, blocker.detail, blocker.url);
  return inspectVehicleDetails(ctx, candidate);
}

export async function inspectVehicleDetails(ctx: AutomationContext, candidate: VehicleSummary): Promise<VehicleDetails> {
  const info = await ctx.page
    .evaluate(() => ({
      h1: (document.querySelector('h1') as HTMLElement | null)?.innerText ?? '',
      title: document.title,
      text: (document.body?.innerText ?? '').slice(0, 20000),
    }))
    .catch(() => ({ h1: '', title: '', text: '' }));
  const text = info.text;
  const vin = extractVin(ctx.page.url()) ?? text.match(/VIN[:#\s]*([A-HJ-NPR-Z0-9]{17})/i)?.[1] ?? candidate.vin;
  const stock = text.match(/Stock\s*(?:#|No\.?|Number)?\s*:?\s*([A-Z0-9-]{3,15})/i)?.[1];
  const price = text.match(/\$\s?\d{1,3}(,\d{3})+/)?.[0] ?? candidate.price;
  const title = clean(info.h1) || candidate.title || clean(info.title);
  const looksLikeDetailsPage = Boolean(vin) || /(19|20)\d\d\s+[A-Z]/.test(title);
  const isUsed = /^\s*(used|pre-?owned|certified)\b/i.test(title);
  return {
    url: ctx.page.url(),
    title: title.slice(0, 120),
    vin,
    stockNumber: stock,
    price,
    condition: isUsed ? 'Used' : 'New',
    looksLikeDetailsPage,
    isUsed,
  };
}
