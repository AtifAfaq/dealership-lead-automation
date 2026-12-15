import type { Frame, Page } from 'playwright';
import type { ConfirmationReport, Evidence } from '../types/index.js';
import { visibleLines } from './dom-scan.js';
import { findVisibleChallengeFrame } from './blockers.js';
import { sleep, truncate } from '../utils/text.js';

/** Phrases dealers use to acknowledge a lead. Matched only against text that appeared after submit. */
export const CONFIRMATION_PATTERNS: RegExp[] = [
  /\bthank(s| you)\b.{0,60}\b(submi|request|inquir|enquir|message|interest|contact|reaching out|lead|info)/i,
  /\bthank(s| you)!?$/i,
  /\bthank you for (choosing|your)\b/i,
  /\b(we('ve| have)|has been|have been|was) (successfully )?(received|submitted|sent)\b/i,
  /\b(successfully|succesfully) (sent|submitted|received)\b/i,
  /\b(submission|request|inquiry|enquiry|message|form) (was |has been )?(successful|received|sent|submitted|complete)\b/i,
  /\b(will|'ll) (be in touch|contact you|get back to you|reach out|respond|be contacting you|follow up)\b/i,
  /\b(a|one of our|our) (representative|team member|sales (team|consultant|professional)|specialist|associate|member of our team)s? will\b/i,
  /\bwe got (it|your)\b/i,
  /\bsuccess!?$/i,
];

/** Text that looks positive but is not an acknowledgement (chat greetings, page boilerplate). */
const FALSE_POSITIVE = /(for visiting|stopping by|for shopping|how can (i|we) help|chat with|text us|by (clicking|submitting)|privacy policy|consent|you agree)/i;

const VALIDATION_PATTERNS = /(is required|required field|please (enter|provide|select|fill|complete|correct)|(invalid|not a valid|not valid|incorrect) (email|phone|zip|format|entry)|must be (a )?valid|this field)/i;
const ERROR_PATTERNS = /(something went wrong|an error (has )?occurred|unable to (submit|send|process)|submission failed|failed to (submit|send)|please try again)/i;
const CONFIRMATION_URL = /(thank|confirmation|confirm|success|submitted|complete)/i;
const CAPTCHA_ERROR = /(captcha|recaptcha|hcaptcha).{0,60}(error|fail|invalid|try again|verify)|(error|fail|invalid).{0,40}captcha/i;
const CHAT_FRAME = /(chat|messenger|gubagoo|activengage|carchat|podium|livechat|liveperson|drift|intercom|botpress|contactatonce)/i;

function sameSiteFrame(frame: Frame, page: Page): boolean {
  try {
    const a = new URL(frame.url()).hostname.replace(/^www\./, '');
    const b = new URL(page.url()).hostname.replace(/^www\./, '');
    return a === b || a.endsWith(`.${b}`) || b.endsWith(`.${a}`);
  } catch {
    return frame.url() === 'about:blank' || frame.url().startsWith('about:srcdoc');
  }
}

export interface PreSubmitSnapshot {
  url: string;
  linesByFrame: Map<Frame, Set<string>>;
}

export async function snapshotBeforeSubmit(page: Page): Promise<PreSubmitSnapshot> {
  const linesByFrame = new Map<Frame, Set<string>>();
  for (const frame of page.frames()) linesByFrame.set(frame, new Set(await visibleLines(frame)));
  return { url: page.url(), linesByFrame };
}

export function isConfirmationText(line: string): boolean {
  if (FALSE_POSITIVE.test(line)) return false;
  return CONFIRMATION_PATTERNS.some((re) => re.test(line));
}

export interface VerificationInput {
  page: Page;
  formFrame: Frame;
  formSelector: string;
  before: PreSubmitSnapshot;
  timeoutMs: number;
  /** Lead-carrying network requests observed so far (live array, filled by the submit monitor). */
  leadRequests: () => Array<{ url: string; method: string; status?: number }>;
}

export interface VerificationResult extends ConfirmationReport {
  captchaChallenge?: string;
}

/**
 * Watches the page after submit and collects evidence. SUCCESS needs strong
 * evidence: new acknowledgement text corroborated by the form disappearing,
 * a lead request being sent, or a confirmation URL; or a confirmation URL
 * with acknowledgement text. A 2xx response alone is only supporting evidence.
 */
export async function verifySubmission(input: VerificationInput): Promise<VerificationResult> {
  const { page, formFrame, formSelector, before, timeoutMs } = input;
  const deadline = Date.now() + timeoutMs;
  const evidence = new Map<string, Evidence>();
  const add = (e: Evidence) => evidence.set(`${e.kind}:${e.detail}`, e);
  let message: string | undefined;
  let captchaChallenge: string | undefined;
  let validationSince: number | null = null;

  while (Date.now() < deadline) {
    await sleep(750);
    if (page.isClosed()) break;

    const challenge = await findVisibleChallengeFrame(page);
    if (challenge) {
      captchaChallenge = challenge;
      add({ kind: 'ERROR_TEXT', detail: `CAPTCHA challenge appeared after submit (${challenge})`, strong: false });
      break;
    }

    const formGone = await formFrame
      .locator(formSelector)
      .first()
      .isVisible()
      .then((v) => !v)
      .catch(() => true);
    if (formGone) add({ kind: 'FORM_REPLACED', detail: 'The inquiry form was hidden or replaced after submit', strong: false });

    const urlNow = page.url();
    const urlChanged = urlNow !== before.url && CONFIRMATION_URL.test(new URL(urlNow).pathname + new URL(urlNow).search);
    if (urlChanged) add({ kind: 'CONFIRMATION_URL', detail: `Navigated to ${urlNow}`, strong: false });

    const leadRequests = input.leadRequests();
    const accepted = leadRequests.filter((r) => r.status !== undefined && r.status >= 200 && r.status < 400);
    const rejected = leadRequests.filter((r) => r.status !== undefined && r.status >= 400);
    for (const r of accepted) add({ kind: 'NETWORK_RESPONSE', detail: `${r.method} ${truncate(r.url, 120)} -> HTTP ${r.status}`, strong: false });
    for (const r of rejected) add({ kind: 'ERROR_TEXT', detail: `${r.method} ${truncate(r.url, 120)} -> HTTP ${r.status}`, strong: false });

    let validationSeen = false;
    for (const frame of page.frames()) {
      if (CHAT_FRAME.test(frame.url())) continue;
      const seen = before.linesByFrame.get(frame) ?? new Set<string>();
      const lines = await visibleLines(frame);
      for (const line of lines) {
        if (seen.has(line)) continue;
        if (CAPTCHA_ERROR.test(line) && line.length < 200) {
          // The site's own CAPTCHA rejected the submission: that is a blocker, not a missing confirmation.
          captchaChallenge = `site reported a CAPTCHA failure: "${truncate(line, 120)}"`;
          add({ kind: 'ERROR_TEXT', detail: truncate(line, 200), strong: false });
        } else if (isConfirmationText(line)) {
          // Same frame as the form, the main page, or a same-site frame (some platforms render the thank-you in an iframe).
          const related = frame === formFrame || frame === page.mainFrame() || sameSiteFrame(frame, page);
          const corroborated = formGone || urlChanged || accepted.length > 0;
          const strong = related && corroborated;
          add({ kind: 'CONFIRMATION_TEXT', detail: truncate(line, 240), strong });
          if (strong) message ??= truncate(line, 240);
        } else if (VALIDATION_PATTERNS.test(line) && line.length < 160) {
          validationSeen = true;
          add({ kind: 'VALIDATION_ERROR', detail: truncate(line, 160), strong: false });
        } else if (ERROR_PATTERNS.test(line) && line.length < 200) {
          add({ kind: 'ERROR_TEXT', detail: truncate(line, 200), strong: false });
        }
      }
    }

    if (captchaChallenge) break;
    // A dedicated confirmation page whose text acknowledges the request is strong on its own.
    if (urlChanged && !message) {
      const ack = (await visibleLines(page.mainFrame())).find(isConfirmationText);
      if (ack) {
        message = truncate(ack, 240);
        add({ kind: 'CONFIRMATION_URL', detail: `Confirmation page ${urlNow} says "${message}"`, strong: true });
      }
    }

    if ([...evidence.values()].some((e) => e.strong)) {
      await sleep(1000);
      break;
    }
    // Validation errors with no request leaving the page for 5s: nothing more will happen.
    if (validationSeen && leadRequests.length === 0) {
      validationSince ??= Date.now();
      if (Date.now() - validationSince > 5000) break;
    }
  }

  const list = [...evidence.values()];
  // Report the most informative acknowledgement ("Thank you! Your request..." over "Thank you!").
  const strongTexts = list.filter((e) => e.strong && e.kind === 'CONFIRMATION_TEXT').map((e) => e.detail);
  if (strongTexts.length) message = strongTexts.sort((a, b) => b.length - a.length)[0];
  return { confirmed: list.some((e) => e.strong), message, evidence: list, captchaChallenge };
}
