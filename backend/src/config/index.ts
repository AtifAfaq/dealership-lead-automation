import path from 'node:path';
import { envBoolean, envList, envNumber, envOptionalString, envString } from './env.js';

/**
 * Central runtime configuration. Every tunable value is read from the
 * environment here so the rest of the code never touches process.env.
 */
export const config = {
  port: envNumber('PORT', 3000),
  /** Comma separated list of origins allowed by CORS. "*" allows all. */
  allowedOrigins: envList('ALLOWED_ORIGINS', ['http://localhost:4200']),
  /** Public base URL of this backend, used to build screenshot links. Optional. */
  publicBaseUrl: envOptionalString('PUBLIC_BASE_URL'),

  dataDir: path.resolve(envString('DATA_DIR', './data')),

  jobs: {
    /** How many automation jobs may run at the same time. */
    concurrency: Math.max(1, envNumber('JOB_CONCURRENCY', 1)),
    /** Maximum queued jobs before new requests are rejected. */
    maxQueueSize: envNumber('JOB_MAX_QUEUE', 20),
    /** Hard limit for one complete automation run. */
    timeoutMs: envNumber('JOB_TIMEOUT_MS', 240_000),
    /** Finished jobs older than this are deleted with their artifacts. */
    retentionHours: envNumber('JOB_RETENTION_HOURS', 72),
  },

  browser: {
    headless: envBoolean('BROWSER_HEADLESS', true),
    /** Optional path to a Chromium binary (otherwise Playwright's bundled one). */
    executablePath: envOptionalString('BROWSER_EXECUTABLE_PATH'),
    navigationTimeoutMs: envNumber('NAVIGATION_TIMEOUT_MS', 45_000),
    actionTimeoutMs: envNumber('ACTION_TIMEOUT_MS', 10_000),
    navigationRetries: envNumber('NAVIGATION_RETRIES', 2),
    /** Wait after a submit click before deciding there is no confirmation. */
    confirmationTimeoutMs: envNumber('CONFIRMATION_TIMEOUT_MS', 20_000),
    userAgent: envOptionalString('BROWSER_USER_AGENT'),
    locale: envString('BROWSER_LOCALE', 'en-US'),
    timezoneId: envString('BROWSER_TIMEZONE', 'America/Chicago'),
    viewport: {
      width: envNumber('BROWSER_VIEWPORT_WIDTH', 1366),
      height: envNumber('BROWSER_VIEWPORT_HEIGHT', 900),
    },
    /** Block images, fonts and media to save memory on small hosts. */
    blockHeavyResources: envBoolean('BROWSER_BLOCK_HEAVY_RESOURCES', false),
  },

  safety: {
    /**
     * A domain that already received a real submission cannot receive another
     * one for this many hours. Set 0 to disable the guard (not recommended).
     */
    resubmitCooldownHours: envNumber('RESUBMIT_COOLDOWN_HOURS', 24 * 30),
    /** When true, every job runs in dry-run mode and never clicks submit. */
    forceDryRun: envBoolean('FORCE_DRY_RUN', false),
    /** Allows localhost/private targets. Only for local fixture tests; never enable in production. */
    allowPrivateHosts: envBoolean('ALLOW_PRIVATE_HOSTS', false),
  },
} as const;

export type AppConfig = typeof config;
