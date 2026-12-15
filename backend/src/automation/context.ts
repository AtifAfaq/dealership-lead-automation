import type { BrowserContext, Page } from 'playwright';
import type { JobResult, StageKey } from '../types/index.js';
import type { DealerInfo } from './dealer-info.js';

/** Everything an automation step needs, passed explicitly instead of via globals. */
export interface AutomationContext {
  jobId: string;
  homepageUrl: string;
  dryRun: boolean;
  browserContext: BrowserContext;
  page: Page;
  result: JobResult;
  dealer: DealerInfo;
  log(message: string, level?: 'info' | 'warn' | 'error'): void;
  screenshot(label: string, page?: Page): Promise<void>;
  stage(key: StageKey, detail?: string): void;
  /** Throws if the job was cancelled or exceeded its time budget. */
  checkpoint(): void;
}

/** A link found on a page, with the text a user would see. */
export interface LinkInfo {
  href: string;
  text: string;
  ariaLabel: string;
  title: string;
  inNav: boolean;
}
