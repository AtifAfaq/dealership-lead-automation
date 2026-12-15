import { promises as fs } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { config } from '../config/index.js';
import { STAGE_DEFINITIONS, type Job } from '../types/index.js';
import { ensureDir, readJson, writeJsonAtomic } from '../utils/fs.js';
import { createLogger } from '../utils/logger.js';

const log = createLogger('job-store');

/**
 * File-backed job store. Jobs live in memory for fast polling and are written
 * to DATA_DIR/jobs/<id>.json on every change, so status survives restarts
 * when DATA_DIR is on a persistent disk.
 */
export class JobStore {
  private readonly jobs = new Map<string, Job>();
  private readonly pendingWrites = new Map<string, NodeJS.Timeout>();
  readonly jobsDir: string;
  readonly artifactsDir: string;

  constructor(dataDir = config.dataDir) {
    this.jobsDir = path.join(dataDir, 'jobs');
    this.artifactsDir = path.join(dataDir, 'artifacts');
  }

  async init(): Promise<void> {
    await ensureDir(this.jobsDir);
    await ensureDir(this.artifactsDir);
    const files = (await fs.readdir(this.jobsDir)).filter((f) => f.endsWith('.json'));
    for (const file of files) {
      const job = await readJson<Job>(path.join(this.jobsDir, file));
      if (!job?.id) continue;
      if (job.status === 'QUEUED' || job.status === 'RUNNING') {
        // Never resume automatically: the job may already have submitted a lead.
        job.status = 'FAILED';
        job.outcome = 'FAILED';
        job.result.error = 'The server restarted while this job was running. It was not retried, to avoid a duplicate inquiry.';
        job.finishedAt = new Date().toISOString();
        await this.persistNow(job);
      }
      this.jobs.set(job.id, job);
    }
    log.info(`Loaded ${this.jobs.size} job(s) from ${this.jobsDir}`);
  }

  create(url: string, dryRun: boolean): Job {
    const job: Job = {
      id: randomUUID(),
      url,
      dryRun,
      status: 'QUEUED',
      stages: STAGE_DEFINITIONS.map((s) => ({ key: s.key, label: s.label, status: 'PENDING' })),
      createdAt: new Date().toISOString(),
      result: { homepageUrl: url, inventoryCandidates: [] },
      screenshots: [],
      logs: [],
    };
    this.jobs.set(job.id, job);
    void this.persistNow(job);
    return job;
  }

  get(id: string): Job | undefined {
    return this.jobs.get(id);
  }

  list(limit = 50): Job[] {
    return [...this.jobs.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, limit);
  }

  /** Debounced persistence for frequent updates such as log lines. */
  save(job: Job): void {
    if (this.pendingWrites.has(job.id)) return;
    this.pendingWrites.set(
      job.id,
      setTimeout(() => {
        this.pendingWrites.delete(job.id);
        void this.persistNow(job);
      }, 400),
    );
  }

  async persistNow(job: Job): Promise<void> {
    const pending = this.pendingWrites.get(job.id);
    if (pending) {
      clearTimeout(pending);
      this.pendingWrites.delete(job.id);
    }
    try {
      await writeJsonAtomic(path.join(this.jobsDir, `${job.id}.json`), job);
    } catch (error) {
      log.error(`Failed to persist job ${job.id}`, error);
    }
  }

  artifactDir(jobId: string): string {
    return path.join(this.artifactsDir, jobId);
  }

  /** Deletes finished jobs (and their screenshots) older than the retention period. */
  async purgeExpired(now = Date.now()): Promise<number> {
    const cutoff = now - config.jobs.retentionHours * 3_600_000;
    let removed = 0;
    for (const job of this.jobs.values()) {
      if (job.status === 'QUEUED' || job.status === 'RUNNING') continue;
      if (new Date(job.finishedAt ?? job.createdAt).getTime() > cutoff) continue;
      this.jobs.delete(job.id);
      await fs.rm(path.join(this.jobsDir, `${job.id}.json`), { force: true });
      await fs.rm(this.artifactDir(job.id), { recursive: true, force: true });
      removed++;
    }
    if (removed) log.info(`Purged ${removed} expired job(s)`);
    return removed;
  }
}
