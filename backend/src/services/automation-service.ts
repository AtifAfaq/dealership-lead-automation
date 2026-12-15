import { config } from '../config/index.js';
import type { Job } from '../types/index.js';
import { HttpError } from '../utils/errors.js';
import { normalizeHomepageUrl } from '../utils/url.js';
import { AutomationRunner } from './automation-runner.js';
import { JobQueue } from './job-queue.js';
import { JobStore } from './job-store.js';
import { SubmissionGuard } from './submission-guard.js';

/** Application service used by the controllers: validates input, creates jobs and queues them. */
export class AutomationService {
  readonly store = new JobStore();
  readonly guard = new SubmissionGuard();
  readonly queue = new JobQueue();
  private readonly runner = new AutomationRunner(this.store, this.guard);
  private purgeTimer?: NodeJS.Timeout;

  async init(): Promise<void> {
    await this.store.init();
    await this.guard.init();
    await this.store.purgeExpired();
    this.purgeTimer = setInterval(() => void this.store.purgeExpired(), 3_600_000);
    this.purgeTimer.unref();
  }

  start(rawUrl: unknown, dryRunRequested: unknown): Job {
    if (typeof rawUrl !== 'string') throw new HttpError(400, 'INVALID_URL', 'Field "url" is required.');
    const url = normalizeHomepageUrl(rawUrl, { allowPrivate: config.safety.allowPrivateHosts });
    if (!url) throw new HttpError(400, 'INVALID_URL', 'Enter a valid public http(s) dealership homepage URL.');
    const dryRun = config.safety.forceDryRun || dryRunRequested === true;
    if (!dryRun) {
      const previous = this.guard.recentSubmission(url);
      if (previous) {
        throw new HttpError(
          409,
          'ALREADY_SUBMITTED',
          `This dealership already received a test inquiry on ${new Date(previous.at).toUTCString()}. To avoid duplicate leads it will not be submitted again; use dry-run mode to re-test detection.`,
        );
      }
      const active = this.store.list(200).find((j) => (j.status === 'QUEUED' || j.status === 'RUNNING') && !j.dryRun && sameKey(j.url, url));
      if (active) throw new HttpError(409, 'ALREADY_RUNNING', `A job for this dealership is already in progress (${active.id}).`);
    }
    if (this.queue.isFull()) throw new HttpError(503, 'QUEUE_FULL', 'Too many automation jobs are waiting. Please try again in a few minutes.');
    const job = this.store.create(url, dryRun);
    this.queue.enqueue(job.id, () => this.runner.run(job));
    return job;
  }

  get(id: string): Job {
    const job = this.store.get(id);
    if (!job) throw new HttpError(404, 'JOB_NOT_FOUND', 'No job with this ID exists (it may have expired).');
    return job;
  }

  queuePosition(id: string): number {
    return this.queue.position(id);
  }
}

function sameKey(a: string, b: string): boolean {
  return new URL(a).hostname.replace(/^www\./, '') === new URL(b).hostname.replace(/^www\./, '');
}

export const automationService = new AutomationService();
