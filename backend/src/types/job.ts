/** Overall execution state of a job. */
export type JobStatus = 'QUEUED' | 'RUNNING' | 'COMPLETED' | 'BLOCKED' | 'FAILED';

/** Final business outcome reported to the user. */
export type JobOutcome = 'SUCCESS' | 'BLOCKED' | 'NO_CONFIRMATION' | 'FAILED';

export type StageKey =
  | 'OPEN_HOMEPAGE'
  | 'DISCOVER_INVENTORY'
  | 'SELECT_VEHICLE'
  | 'OPEN_VEHICLE_DETAILS'
  | 'DETECT_FORM'
  | 'FILL_INQUIRY'
  | 'SUBMIT_INQUIRY'
  | 'VERIFY_CONFIRMATION';

export type StageStatus = 'PENDING' | 'RUNNING' | 'DONE' | 'FAILED' | 'SKIPPED';

export interface StageState {
  key: StageKey;
  label: string;
  status: StageStatus;
  startedAt?: string;
  finishedAt?: string;
  detail?: string;
}

export const STAGE_DEFINITIONS: ReadonlyArray<{ key: StageKey; label: string }> = [
  { key: 'OPEN_HOMEPAGE', label: 'Opening homepage' },
  { key: 'DISCOVER_INVENTORY', label: 'Discovering inventory' },
  { key: 'SELECT_VEHICLE', label: 'Selecting vehicle' },
  { key: 'OPEN_VEHICLE_DETAILS', label: 'Opening vehicle details' },
  { key: 'DETECT_FORM', label: 'Detecting inquiry form' },
  { key: 'FILL_INQUIRY', label: 'Filling inquiry' },
  { key: 'SUBMIT_INQUIRY', label: 'Submitting inquiry' },
  { key: 'VERIFY_CONFIRMATION', label: 'Verifying confirmation' },
];

export interface VehicleSummary {
  title: string;
  url: string;
  vin?: string;
  stockNumber?: string;
  price?: string;
  condition?: string;
}

export type SubmissionState =
  | 'NOT_ATTEMPTED'
  | 'FORM_FILLED'
  | 'SUBMIT_CLICKED'
  | 'REQUEST_SENT'
  | 'REQUEST_ACCEPTED'
  | 'CONFIRMED';

export interface FilledField {
  role: string;
  name: string;
  value: string;
}

export interface InquiryReport {
  formFound: boolean;
  formDescription?: string;
  /** Where the form lives: main page, a modal, or an iframe URL. */
  formLocation?: string;
  filledFields: FilledField[];
  missingRequiredFields: string[];
  submitClicked: boolean;
  /** Network requests that looked like the form submission. */
  submissionRequests: Array<{ url: string; method: string; status?: number }>;
  submissionState: SubmissionState;
  dryRun: boolean;
}

export type EvidenceKind =
  | 'CONFIRMATION_TEXT'
  | 'CONFIRMATION_URL'
  | 'FORM_REPLACED'
  | 'NETWORK_RESPONSE'
  | 'VALIDATION_ERROR'
  | 'ERROR_TEXT';

export interface Evidence {
  kind: EvidenceKind;
  detail: string;
  /** Strong evidence is enough on its own to call the inquiry confirmed. */
  strong: boolean;
}

export interface ConfirmationReport {
  confirmed: boolean;
  message?: string;
  evidence: Evidence[];
}

export type BlockerKind =
  | 'CAPTCHA'
  | 'BOT_PROTECTION'
  | 'ACCESS_DENIED'
  | 'NO_INVENTORY'
  | 'NO_VEHICLE'
  | 'NO_FORM'
  | 'DUPLICATE_GUARD'
  | 'VALIDATION';

export interface Blocker {
  kind: BlockerKind;
  detail: string;
  url?: string;
}

export interface Screenshot {
  stage: string;
  file: string;
  url: string;
  takenAt: string;
}

export interface LogEntry {
  at: string;
  level: 'info' | 'warn' | 'error';
  message: string;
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
  confirmation?: ConfirmationReport;
  blocker?: Blocker;
  error?: string;
}

export interface Job {
  id: string;
  url: string;
  dryRun: boolean;
  status: JobStatus;
  outcome?: JobOutcome;
  currentStage?: StageKey;
  stages: StageState[];
  createdAt: string;
  startedAt?: string;
  finishedAt?: string;
  durationMs?: number;
  result: JobResult;
  screenshots: Screenshot[];
  logs: LogEntry[];
}
