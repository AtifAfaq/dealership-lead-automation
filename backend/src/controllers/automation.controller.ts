import type { Request, Response } from 'express';
import type { Job, StartAutomationResponse } from '../types/index.js';
import { automationService } from '../services/automation-service.js';
import { config } from '../config/index.js';

/** Turns relative artifact paths into absolute URLs when PUBLIC_BASE_URL is set. */
function withPublicUrls(job: Job, req: Request): Job & { queuePosition?: number } {
  const base = config.publicBaseUrl ?? `${req.protocol}://${req.get('host')}`;
  return {
    ...job,
    screenshots: job.screenshots.map((s) => ({ ...s, url: new URL(s.url, base).toString() })),
    queuePosition: job.status === 'QUEUED' ? automationService.queuePosition(job.id) : undefined,
  };
}

export function startAutomation(req: Request, res: Response): void {
  const body = (req.body ?? {}) as { url?: unknown; dryRun?: unknown };
  const job = automationService.start(body.url, body.dryRun);
  const payload: StartAutomationResponse = {
    jobId: job.id,
    status: job.status,
    statusUrl: `/api/automation/status/${job.id}`,
  };
  res.status(202).location(payload.statusUrl).json(payload);
}

export function getStatus(req: Request, res: Response): void {
  const job = automationService.get(String(req.params['jobId']));
  res.set('Cache-Control', 'no-store').json(withPublicUrls(job, req));
}

/** The full execution report as a downloadable JSON file. */
export function getReport(req: Request, res: Response): void {
  const job = automationService.get(String(req.params['jobId']));
  res
    .set('Content-Disposition', `attachment; filename="report-${job.id}.json"`)
    .json(withPublicUrls(job, req));
}

export function listJobs(req: Request, res: Response): void {
  const jobs = automationService.store.list(25).map((j) => ({
    id: j.id,
    url: j.url,
    dryRun: j.dryRun,
    status: j.status,
    outcome: j.outcome,
    createdAt: j.createdAt,
    durationMs: j.durationMs,
  }));
  res.set('Cache-Control', 'no-store').json(jobs);
}
