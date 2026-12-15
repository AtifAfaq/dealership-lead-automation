/**
 * Pure helpers that classify form fields and score forms. They operate on
 * plain descriptors collected from the DOM, so they are easy to unit test.
 */

export type FieldRole =
  | 'firstName'
  | 'lastName'
  | 'fullName'
  | 'email'
  | 'emailConfirm'
  | 'phone'
  | 'zip'
  | 'comments'
  | 'consent'
  | 'contactPreference'
  | 'consentChoice'
  | 'sensitive'
  | 'unknown';

export interface FieldDescriptor {
  uid: string;
  tag: 'input' | 'select' | 'textarea';
  type: string;
  name: string;
  idAttr: string;
  placeholder: string;
  ariaLabel: string;
  autocomplete: string;
  label: string;
  required: boolean;
  visible: boolean;
  options: Array<{ value: string; text: string }>;
}

export interface FormDescriptor {
  uid: string;
  frameIndex: number;
  frameUrl: string;
  isFormTag: boolean;
  visible: boolean;
  inDialog: boolean;
  heading: string;
  text: string;
  fields: FieldDescriptor[];
  submitUids: Array<{ uid: string; text: string; type: string }>;
}

export function fieldText(f: FieldDescriptor): string {
  return `${f.label} ${f.name} ${f.idAttr} ${f.placeholder} ${f.ariaLabel} ${f.autocomplete}`
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/[_\-[\].]+/g, ' ')
    .toLowerCase();
}

/** Optional marketing opt-ins and explicit "no" choices. */
export const MARKETING_OR_DECLINE = /(marketing|promotion|promotional|newsletter|special offers|sms|text messag|texts\b|autodial|^\s*no\b|\bno,|do not|don'?t|opt.?out|decline)/;

const SENSITIVE = /\b(ssn|social security|date of birth|birth ?date|dob|income|salary|employer|password|card number|cvv|routing|account number|driver'?s? license|monthly (rent|payment))\b/;

export function classifyField(f: FieldDescriptor): FieldRole {
  const t = fieldText(f);
  const type = f.type.toLowerCase();
  if (SENSITIVE.test(t)) return 'sensitive';
  if (/(honeypot|hp_|leave (this )?(field )?(blank|empty)|^\s*(website|url|fax)\b)/.test(t)) return 'unknown';
  if (type === 'checkbox') {
    // Marketing/SMS opt-ins and "No, I do not want..." options are never ticked unless required.
    if (MARKETING_OR_DECLINE.test(t)) return 'unknown';
    return /(agree|consent|terms|privacy|authori[sz]e|acknowledge|accept|permission|opt.?in to (be )?contact)/.test(t) ? 'consent' : 'unknown';
  }
  if (type === 'radio') {
    if (/(agree|consent|sms|text messag|marketing|promot)/.test(t)) return 'consentChoice';
    return /(prefer|contact (method|me by|by)|best way)/.test(t) ? 'contactPreference' : 'unknown';
  }
  if (f.tag === 'select' && /(prefer|contact (method|me by|by)|best way)/.test(t)) return 'contactPreference';
  if (type === 'email' || /e ?mail/.test(t)) {
    return /(confirm|verify|re ?enter|repeat|again)/.test(t) ? 'emailConfirm' : 'email';
  }
  // ZIP inputs often use type="tel" for a numeric keypad, so check ZIP wording before phone.
  if (/\b(zip|postal|post code|zipcode)\b/.test(t) || /zip/.test(t)) return 'zip';
  if (type === 'tel' || /\b(phone|mobile|cell|telephone|tel)\b/.test(t)) return 'phone';
  if (/\b(first ?name|fname|given ?name|first)\b/.test(t) || f.autocomplete === 'given-name') return 'firstName';
  if (/\b(last ?name|lname|surname|family ?name|last)\b/.test(t) || f.autocomplete === 'family-name') return 'lastName';
  if (/\b(middle|initial|suffix|prefix|title|salutation)\b/.test(t)) return 'unknown';
  if (/\b(full ?name|your name|contact name|^name|name)\b/.test(t) && !/(company|business|user|dealer|vehicle|model|trade)/.test(t)) return 'fullName';
  if (f.tag === 'textarea' || /\b(comment|message|question|notes?|inquiry|enquiry|additional|details|tell us)\b/.test(t)) return 'comments';
  return 'unknown';
}

export interface FormEvaluation {
  form: FormDescriptor;
  roles: Map<string, FieldRole>;
  score: number;
  reasons: string[];
}

const INQUIRY_CONTEXT = /(availability|request|inquir|enquir|question|e-?price|contact|interested|get (a )?quote|more info|confirm|unlock|price|offer|get (today'?s|best|your) price)/i;
const WRONG_PURPOSE: Array<[RegExp, number, string]> = [
  [/(credit application|apply for (financing|credit)|pre-?qualif|finance application)/i, -120, 'finance application'],
  [/(sign in|log ?in|create (an )?account|register)/i, -120, 'login form'],
  [/(schedule (a )?service|service appointment|parts request)/i, -60, 'service form'],
  [/(value your trade|trade.?in value|sell (us )?your (car|vehicle))/i, -50, 'trade-in form'],
  [/(newsletter|subscribe|sign up for)/i, -30, 'newsletter'],
  [/\bsearch\b/i, -10, 'search'],
  [/test drive/i, -10, 'test drive form'],
];

/** Scores a form as a vehicle inquiry/contact form. Higher is better; below 60 is rejected. */
export function evaluateForm(form: FormDescriptor): FormEvaluation {
  const roles = new Map<string, FieldRole>();
  const reasons: string[] = [];
  const visibleFields = form.fields.filter((f) => f.visible);
  for (const f of visibleFields) roles.set(f.uid, classifyField(f));
  const has = (role: FieldRole) => [...roles.values()].includes(role);
  let score = 0;
  if (has('firstName') && has('lastName')) score += 30;
  else if (has('fullName') || has('firstName')) score += 25;
  if (has('email')) score += 30;
  if (has('phone')) score += 20;
  if (has('comments')) score += 10;
  if (has('zip')) score += 3;
  const context = `${form.heading} ${form.text}`;
  if (INQUIRY_CONTEXT.test(context)) {
    score += 15;
    reasons.push('inquiry wording');
  }
  if (form.inDialog) score += 5;
  if (form.submitUids.length > 0) score += 5;
  else reasons.push('no submit button found');
  for (const [re, pts, label] of WRONG_PURPOSE) {
    if (re.test(form.heading) || re.test(form.text.slice(0, 300))) {
      score += pts;
      reasons.push(label);
    }
  }
  if (has('sensitive')) {
    score -= 200;
    reasons.push('asks for sensitive personal data');
  }
  if (visibleFields.length > 18) {
    score -= 40;
    reasons.push('too many fields');
  }
  if (!has('email') && !has('phone')) {
    score -= 100;
    reasons.push('no email or phone field');
  }
  if (!has('firstName') && !has('fullName')) {
    score -= 40;
    reasons.push('no name field');
  }
  if (!form.visible) score -= 30;
  return { form, roles, score, reasons };
}

/** Picks the most appropriate option of a select, preferring email as contact method. */
export function chooseOption(options: Array<{ value: string; text: string }>, role: FieldRole): string | null {
  const valid = options.filter((o) => o.value !== '' && !/^(select|choose|please|--|-)/i.test(o.text.trim()));
  if (role === 'contactPreference') {
    const email = valid.find((o) => /e-?mail/i.test(o.text));
    if (email) return email.value;
  }
  return valid[0]?.value ?? null;
}

export function digitsOnly(phone: string): string {
  return phone.replace(/\D/g, '');
}
