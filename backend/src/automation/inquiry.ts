import type { Frame, Locator, Page, Request } from 'playwright';
import type { FilledField, InquiryReport } from '../types/index.js';
import type { AutomationContext } from './context.js';
import { testLead } from '../config/test-lead.js';
import { config } from '../config/index.js';
import { scanFormsInFrame } from './dom-scan.js';
import { chooseOption, digitsOnly, evaluateForm, type FieldRole, type FormEvaluation } from './form-fields.js';
import { dismissOverlays, settle } from './browser.js';
import { findInteractiveCaptcha } from './blockers.js';
import { snapshotBeforeSubmit, verifySubmission, type VerificationResult } from './verification.js';
import { BlockedError, errorMessage } from '../utils/errors.js';
import { sameSite } from '../utils/url.js';
import { clean, sleep, truncate } from '../utils/text.js';

const MIN_FORM_SCORE = 60;

/** Buttons and links on a VDP that usually open the lead form. */
const CTA_PATTERNS: Array<[RegExp, number]> = [
  [/(check|confirm|request) availability/i, 60],
  [/(get|request|unlock|reveal) (an? )?(e-?price|internet price|our best price|today'?s price|your price|best price|price|quote)/i, 55],
  [/(request|get) (more )?info(rmation)?/i, 55],
  [/(ask|have) a question/i, 50],
  [/\b(contact|email) (us|dealer|seller)\b/i, 40],
  [/\b(i'?m interested|inquire|enquire|send (me|an?) (inquiry|message))\b/i, 45],
  [/\b(lock in|price alert|make an offer)\b/i, 25],
  [/\b(schedule|book) (a )?test drive\b/i, 20],
];
const CTA_EXCLUDE = /(trade|financ|credit|pre-?qual|apply|payment|calculat|lease|service|parts|share|print|compare|save|chat|text|call|directions|sms)/i;

export interface InquiryOutcome {
  report: InquiryReport;
  verification?: VerificationResult;
  /** The page the form was submitted on (may differ from the VDP when a CTA navigated). */
  pageUrl: string;
}

interface LocatedForm {
  frame: Frame;
  evaluation: FormEvaluation;
  /** Text of the button that opened the form, if one was clicked. */
  openedBy?: string;
}

/** Scans every frame for forms and returns the best inquiry form, if any. */
export async function findBestForm(page: Page): Promise<LocatedForm | null> {
  // A visible form always wins over a hidden one (e.g. a hidden page form vs. a freshly opened modal).
  let bestVisible: LocatedForm | null = null;
  let bestHidden: LocatedForm | null = null;
  const frames = page.frames();
  for (let i = 0; i < frames.length; i++) {
    const frame = frames[i]!;
    if (frame.isDetached()) continue;
    const forms = await scanFormsInFrame(frame, i);
    for (const form of forms) {
      const evaluation = evaluateForm(form);
      if (evaluation.score < MIN_FORM_SCORE) continue;
      if (form.visible) {
        if (!bestVisible || evaluation.score > bestVisible.evaluation.score) bestVisible = { frame, evaluation };
      } else if (!bestHidden || evaluation.score > bestHidden.evaluation.score) bestHidden = { frame, evaluation };
    }
  }
  return bestVisible ?? bestHidden;
}

/** Scrolls through the page so lazy-loaded forms and iframes render. */
async function revealLazyContent(page: Page): Promise<void> {
  for (let i = 0; i < 6; i++) {
    await page.mouse.wheel(0, 1200).catch(() => undefined);
    await sleep(400);
  }
  await page.evaluate(() => window.scrollTo(0, 0)).catch(() => undefined);
  await sleep(500);
}

async function findCtas(page: Page): Promise<Array<{ locator: Locator; text: string; score: number }>> {
  const all = page.locator('a, button, [role="button"], input[type="button"]');
  const count = Math.min(await all.count().catch(() => 0), 600);
  const found: Array<{ locator: Locator; text: string; score: number }> = [];
  for (let i = 0; i < count; i++) {
    const el = all.nth(i);
    const text = clean(
      (await el.innerText({ timeout: 500 }).catch(() => '')) ||
        (await el.getAttribute('aria-label').catch(() => '')) ||
        (await el.getAttribute('value').catch(() => '')) ||
        '',
    );
    if (!text || text.length > 60 || CTA_EXCLUDE.test(text)) continue;
    let score = 0;
    for (const [re, pts] of CTA_PATTERNS) if (re.test(text)) score = Math.max(score, pts);
    if (score === 0) continue;
    const href = (await el.getAttribute('href').catch(() => null)) ?? '';
    if (/^(tel:|mailto:|sms:)/i.test(href)) continue;
    if (!(await el.isVisible().catch(() => false))) continue;
    found.push({ locator: el, text, score });
  }
  // Same text appearing several times (sticky bar + body) is one CTA: keep the first.
  const unique = new Map<string, { locator: Locator; text: string; score: number }>();
  for (const f of found) if (!unique.has(f.text.toLowerCase())) unique.set(f.text.toLowerCase(), f);
  return [...unique.values()].sort((a, b) => b.score - a.score).slice(0, 4);
}

/**
 * Finds the inquiry form on the vehicle page. Looks for a form already on the
 * page first, then clicks "Check availability" style buttons to open one.
 */
export async function detectInquiryForm(ctx: AutomationContext): Promise<LocatedForm | null> {
  const { page } = ctx;
  await dismissOverlays(page);
  let located = await findBestForm(page);
  // A visible test-drive form needs a date/time; prefer "Check availability" style forms when buttons exist.
  const isTestDrive = (l: LocatedForm | null) => !!l && /test drive/i.test(`${l.evaluation.form.heading} ${l.openedBy ?? ''}`);
  if (located?.evaluation.form.visible && !isTestDrive(located)) return located;
  const initial = located;

  await revealLazyContent(page);
  const inline = await findBestForm(page);
  const ctas = await findCtas(page);
  ctx.log(`Found ${ctas.length} inquiry button(s): ${ctas.map((c) => `"${c.text}"`).join(', ') || 'none'}`);
  const vdpUrl = page.url();

  for (const cta of ctas) {
    ctx.checkpoint();
    try {
      const href = await cta.locator.getAttribute('href').catch(() => null);
      if (href && !href.startsWith('#') && !href.startsWith('javascript')) {
        const target = new URL(href, vdpUrl).toString();
        if (!sameSite(target, vdpUrl)) continue;
      }
      ctx.log(`Clicking inquiry button "${cta.text}"`);
      await cta.locator.scrollIntoViewIfNeeded().catch(() => undefined);
      // Opening a form is harmless, so a covered button may be activated directly.
      await cta.locator.click({ timeout: 4000 }).catch(async () => {
        ctx.log(`Inquiry button "${cta.text}" is covered; activating it directly`, 'warn');
        await cta.locator.evaluate((el) => (el as HTMLElement).click());
      });
      // Modal forms and lead iframes can take several seconds to render.
      for (let wait = 0; wait < 8; wait++) {
        await sleep(1000);
        located = await findBestForm(page);
        if (located?.evaluation.form.visible && located.evaluation.form.text !== initial?.evaluation.form.text) {
          return { ...located, openedBy: cta.text };
        }
      }
      if (page.url() !== vdpUrl) {
        await page.goBack({ waitUntil: 'domcontentloaded' }).catch(() => undefined);
        await settle(page, 3000);
      } else {
        await page.keyboard.press('Escape').catch(() => undefined);
      }
    } catch (error) {
      ctx.log(`Inquiry button "${cta.text}" did not open a form: ${errorMessage(error)}`, 'warn');
    }
  }
  if (initial?.evaluation.form.visible) return (await findBestForm(page)) ?? initial;
  if (inline) {
    // A form exists but is collapsed or below the fold: bring it into view.
    const loc = inline.frame.locator(`[data-dla-form="${inline.evaluation.form.uid}"]`);
    await loc.scrollIntoViewIfNeeded().catch(() => undefined);
    return (await findBestForm(page)) ?? inline;
  }
  return null;
}

function valueForRole(role: FieldRole, ctx: AutomationContext): string | null {
  switch (role) {
    case 'firstName':
      return testLead.firstName;
    case 'lastName':
      return testLead.lastName;
    case 'fullName':
      return `${testLead.firstName} ${testLead.lastName}`;
    case 'email':
    case 'emailConfirm':
      return testLead.email;
    case 'phone':
      return testLead.phone;
    case 'zip':
      return ctx.dealer.zip ?? testLead.fallbackZip ?? null;
    case 'comments':
      return testLead.comments;
    default:
      return null;
  }
}

async function fillText(locator: Locator, value: string, role: FieldRole): Promise<string> {
  await locator.scrollIntoViewIfNeeded().catch(() => undefined);
  await locator.fill(value);
  let actual = await locator.inputValue().catch(() => '');
  if (role === 'phone' && digitsOnly(actual).length < 10) {
    // Masked phone inputs reject pasted punctuation: type digits one by one.
    await locator.fill('');
    await locator.click();
    await locator.pressSequentially(digitsOnly(value), { delay: 40 });
    actual = await locator.inputValue().catch(() => '');
  } else if (actual.trim() === '' && value) {
    await locator.click();
    await locator.pressSequentially(value, { delay: 25 });
    actual = await locator.inputValue().catch(() => '');
  }
  await locator.blur().catch(() => undefined);
  return actual;
}

/** Fills the chosen form with the configured test lead and returns what was filled. */
export async function fillInquiryForm(
  ctx: AutomationContext,
  located: LocatedForm,
): Promise<{ filled: FilledField[]; missingRequired: string[] }> {
  const { frame, evaluation } = located;
  const filled: FilledField[] = [];
  const missingRequired: string[] = [];
  const radioGroupsDone = new Set<string>();

  for (const field of evaluation.form.fields) {
    if (!field.visible) continue;
    const role = evaluation.roles.get(field.uid) ?? 'unknown';
    const locator = frame.locator(`[data-dla-field="${field.uid}"]`);
    const label = clean(field.label || field.placeholder || field.name || field.idAttr || field.type);
    try {
      if (field.type === 'checkbox') {
        if (role === 'consent' || field.required) {
          await locator.check({ timeout: 3000 }).catch(async () => locator.click({ force: true }));
          filled.push({ role: 'consent', name: label, value: 'checked' });
        }
        continue;
      }
      if (field.type === 'radio') {
        const group = field.name || field.uid;
        if (radioGroupsDone.has(group)) continue;
        const groupFields = evaluation.form.fields.filter((f) => f.type === 'radio' && (f.name || f.uid) === group);
        const groupRequired = groupFields.some((f) => f.required);
        if (role === 'consentChoice' || groupFields.some((f) => evaluation.roles.get(f.uid) === 'consentChoice')) {
          // SMS/marketing consent radios: leave optional ones alone; for required ones pick the decline option.
          radioGroupsDone.add(group);
          if (!groupRequired) continue;
          const decline = groupFields.find((f) => /(^\s*no\b|\bno,|do not|don'?t|decline|opt.?out)/i.test(f.label));
          const pick = decline ?? groupFields[0]!;
          await frame.locator(`[data-dla-field="${pick.uid}"]`).check({ timeout: 3000 }).catch(() => undefined);
          filled.push({ role: 'consentChoice', name: group, value: clean(pick.label) || 'selected' });
          continue;
        }
        const preferEmail = groupFields.find((f) => /e-?mail/i.test(`${f.label} ${f.idAttr}`));
        if (role === 'contactPreference' || groupRequired || preferEmail) {
          const pick = preferEmail ?? field;
          await frame.locator(`[data-dla-field="${pick.uid}"]`).check({ timeout: 3000 }).catch(() => undefined);
          filled.push({ role: 'contactPreference', name: group, value: clean(pick.label) || 'selected' });
          radioGroupsDone.add(group);
        }
        continue;
      }
      if (field.tag === 'select') {
        const current = await locator.inputValue().catch(() => '');
        if (role === 'contactPreference' || (field.required && !current)) {
          const option = chooseOption(field.options, role);
          if (option !== null) {
            await locator.selectOption(option);
            filled.push({ role, name: label, value: option });
          } else missingRequired.push(label);
        }
        continue;
      }
      const value = valueForRole(role, ctx);
      if (value === null) {
        if (field.required) missingRequired.push(label);
        continue;
      }
      const actual = await fillText(locator, value, role);
      filled.push({ role, name: label, value: actual });
    } catch (error) {
      ctx.log(`Could not fill field "${label}" (${role}): ${errorMessage(error)}`, 'warn');
      if (field.required) missingRequired.push(label);
    }
  }
  return { filled, missingRequired };
}

const LEAD_REQUEST_EXCLUDE = /(google|facebook|doubleclick|analytics|hotjar|clarity|segment|bing|tiktok|pinterest|newrelic|nr-data|sentry|datadog|optimizely|fullstory|chat|gubagoo|activengage|podium|livechat|cookie|consent|onetrust)/i;

function carriesLead(request: Request): boolean {
  const body = request.postData() ?? '';
  const url = request.url();
  const haystack = `${url}\n${body}`.toLowerCase();
  const email = testLead.email.toLowerCase();
  return (
    haystack.includes(email) ||
    haystack.includes(encodeURIComponent(email)) ||
    haystack.includes(digitsOnly(testLead.phone))
  );
}

/**
 * Finds the form's submit button right before submitting (modals often render
 * it late, or put it in a footer outside the <form>) and tags it.
 */
async function tagSubmitButton(frame: Frame, formUid: string): Promise<string | null> {
  return frame
    .evaluate((uid: string) => {
      document.querySelectorAll('[data-dla-submit-final]').forEach((el) => el.removeAttribute('data-dla-submit-final'));
      const root = document.querySelector(`[data-dla-form="${uid}"]`);
      if (!root) return null;
      const textOf = (el: Element) => ((el as HTMLElement).innerText || (el as HTMLInputElement).value || el.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim();
      const shown = (el: Element) => {
        const r = (el as HTMLElement).getBoundingClientRect();
        const st = getComputedStyle(el as HTMLElement);
        return r.width > 0 && r.height > 0 && st.visibility !== 'hidden' && st.display !== 'none';
      };
      const bad = /(cancel|close|back|reset|clear|prev|previous|no thanks|×|✕|search|chat|text us|call)/i;
      const good = /(submit|send|request|get|check|confirm|contact|inquire|unlock|continue|go|schedule|reserve)/i;
      const scopes: Element[] = [root];
      const dialog = root.closest('[role="dialog"], [aria-modal="true"], .modal, [class*="modal" i]');
      if (dialog) scopes.push(dialog);
      if (root.id) document.querySelectorAll(`[form="${CSS.escape(root.id)}"]`).forEach((el) => scopes.push(el.parentElement ?? el));
      let best: { el: Element; score: number; text: string } | null = null;
      for (const scope of scopes) {
        for (const el of Array.from(scope.querySelectorAll('button, input[type="submit"], input[type="button"], [role="button"], a[class*="submit" i], a[class*="btn" i]'))) {
          if (!shown(el)) continue;
          const text = textOf(el).slice(0, 60);
          if (bad.test(text)) continue;
          const type = (el.getAttribute('type') || '').toLowerCase();
          const inside = root.contains(el);
          const score = (type === 'submit' ? 20 : 0) + (good.test(text) ? 15 : 0) + (inside ? 10 : 0);
          if (score < 15) continue;
          if (!best || score > best.score) best = { el, score, text };
        }
        if (best && scope === root) break;
      }
      if (!best) return null;
      best.el.setAttribute('data-dla-submit-final', '1');
      return best.text || 'submit';
    }, formUid)
    .catch(() => null);
}


/**
 * Submits the form exactly once and verifies the result. The submit is never
 * retried after a click, because a second click could send a duplicate lead.
 */
export async function submitInquiry(
  ctx: AutomationContext,
  located: LocatedForm,
  report: InquiryReport,
  beforeSubmitHook: () => Promise<void>,
): Promise<VerificationResult> {
  const { page } = ctx;
  const { frame, evaluation } = located;
  const formSelector = `[data-dla-form="${evaluation.form.uid}"]`;

  const captcha = await findInteractiveCaptcha(page);
  if (captcha) {
    throw new BlockedError('CAPTCHA', `The inquiry form requires solving a ${captcha}; automation stops here.`, page.url());
  }

  const submitText = await tagSubmitButton(frame, evaluation.form.uid);
  ctx.log(submitText ? `Submit button: "${submitText}"` : 'No submit button found near the form', submitText ? 'info' : 'warn');
  const before = await snapshotBeforeSubmit(page);
  const leadRequests: Array<{ url: string; method: string; status?: number }> = [];
  const onRequest = (request: Request) => {
    if (LEAD_REQUEST_EXCLUDE.test(request.url())) return;
    // Third-party beacons (analytics, session replay) can contain form data too: only count
    // requests to the dealer's own site or the form's host, or endpoints that look like lead APIs.
    const sameHost = sameSite(request.url(), page.url()) || sameSite(request.url(), frame.url());
    if (!sameHost && !/(lead|form|submit|contact|inquir|enquir|crm|adf)/i.test(new URL(request.url()).pathname)) return;
    // Keep requests that carry the lead's email/phone, plus classic full-page form posts.
    const nativeFormPost = request.method() !== 'GET' && request.resourceType() === 'document';
    if (!carriesLead(request) && !nativeFormPost) return;
    const entry: { url: string; method: string; status?: number } = { url: request.url(), method: request.method() };
    leadRequests.push(entry);
    request
      .response()
      .then((res) => {
        if (res) entry.status = res.status();
      })
      .catch(() => undefined);
  };
  page.on('request', onRequest);

  try {
    await beforeSubmitHook();
    report.submitClicked = true;
    report.submissionState = 'SUBMIT_CLICKED';
    if (submitText) {
      const button = frame.locator('[data-dla-submit-final="1"]').first();
      await button.scrollIntoViewIfNeeded().catch(() => undefined);
      try {
        // trial: wait for actionability without clicking, so a timeout here never means a click happened.
        await button.click({ timeout: 6000, trial: true });
        await button.click({ timeout: 3000 });
      } catch (error) {
        // Something (sticky bar, chat bubble) covers the button, so the mouse click never happened.
        // Activate the button itself once: this runs the site's own handlers (validation, reCAPTCHA).
        if (leadRequests.length > 0) throw error;
        ctx.log(`Submit button is covered or not clickable (${errorMessage(error)}); activating it directly once`, 'warn');
        await button.evaluate((el) => (el as HTMLElement).click());
      }
    } else {
      ctx.log('No submit button identified; submitting the form element', 'warn');
      await frame.locator(formSelector).evaluate((el) => {
        if (el instanceof HTMLFormElement) el.requestSubmit();
        else throw new Error('No <form> element to submit');
      });
    }

    const verification = await verifySubmission({
      page,
      formFrame: frame,
      formSelector,
      before,
      timeoutMs: config.browser.confirmationTimeoutMs,
      leadRequests: () => leadRequests,
    });
    report.submissionRequests = leadRequests.map((r) => ({ ...r }));
    const validationFailed = verification.evidence.some((e) => e.kind === 'VALIDATION_ERROR');
    if (validationFailed && !verification.confirmed) {
      // The site rejected the input: a 200 for the page's own POST does not mean the lead was accepted.
      report.submissionState = leadRequests.length > 0 ? 'REQUEST_SENT' : 'SUBMIT_CLICKED';
    } else if (leadRequests.some((r) => r.status !== undefined && r.status < 400)) report.submissionState = 'REQUEST_ACCEPTED';
    else if (leadRequests.length > 0) report.submissionState = 'REQUEST_SENT';
    if (verification.confirmed) report.submissionState = 'CONFIRMED';
    return verification;
  } finally {
    page.off('request', onRequest);
  }
}

export function describeForm(located: LocatedForm): string {
  const f = located.evaluation.form;
  const roles = [...new Set(located.evaluation.roles.values())].filter((r) => r !== 'unknown').join(', ');
  const title = f.heading || located.openedBy || 'untitled form';
  return `"${truncate(title, 80)}" with fields: ${roles} (score ${located.evaluation.score})`;
}

export function formLocation(page: Page, located: LocatedForm): string {
  if (located.frame === page.mainFrame()) return located.evaluation.form.inDialog ? 'modal dialog on page' : 'on page';
  return `iframe ${truncate(located.frame.url(), 120)}`;
}
