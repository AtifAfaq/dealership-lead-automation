import path from 'node:path';
import { config } from '../config/index.js';
import { readJson, writeJsonAtomic } from '../utils/fs.js';
import { siteKey } from '../utils/url.js';

interface SubmissionRecord {
  site: string;
  jobId: string;
  at: string;
}

/**
 * Remembers which dealer sites already received a real (non dry-run) test
 * inquiry, so the app never sends the same dealership a duplicate lead.
 * The record is written BEFORE the submit click, so even a crash right after
 * clicking still counts as a submission.
 */
export class SubmissionGuard {
  private records = new Map<string, SubmissionRecord>();
  private readonly file: string;

  constructor(dataDir = config.dataDir) {
    this.file = path.join(dataDir, 'submissions.json');
  }

  async init(): Promise<void> {
    const list = (await readJson<SubmissionRecord[]>(this.file)) ?? [];
    this.records = new Map(list.map((r) => [r.site, r]));
  }

  /** Returns the previous submission if the cooldown still applies. */
  recentSubmission(url: string, now = Date.now()): SubmissionRecord | null {
    const hours = config.safety.resubmitCooldownHours;
    if (hours <= 0) return null;
    const record = this.records.get(siteKey(url));
    if (!record) return null;
    return now - new Date(record.at).getTime() < hours * 3_600_000 ? record : null;
  }

  async record(url: string, jobId: string): Promise<void> {
    const site = siteKey(url);
    this.records.set(site, { site, jobId, at: new Date().toISOString() });
    await writeJsonAtomic(this.file, [...this.records.values()]);
  }
}
