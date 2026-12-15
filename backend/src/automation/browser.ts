import { chromium, type Browser, type BrowserContext, type Page, type Response } from 'playwright';
import { config } from '../config/index.js';
import { createLogger } from '../utils/logger.js';
import { errorMessage, isBrowserCrash, isTimeout } from '../utils/errors.js';
import { sleep } from '../utils/text.js';

const log = createLogger('browser');

/** Requests to these hosts are never needed for the workflow and are blocked to save resources. */
const BLOCKED_TRACKER_HOSTS = [
  'doubleclick.net',
  'google-analytics.com',
  'googletagmanager.com',
  'facebook.net',
  'connect.facebook.com',
  'hotjar.com',
  'bing.com/bat',
  'adsrvr.org',
  'clarity.ms',
];

/**
 * Owns the single shared Chromium process. Each job gets its own isolated
 * BrowserContext which is always closed when the job finishes.
 */
class BrowserManager {
  private browser: Browser | null = null;
  private launching: Promise<Browser> | null = null;

  async getBrowser(): Promise<Browser> {
    if (this.browser?.isConnected()) return this.browser;
    if (this.launching) return this.launching;
    this.launching = chromium
      .launch({
        headless: config.browser.headless,
        executablePath: config.browser.executablePath,
        args: [
          '--disable-dev-shm-usage',
          '--no-sandbox',
          '--disable-gpu',
          '--disable-blink-features=AutomationControlled',
        ],
      })
      .then((browser) => {
        log.info(`Chromium ${browser.version()} launched`);
        browser.on('disconnected', () => {
          log.warn('Chromium disconnected (crash or shutdown)');
          if (this.browser === browser) this.browser = null;
        });
        this.browser = browser;
        return browser;
      })
      .finally(() => {
        this.launching = null;
      });
    return this.launching;
  }

  async newContext(): Promise<BrowserContext> {
    let browser = await this.getBrowser();
    let context: BrowserContext;
    try {
      context = await browser.newContext(contextOptions());
    } catch (error) {
      // The shared browser may have crashed between jobs: relaunch once.
      if (!isBrowserCrash(error)) throw error;
      this.browser = null;
      browser = await this.getBrowser();
      context = await browser.newContext(contextOptions());
    }
    context.setDefaultNavigationTimeout(config.browser.navigationTimeoutMs);
    context.setDefaultTimeout(config.browser.actionTimeoutMs);
    // tsx/esbuild may wrap functions passed to page.evaluate with __name(); make it a no-op in the page.
    await context.addInitScript('globalThis.__name = globalThis.__name || ((f) => f);');
    await context.route('**/*', (route) => {
      const request = route.request();
      const url = request.url();
      const type = request.resourceType();
      if (BLOCKED_TRACKER_HOSTS.some((host) => url.includes(host))) return route.abort();
      if (config.browser.blockHeavyResources && ['image', 'media', 'font'].includes(type)) return route.abort();
      return route.continue();
    });
    return context;
  }

  async close(): Promise<void> {
    const browser = this.browser;
    this.browser = null;
    if (browser) await browser.close().catch(() => undefined);
  }
}

function contextOptions() {
  return {
    viewport: config.browser.viewport,
    locale: config.browser.locale,
    timezoneId: config.browser.timezoneId,
    userAgent:
      config.browser.userAgent ??
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36',
    ignoreHTTPSErrors: false,
    javaScriptEnabled: true,
  };
}

export const browserManager = new BrowserManager();

const TRANSIENT_NAVIGATION = /net::ERR_(CONNECTION_RESET|CONNECTION_CLOSED|TIMED_OUT|NETWORK_CHANGED|EMPTY_RESPONSE|HTTP2_PROTOCOL_ERROR|CONNECTION_REFUSED)|Timeout \d+ms exceeded/i;

/**
 * Navigates with retries for transient network failures only. Navigation is a
 * read-only GET, so retrying it is always safe (unlike form submission).
 */
export async function gotoWithRetry(page: Page, url: string): Promise<Response | null> {
  const attempts = Math.max(1, config.browser.navigationRetries + 1);
  let lastError: unknown;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      const response = await page.goto(url, { waitUntil: 'domcontentloaded' });
      await settle(page);
      return response;
    } catch (error) {
      lastError = error;
      if (isBrowserCrash(error)) throw error;
      const transient = TRANSIENT_NAVIGATION.test(errorMessage(error));
      // A timeout after DOMContentLoaded often still leaves a usable page.
      if (isTimeout(error) && page.url().startsWith('http') && page.url() !== 'about:blank') {
        log.warn(`Navigation to ${url} timed out but a document loaded; continuing`);
        return null;
      }
      if (!transient || attempt === attempts) break;
      log.warn(`Transient navigation failure (attempt ${attempt}/${attempts}): ${errorMessage(error)}`);
      await sleep(1500 * attempt);
    }
  }
  throw lastError;
}

/** Waits for client-side rendering to calm down without failing if the network never goes idle. */
export async function settle(page: Page, idleMs = 6000): Promise<void> {
  await page.waitForLoadState('load', { timeout: 15_000 }).catch(() => undefined);
  await page.waitForLoadState('networkidle', { timeout: idleMs }).catch(() => undefined);
}

/**
 * Closes cookie banners, chat invitations and promo pop-ups that cover the page.
 * Only clicks buttons whose text clearly means "dismiss" or "accept cookies".
 */
export async function dismissOverlays(page: Page): Promise<number> {
  const patterns = [
    /^(accept( all)?( cookies)?|i accept|agree|i agree|got it|ok|okay|allow all|continue)$/i,
    /^(close|dismiss|no,? thanks|no thank you|not now|maybe later|×|x|✕)$/i,
  ];
  let closed = 0;
  for (const frame of page.frames().slice(0, 1)) {
    const candidates = frame.locator(
      '[role="dialog"] button, [aria-modal="true"] button, [class*="cookie" i] button, [id*="cookie" i] button, [class*="consent" i] button, [class*="modal" i] button, [class*="popup" i] button, button[aria-label*="close" i], [class*="close" i][role="button"]',
    );
    const count = Math.min(await candidates.count().catch(() => 0), 40);
    for (let i = 0; i < count; i++) {
      const el = candidates.nth(i);
      try {
        if (!(await el.isVisible())) continue;
        const label = ((await el.getAttribute('aria-label')) ?? (await el.innerText()) ?? '').trim();
        if (!patterns.some((p) => p.test(label)) && !/close|dismiss/i.test(label)) continue;
        await el.click({ timeout: 2000 });
        closed++;
        await sleep(300);
      } catch {
        /* overlay disappeared or is not clickable: ignore */
      }
    }
  }
  return closed;
}
