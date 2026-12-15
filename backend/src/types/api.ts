import type { Job } from './job.js';

export interface StartAutomationRequest {
  url: string;
  dryRun?: boolean;
}

export interface StartAutomationResponse {
  jobId: string;
  status: Job['status'];
  statusUrl: string;
}

export interface ApiError {
  error: string;
  code: string;
  details?: unknown;
}
