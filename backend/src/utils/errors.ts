import type { Blocker, BlockerKind } from '../types/index.js';

/** Raised when the automation must stop because the site prevents it. */
export class BlockedError extends Error {
  readonly blocker: Blocker;
  constructor(kind: BlockerKind, detail: string, url?: string) {
    super(`${kind}: ${detail}`);
    this.name = 'BlockedError';
    this.blocker = { kind, detail, url };
  }
}

/** Raised for request validation problems in the API layer. */
export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'HttpError';
  }
}

export function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message.split('\n')[0] ?? error.message;
  return String(error);
}

/** Playwright marks closed targets and crashed pages with these messages. */
export function isBrowserCrash(error: unknown): boolean {
  const message = errorMessage(error);
  return /Target (page, context or browser )?(has been )?closed|Browser has been closed|crashed/i.test(message);
}

export function isTimeout(error: unknown): boolean {
  return error instanceof Error && (error.name === 'TimeoutError' || /Timeout \d+ms exceeded/.test(error.message));
}
