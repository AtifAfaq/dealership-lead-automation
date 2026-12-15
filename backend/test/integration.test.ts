/**
 * End-to-end runs of the real automation against local fixture sites.
 * Requires a Chromium binary (Playwright's, or BROWSER_EXECUTABLE_PATH).
 * Set SKIP_BROWSER_TESTS=1 to skip.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import os from 'node:os';
import path from 'node:path';
import { mkdtempSync } from 'node:fs';
import { startFixture, type FixtureSite, type Variant } from './fixtures/dealer-site.js';

process.env['DATA_DIR'] = mkdtempSync(path.join(os.tmpdir(), 'dla-test-'));
process.env['ALLOW_PRIVATE_HOSTS'] = 'true';
process.env['CONFIRMATION_TIMEOUT_MS'] = '6000';
process.env['NAVIGATION_RETRIES'] = '0';

const skip = process.env['SKIP_BROWSER_TESTS'] === '1';

type Service = typeof import('../src/services/automation-service.js')['automationService'];
let service: Service;
let closeBrowser: () => Promise<void>;
const sites: FixtureSite[] = [];

async function runJob(variant: Variant, dryRun = false) {
  const site = await startFixture(variant);
  sites.push(site);
  const job = service.start(site.url, dryRun);
  while (!job.finishedAt) await new Promise((r) => setTimeout(r, 250));
  return { job, site };
}

describe.skipIf(skip)('automation against fixture dealer sites', () => {
  beforeAll(async () => {
    ({ automationService: service } = await import('../src/services/automation-service.js'));
    const browser = await import('../src/automation/browser.js');
    closeBrowser = () => browser.browserManager.close();
    await service.init();
  });

  afterAll(async () => {
    await closeBrowser?.();
    await Promise.all(sites.map((s) => s.close()));
  });

  it('reports SUCCESS only with an explicit thank-you after a modal form submit', async () => {
    const { job, site } = await runJob('modal-success');
    expect(job.logs.map((l) => l.message).join('\n')).toBeTruthy();
    expect(job.outcome, job.result.error).toBe('SUCCESS');
    expect(job.status).toBe('COMPLETED');
    expect(job.result.inventoryUrl).toMatch(/\/new-vehicles\/$/);
    expect(job.result.vehicleUrl).toMatch(/new-2025-toyota-camry/);
    expect(job.result.vehicle?.vin).toBe('4T1C11AK5RU123456');
    expect(job.result.confirmation?.message).toMatch(/thank you|received|contact you/i);
    expect(site.leads).toHaveLength(1);
    expect(site.leads[0]).toMatchObject({ firstName: 'Test', lastName: 'Lead', contact_email: 'test@gmail.com', postal: '62701' });
    expect(site.leads[0]!['website'] ?? '').toBe('');
    expect(job.result.inquiry?.submissionState).toBe('CONFIRMED');
  });

  it('refuses to submit the same dealership twice', async () => {
    const first = sites[0]!;
    expect(() => service.start(first.url, false)).toThrow(/already received/);
  });

  it('reports NO_CONFIRMATION when the request is accepted but nothing is acknowledged', async () => {
    const { job, site } = await runJob('no-confirmation');
    expect(site.leads).toHaveLength(1);
    expect(job.outcome, job.result.error).toBe('NO_CONFIRMATION');
    expect(job.result.inquiry?.submissionState).toBe('REQUEST_ACCEPTED');
    expect(job.result.confirmation?.confirmed).toBe(false);
  });

  it('finds a form inside an iframe and verifies a thank-you page', async () => {
    const { job, site } = await runJob('iframe-thank-you-page');
    expect(job.outcome, job.result.error).toBe('SUCCESS');
    expect(job.result.inventoryUrl).toMatch(/new-inventory\/index\.htm/);
    expect(job.result.inquiry?.formLocation).toMatch(/iframe/);
    expect(site.leads[0]).toMatchObject({ fullname: 'Test Lead', mail: 'test@gmail.com', pref: 'email' });
  });

  it('reports BLOCKED and does not submit when an interactive CAPTCHA guards the form', async () => {
    const { job, site } = await runJob('captcha');
    expect(job.outcome).toBe('BLOCKED');
    expect(job.result.blocker?.kind).toBe('CAPTCHA');
    expect(site.leads).toHaveLength(0);
  });

  it('reports BLOCKED for a bot-protection wall on the homepage', async () => {
    const { job } = await runJob('bot-wall');
    expect(job.outcome).toBe('BLOCKED');
    expect(job.result.blocker?.kind).toBe('BOT_PROTECTION');
  });

  it('finds a footer submit button outside the form, works around a covering overlay, and accepts a same-site iframe thank-you', async () => {
    const { job, site } = await runJob('covered-footer-button');
    expect(job.outcome, job.result.error ?? JSON.stringify(job.result.confirmation)).toBe('SUCCESS');
    expect(site.leads).toHaveLength(1);
    expect(job.result.confirmation?.message).toMatch(/contact you shortly|thank you/i);
  });

  it('reports BLOCKED when the site says its CAPTCHA rejected the submission', async () => {
    const { job } = await runJob('captcha-error');
    expect(job.outcome).toBe('BLOCKED');
    expect(job.result.blocker?.kind).toBe('CAPTCHA');
  });

  it('prefers an inquiry form behind a button over a visible test-drive form', async () => {
    const { job, site } = await runJob('test-drive-first');
    expect(job.outcome, job.result.error).toBe('SUCCESS');
    expect(job.result.inquiry?.formDescription).not.toMatch(/test drive/i);
    expect(site.leads).toHaveLength(1);
  });

  it('dry-run mode fills the form but never submits', async () => {
    const { job, site } = await runJob('modal-success', true);
    expect(site.leads).toHaveLength(0);
    expect(job.result.inquiry?.submitClicked).toBe(false);
    expect(job.result.inquiry?.submissionState).toBe('FORM_FILLED');
    expect(job.outcome).toBe('NO_CONFIRMATION');
  });
});
