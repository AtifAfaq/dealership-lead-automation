import path from 'node:path';
import type { BrowserContext, Page } from 'playwright';
import { config } from '../config/index.js';
import type { Blocker, InquiryReport, Job, StageKey } from '../types/index.js';
import type { AutomationContext } from '../automation/context.js';
import { browserManager, dismissOverlays, gotoWithRetry } from '../automation/browser.js';
import { detectBlockerAfterWait } from '../automation/blockers.js';
import { extractDealerInfo } from '../automation/dealer-info.js';
import { discoverInventoryCandidates, findGroupLocationLink } from '../automation/discovery.js';
import { findVehicleCandidates, type VehicleCandidate } from '../automation/inventory.js';
import { openVehicleDetails } from '../automation/vehicle.js';
import { describeForm, detectInquiryForm, fillInquiryForm, formLocation, submitInquiry } from '../automation/inquiry.js';
import { BlockedError, errorMessage, isBrowserCrash, isTimeout } from '../utils/errors.js';
import { ensureDir } from '../utils/fs.js';
import { createLogger } from '../utils/logger.js';
import type { JobStore } from './job-store.js';
import type { SubmissionGuard } from './submission-guard.js';

const log = createLogger('runner');

class JobAbortedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'JobAbortedError';
  }
}

const BLOCKING_KINDS = new Set(['CAPTCHA', 'BOT_PROTECTION', 'ACCESS_DENIED', 'DUPLICATE_GUARD']);
const MAX_INVENTORY_ATTEMPTS = 6;
const MAX_VEHICLE_ATTEMPTS = 3;

/** Runs one job end to end and always leaves it in a final, truthful state. */
export class AutomationRunner {
  constructor(
    private readonly store: JobStore,
    private readonly guard: SubmissionGuard,
  ) {}

  async run(job: Job): Promise<void> {
    job.status = 'RUNNING';
    job.startedAt = new Date().toISOString();
    await this.store.persistNow(job);
    const started = Date.now();
    let aborted: string | null = null;
    let browserContext: BrowserContext | null = null;
    let ctx: AutomationContext | null = null;

    const timer = setTimeout(() => {
      aborted = `Job exceeded the ${Math.round(config.jobs.timeoutMs / 1000)}s time limit`;
      void browserContext?.close().catch(() => undefined);
    }, config.jobs.timeoutMs);

    try {
      browserContext = await browserManager.newContext();
      const page = await browserContext.newPage();
      page.on('crash', () => this.log(job, 'The browser page crashed', 'error'));
      ctx = this.createContext(job, browserContext, page, () => aborted);
      await this.workflow(ctx);
    } catch (error) {
      if (aborted && !(error instanceof BlockedError)) error = new JobAbortedError(aborted);
      await this.handleFailure(job, ctx, error);
    } finally {
      clearTimeout(timer);
      if (browserContext) await browserContext.close().catch(() => undefined);
      job.finishedAt = new Date().toISOString();
      job.durationMs = Date.now() - started;
      job.currentStage = undefined;
      for (const s of job.stages) if (s.status === 'PENDING' || s.status === 'RUNNING') s.status = s.status === 'RUNNING' ? 'FAILED' : 'SKIPPED';
      this.log(job, `Finished with status ${job.status} / outcome ${job.outcome} in ${(job.durationMs / 1000).toFixed(1)}s`);
      await this.store.persistNow(job);
    }
  }

  private createContext(job: Job, browserContext: BrowserContext, page: Page, aborted: () => string | null): AutomationContext {
    let shot = 0;
    return {
      jobId: job.id,
      homepageUrl: job.url,
      dryRun: job.dryRun,
      browserContext,
      page,
      result: job.result,
      dealer: {},
      log: (message, level = 'info') => this.log(job, message, level),
      stage: (key, detail) => this.setStage(job, key, detail),
      checkpoint: () => {
        const reason = aborted();
        if (reason) throw new JobAbortedError(reason);
      },
      screenshot: async (label, target = page) => {
        try {
          const dir = this.store.artifactDir(job.id);
          await ensureDir(dir);
          const file = `${String(++shot).padStart(2, '0')}-${label.replace(/[^a-z0-9-]+/gi, '-').toLowerCase()}.png`;
          await target.screenshot({ path: path.join(dir, file), timeout: 10_000 });
          job.screenshots.push({ stage: label, file, url: `/artifacts/${job.id}/${file}`, takenAt: new Date().toISOString() });
          this.store.save(job);
        } catch (error) {
          this.log(job, `Screenshot "${label}" failed: ${errorMessage(error)}`, 'warn');
        }
      },
    };
  }

  private async workflow(ctx: AutomationContext): Promise<void> {
    const job = this.store.get(ctx.jobId)!;
    const { page, result } = ctx;

    // 1. Homepage
    ctx.stage('OPEN_HOMEPAGE', job.url);
    const homeResponse = await gotoWithRetry(page, job.url);
    result.finalHomepageUrl = page.url();
    await ctx.screenshot('homepage');
    const homeBlocker = await detectBlockerAfterWait(page, homeResponse);
    if (homeBlocker) throw new BlockedError(homeBlocker.kind, homeBlocker.detail, homeBlocker.url);
    await dismissOverlays(page);
    await this.readDealerInfo(ctx);

    // 2. Inventory discovery
    ctx.stage('DISCOVER_INVENTORY');
    let candidates = await discoverInventoryCandidates(ctx);
    if (candidates.every((c) => c.source === 'common-path')) {
      // A dealer-group landing page links to its locations instead of listing inventory.
      const location = await findGroupLocationLink(page);
      if (location) {
        ctx.log(`Homepage looks like a dealer-group landing page; following location link ${location}`);
        const locResponse = await gotoWithRetry(page, location);
        const locBlocker = await detectBlockerAfterWait(page, locResponse);
        if (locBlocker) throw new BlockedError(locBlocker.kind, locBlocker.detail, locBlocker.url);
        result.finalHomepageUrl = page.url();
        await dismissOverlays(page);
        await this.readDealerInfo(ctx);
        candidates = await discoverInventoryCandidates(ctx);
      }
    }
    result.inventoryCandidates = candidates.filter((c) => c.source !== 'common-path').slice(0, 5).map((c) => c.url);
    ctx.log(`Inventory candidates: ${candidates.slice(0, 5).map((c) => `${c.url} (${c.score})`).join(', ')}`);
    let vehicles: VehicleCandidate[] = [];
    let visitedInventory = false;
    let lastBlocker: Blocker | null = null;
    for (const candidate of candidates.slice(0, MAX_INVENTORY_ATTEMPTS)) {
      ctx.checkpoint();
      ctx.log(`Trying inventory page ${candidate.url} (${candidate.source}, score ${candidate.score})`);
      let response;
      try {
        response = await gotoWithRetry(page, candidate.url);
      } catch (error) {
        if (isBrowserCrash(error)) throw error;
        ctx.log(`Could not open ${candidate.url}: ${errorMessage(error)}`, 'warn');
        continue;
      }
      const blocker = await detectBlockerAfterWait(page, response);
      if (blocker) {
        // Another inventory candidate may not be protected: keep trying before reporting the blocker.
        ctx.log(`Blocked on ${candidate.url}: ${blocker.detail}`, 'warn');
        lastBlocker = blocker;
        continue;
      }
      if (response && response.status() >= 400) {
        ctx.log(`${candidate.url} returned HTTP ${response.status()}`, 'warn');
        continue;
      }
      visitedInventory = true;
      await dismissOverlays(page);
      vehicles = await findVehicleCandidates(ctx);
      if (vehicles.length > 0) {
        result.inventoryUrl = page.url();
        ctx.log(`Inventory page ${page.url()} lists ${vehicles.length} vehicle link(s)`);
        break;
      }
      ctx.log(`No vehicle listings recognized on ${page.url()}`, 'warn');
    }
    if (!result.inventoryUrl && lastBlocker && !visitedInventory) {
      throw new BlockedError(lastBlocker.kind, lastBlocker.detail, lastBlocker.url);
    }
    if (!result.inventoryUrl) {
      throw new BlockedError(
        visitedInventory ? 'NO_VEHICLE' : 'NO_INVENTORY',
        visitedInventory
          ? 'Inventory pages opened, but no new-vehicle listings could be recognized.'
          : 'No new-vehicle inventory page could be found from the homepage.',
        page.url(),
      );
    }
    await ctx.screenshot('inventory');

    // 3-5. Vehicle selection, details page and inquiry form
    ctx.stage('SELECT_VEHICLE', `${vehicles.length} candidate(s)`);
    let located: Awaited<ReturnType<typeof detectInquiryForm>> = null;
    for (const [index, candidate] of vehicles.slice(0, MAX_VEHICLE_ATTEMPTS).entries()) {
      ctx.checkpoint();
      ctx.stage('SELECT_VEHICLE', `Vehicle ${index + 1}: ${candidate.title}`);
      result.vehicle = { title: candidate.title, url: candidate.url, vin: candidate.vin, price: candidate.price, condition: candidate.condition };
      ctx.stage('OPEN_VEHICLE_DETAILS', candidate.url);
      const details = await openVehicleDetails(ctx, candidate);
      if (details.isUsed || !details.looksLikeDetailsPage) {
        ctx.log(`${candidate.url} is not a new-vehicle details page (used=${details.isUsed}); trying another`, 'warn');
        continue;
      }
      result.vehicle = { title: details.title, url: details.url, vin: details.vin, stockNumber: details.stockNumber, price: details.price, condition: details.condition };
      result.vehicleUrl = details.url;
      await ctx.screenshot('vehicle-details');
      ctx.stage('DETECT_FORM');
      located = await detectInquiryForm(ctx);
      if (located) break;
      ctx.log(`No inquiry form found for ${details.title}`, 'warn');
    }
    if (!result.vehicleUrl) throw new BlockedError('NO_VEHICLE', 'None of the listed vehicles opened a new-vehicle details page.', page.url());
    if (!located) throw new BlockedError('NO_FORM', 'No inquiry/contact form could be found or opened on the vehicle details page.', page.url());

    const report: InquiryReport = {
      formFound: true,
      formDescription: describeForm(located),
      formLocation: formLocation(page, located),
      filledFields: [],
      missingRequiredFields: [],
      submitClicked: false,
      submissionRequests: [],
      submissionState: 'NOT_ATTEMPTED',
      dryRun: ctx.dryRun,
    };
    result.inquiry = report;
    ctx.log(`Inquiry form: ${report.formDescription} (${report.formLocation})`);

    // 6. Fill
    ctx.stage('FILL_INQUIRY');
    const { filled, missingRequired } = await fillInquiryForm(ctx, located);
    report.filledFields = filled;
    report.missingRequiredFields = missingRequired;
    const hasContact = filled.some((f) => (f.role === 'email' || f.role === 'phone') && f.value);
    if (!hasContact) throw new BlockedError('NO_FORM', 'The form was found but no email or phone field could be filled.', page.url());
    report.submissionState = 'FORM_FILLED';
    ctx.log(`Filled ${filled.length} field(s)${missingRequired.length ? `; required fields left empty: ${missingRequired.join(', ')}` : ''}`);
    await ctx.screenshot('form-filled');

    // 7. Submit (or stop here in dry-run mode)
    if (ctx.dryRun) {
      this.skipStage(job, 'SUBMIT_INQUIRY', 'Dry run: submit intentionally not clicked');
      this.skipStage(job, 'VERIFY_CONFIRMATION', 'Dry run');
      result.confirmation = { confirmed: false, message: 'Dry run: the form was filled but intentionally not submitted.', evidence: [] };
      job.status = 'COMPLETED';
      job.outcome = 'NO_CONFIRMATION';
      return;
    }
    const previous = this.guard.recentSubmission(job.url);
    if (previous) {
      throw new BlockedError('DUPLICATE_GUARD', `This dealership already received a test inquiry at ${previous.at} (job ${previous.jobId}); not submitting again.`);
    }
    ctx.stage('SUBMIT_INQUIRY');
    const verification = await submitInquiry(ctx, located, report, async () => {
      await this.guard.record(job.url, job.id);
      await this.store.persistNow(job);
    });

    // 8. Verify
    ctx.stage('VERIFY_CONFIRMATION');
    result.confirmation = { confirmed: verification.confirmed, message: verification.message, evidence: verification.evidence };
    await ctx.screenshot('after-submit');
    if (verification.captchaChallenge && !verification.confirmed) {
      throw new BlockedError('CAPTCHA', `A CAPTCHA challenge (${verification.captchaChallenge}) appeared after submit, so the inquiry could not be completed.`, page.url());
    }
    job.status = 'COMPLETED';
    job.outcome = verification.confirmed ? 'SUCCESS' : 'NO_CONFIRMATION';
    this.setStage(job, 'VERIFY_CONFIRMATION', verification.confirmed ? `Confirmed: ${verification.message ?? ''}` : 'No reliable confirmation detected');
    this.completeStage(job, 'VERIFY_CONFIRMATION');
  }

  private async readDealerInfo(ctx: AutomationContext): Promise<void> {
    ctx.dealer = await extractDealerInfo(ctx.page);
    ctx.result.dealerName = ctx.dealer.name;
    ctx.result.dealerZip = ctx.dealer.zip;
    ctx.log(`Dealer: ${ctx.dealer.name ?? 'unknown'}, ZIP: ${ctx.dealer.zip ?? 'not found'}`);
  }

  private async handleFailure(job: Job, ctx: AutomationContext | null, error: unknown): Promise<void> {
    const submitted = job.result.inquiry?.submitClicked === true;
    if (ctx && !(error instanceof JobAbortedError) && !isBrowserCrash(error)) await ctx.screenshot('failure');

    if (error instanceof BlockedError) {
      job.result.blocker = error.blocker;
      if (BLOCKING_KINDS.has(error.blocker.kind)) {
        job.status = 'BLOCKED';
        job.outcome = 'BLOCKED';
      } else {
        job.status = 'FAILED';
        job.outcome = 'FAILED';
      }
      job.result.error = error.blocker.detail;
      this.log(job, `${job.outcome}: ${error.blocker.detail}`, 'warn');
      return;
    }

    const reason = error instanceof JobAbortedError
      ? error.message
      : isBrowserCrash(error)
        ? `The browser crashed or closed unexpectedly: ${errorMessage(error)}`
        : isTimeout(error)
          ? `A page action timed out: ${errorMessage(error)}`
          : errorMessage(error);
    job.result.error = reason;
    this.log(job, `Error: ${reason}`, 'error');
    if (!(error instanceof JobAbortedError) && !isTimeout(error)) log.error(`Job ${job.id} failed`, error);
    if (submitted) {
      // The submit already happened, so the outcome is uncertain: never call it success or retry it.
      job.status = 'COMPLETED';
      job.outcome = 'NO_CONFIRMATION';
      job.result.confirmation ??= { confirmed: false, evidence: [], message: `Verification interrupted: ${reason}` };
    } else {
      job.status = 'FAILED';
      job.outcome = 'FAILED';
    }
  }

  private setStage(job: Job, key: StageKey, detail?: string): void {
    for (const s of job.stages) {
      if (s.key === key) continue;
      if (s.status === 'RUNNING') {
        s.status = 'DONE';
        s.finishedAt = new Date().toISOString();
      }
    }
    const stage = job.stages.find((s) => s.key === key)!;
    if (stage.status !== 'RUNNING') {
      stage.status = 'RUNNING';
      stage.startedAt = new Date().toISOString();
    }
    if (detail !== undefined) stage.detail = detail;
    job.currentStage = key;
    this.log(job, `Stage: ${stage.label}${detail ? ` - ${detail}` : ''}`);
  }

  private completeStage(job: Job, key: StageKey): void {
    const stage = job.stages.find((s) => s.key === key)!;
    stage.status = 'DONE';
    stage.finishedAt = new Date().toISOString();
  }

  private skipStage(job: Job, key: StageKey, detail: string): void {
    for (const s of job.stages) if (s.status === 'RUNNING') {
      s.status = 'DONE';
      s.finishedAt = new Date().toISOString();
    }
    const stage = job.stages.find((s) => s.key === key)!;
    stage.status = 'SKIPPED';
    stage.detail = detail;
  }

  private log(job: Job, message: string, level: 'info' | 'warn' | 'error' = 'info'): void {
    job.logs.push({ at: new Date().toISOString(), level, message });
    if (job.logs.length > 400) job.logs.splice(0, job.logs.length - 400);
    log[level](`[${job.id.slice(0, 8)}] ${message}`);
    this.store.save(job);
  }
}
