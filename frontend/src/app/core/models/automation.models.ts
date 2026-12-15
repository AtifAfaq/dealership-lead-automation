/** Mirrors the backend's job model (backend/src/types/job.ts). */
export type JobStatus = 'QUEUED' | 'RUNNING' | 'COMPLETED' | 'BLOCKED' | 'FAILED';
export type JobOutcome = 'SUCCESS' | 'BLOCKED' | 'NO_CONFIRMATION' | 'FAILED';
export type StageStatus = 'PENDING' | 'RUNNING' | 'DONE' | 'FAILED' | 'SKIPPED';

export interface StageState {
  key: string;
  label: string;
  status: StageStatus;
  startedAt?: string;
  finishedAt?: string;
  detail?: string;
}

export interface VehicleSummary {
  title: string;
  url: string;
  vin?: string;
  stockNumber?: string;
  price?: string;
  condition?: string;
}

export interface Evidence {
  kind: string;
  detail: string;
  strong: boolean;
}

export interface InquiryReport {
  formFound: boolean;
  formDescription?: string;
  formLocation?: string;
  filledFields: Array<{ role: string; name: string; value: string }>;
  missingRequiredFields: string[];
  submitClicked: boolean;
  submissionRequests: Array<{ url: string; method: string; status?: number }>;
  submissionState: string;
  dryRun: boolean;
}

export interface JobResult {
  homepageUrl: string;
  finalHomepageUrl?: string;
  dealerName?: string;
  dealerZip?: string;
  inventoryUrl?: string;
  inventoryCandidates: string[];
  vehicle?: VehicleSummary;
  vehicleUrl?: string;
  inquiry?: InquiryReport;
  confirmation?: { confirmed: boolean; message?: string; evidence: Evidence[] };
  blocker?: { kind: string; detail: string; url?: string };
  error?: string;
}

export interface Job {
  id: string;
  url: string;
  dryRun: boolean;
  status: JobStatus;
  outcome?: JobOutcome;
  currentStage?: string;
  stages: StageState[];
  createdAt: string;
  startedAt?: string;
  finishedAt?: string;
  durationMs?: number;
  result: JobResult;
  screenshots: Array<{ stage: string; file: string; url: string; takenAt: string }>;
  logs: Array<{ at: string; level: 'info' | 'warn' | 'error'; message: string }>;
  queuePosition?: number;
}

export interface StartResponse {
  jobId: string;
  status: JobStatus;
  statusUrl: string;
}

export const TERMINAL_STATUSES: ReadonlySet<JobStatus> = new Set(['COMPLETED', 'BLOCKED', 'FAILED']);
