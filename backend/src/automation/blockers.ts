import type { Frame, Page, Response } from 'playwright';
import type { Blocker } from '../types/index.js';
import { clean, truncate } from '../utils/text.js';

/** Page-level bot walls (whole page replaced by a challenge or denial). */
const BOT_WALL_PATTERNS: Array<{ pattern: RegExp; kind: Blocker['kind']; label: string }> = [
  { pattern: /checking (if the site connection is secure|your browser)|just a moment\.\.\.|verify you are human|needs to review the security of your connection/i, kind: 'BOT_PROTECTION', label: 'Cloudflare-style browser challenge' },
  { pattern: /press (&|and) hold|human verification|are you a robot|please verify you are a human/i, kind: 'BOT_PROTECTION', label: 'Human verification challenge' },
  { pattern: /request unsuccessful\. incapsula|incapsula incident id|_incapsula_resource/i, kind: 'BOT_PROTECTION', label: 'Imperva/Incapsula bot protection' },
  { pattern: /access denied.{0,80}(you don't have permission|reference #)|errors\.edgesuite\.net/i, kind: 'ACCESS_DENIED', label: 'Akamai access denied' },
  { pattern: /sorry, you have been blocked|you are unable to access/i, kind: 'ACCESS_DENIED', label: 'Site blocked this browser' },
];

const CHALLENGE_FRAME_URL = /(captcha-delivery\.com|challenges\.cloudflare\.com\/cdn-cgi\/challenge-platform\/h\/[a-z]\/orchestrate|geo\.captcha-delivery|hcaptcha\.com\/captcha\/v1\/[^/]+\/static\/hcaptcha\.html#frame=challenge|recaptcha\/(api2|enterprise)\/bframe)/i;

/** Checks the current page for a bot wall that prevents automation entirely. */
export async function detectPageBlocker(page: Page, response?: Response | null): Promise<Blocker | null> {
  const url = page.url();
  const status = response?.status();
  let title = '';
  let text = '';
  try {
    title = await page.title();
    text = clean(await page.locator('body').innerText({ timeout: 3000 })).slice(0, 4000);
  } catch {
    /* ignore: an empty page is handled below */
  }
  const haystack = `${title}\n${text}`;
  for (const { pattern, kind, label } of BOT_WALL_PATTERNS) {
    if (pattern.test(haystack)) return { kind, detail: `${label}: "${truncate(title || text, 140)}"`, url };
  }
  const visibleChallenge = await findVisibleChallengeFrame(page);
  if (visibleChallenge && text.length < 600) {
    return { kind: 'CAPTCHA', detail: `CAPTCHA challenge shown before content loaded (${visibleChallenge})`, url };
  }
  if (status === 403 || status === 429 || status === 451) {
    return { kind: 'ACCESS_DENIED', detail: `Server answered HTTP ${status} ("${truncate(title || text, 120)}")`, url };
  }
  return null;
}

/**
 * Some protection pages ("Just a moment...") are automatic browser checks that
 * a normal browser passes by itself after a few seconds. Waiting for them is
 * not a bypass: nothing is solved or spoofed. If the page is still a challenge
 * after the wait, it is reported as a blocker.
 */
export async function detectBlockerAfterWait(page: Page, response?: Response | null, waitMs = 15_000): Promise<Blocker | null> {
  let blocker = await detectPageBlocker(page, response);
  const deadline = Date.now() + waitMs;
  while (blocker?.kind === 'BOT_PROTECTION' && Date.now() < deadline) {
    await page.waitForTimeout(1500).catch(() => undefined);
    await page.waitForLoadState('domcontentloaded', { timeout: 3000 }).catch(() => undefined);
    blocker = await detectPageBlocker(page, null);
  }
  return blocker;
}

/** Returns a description of a visible interactive CAPTCHA challenge frame, if any. */
export async function findVisibleChallengeFrame(page: Page): Promise<string | null> {
  for (const frame of page.frames()) {
    if (!CHALLENGE_FRAME_URL.test(frame.url())) continue;
    if (await isFrameVisible(frame)) return new URL(frame.url()).hostname;
  }
  return null;
}

/**
 * Detects an interactive CAPTCHA widget (reCAPTCHA v2 checkbox, hCaptcha,
 * Turnstile) that a human must solve inside a form. Invisible reCAPTCHA v3
 * badges are not blockers by themselves and are ignored here.
 */
export async function findInteractiveCaptcha(page: Page, scope?: Frame): Promise<string | null> {
  const frames = scope ? [scope, ...scope.childFrames()] : page.frames();
  for (const frame of frames) {
    const url = frame.url();
    const isCheckbox =
      /recaptcha\/(api2|enterprise)\/anchor/.test(url) && !/size=invisible/.test(url);
    const isHcaptcha = /hcaptcha\.com\/captcha\/.*frame=checkbox/.test(url);
    const isTurnstile = /challenges\.cloudflare\.com\/.*turnstile/.test(url);
    if ((isCheckbox || isHcaptcha || isTurnstile) && (await isFrameVisible(frame))) {
      return isCheckbox ? 'reCAPTCHA checkbox' : isHcaptcha ? 'hCaptcha' : 'Cloudflare Turnstile';
    }
  }
  return null;
}

async function isFrameVisible(frame: Frame): Promise<boolean> {
  try {
    const element = await frame.frameElement();
    const box = await element.boundingBox();
    if (!box || box.width < 30 || box.height < 30) return false;
    return await element.isVisible();
  } catch {
    return false;
  }
}
