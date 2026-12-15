import { describe, expect, it } from 'vitest';
import { scoreInventoryLink } from '../src/automation/discovery.js';
import { rankCandidates, scoreListingLink } from '../src/automation/inventory.js';
import { classifyField, evaluateForm, chooseOption, type FieldDescriptor, type FormDescriptor } from '../src/automation/form-fields.js';
import { isConfirmationText } from '../src/automation/verification.js';
import { mostCommonZip } from '../src/automation/dealer-info.js';
import { normalizeHomepageUrl, siteKey } from '../src/utils/url.js';
import { extractVin, pickPrice } from '../src/utils/text.js';

const link = (href: string, text: string) => ({ href, text, ariaLabel: '', title: '', inNav: true });

describe('inventory link scoring', () => {
  it('prefers new inventory over used, service and specials', () => {
    const newInv = scoreInventoryLink(link('https://d.com/new-inventory/index.htm', 'New Inventory'));
    const used = scoreInventoryLink(link('https://d.com/used-inventory/index.htm', 'Used Inventory'));
    const service = scoreInventoryLink(link('https://d.com/service/', 'Schedule Service'));
    const specials = scoreInventoryLink(link('https://d.com/new-specials/', 'New Vehicle Specials'));
    expect(newInv).toBeGreaterThan(60);
    expect(used).toBeLessThan(0);
    expect(service).toBeLessThan(0);
    expect(newInv).toBeGreaterThan(specials);
  });

  it('recognizes platform URL conventions', () => {
    expect(scoreInventoryLink(link('https://d.com/searchnew.aspx', 'Shop'))).toBeGreaterThanOrEqual(30);
    expect(scoreInventoryLink(link('https://d.com/inventory?type=new', 'Browse'))).toBeGreaterThanOrEqual(30);
    expect(scoreInventoryLink(link('https://d.com/new-vehicles/', 'View All New Vehicles'))).toBeGreaterThan(80);
  });
});

describe('vehicle listing detection', () => {
  it('scores VIN detail links high and filter links low', () => {
    expect(scoreListingLink({ href: 'https://d.com/new/Toyota/2025-Toyota-Camry-abc-4T1C11AK5RU123456.htm', text: '2025 Toyota Camry', cardText: '' })).toBeGreaterThan(60);
    expect(scoreListingLink({ href: 'https://d.com/new-inventory/index.htm?model=Camry', text: 'Camry', cardText: '' })).toBeLessThan(40);
    expect(scoreListingLink({ href: 'https://d.com/inventory/used-2020-honda-accord-1HGCV1F34LA654321/', text: 'View', cardText: 'Used 2020 Honda' })).toBeLessThan(40);
  });

  it('dedupes and ranks candidates', () => {
    const ranked = rankCandidates(
      [
        { href: '/vehicle-details/new-2025-ford-f-150-1FTFW1E50SFA00001', text: 'View', cardText: '2025 Ford F-150 XLT\n$52,000' },
        { href: '/vehicle-details/new-2025-ford-f-150-1FTFW1E50SFA00001', text: '2025 Ford F-150 XLT', cardText: '2025 Ford F-150 XLT\n$52,000' },
      ],
      'https://d.com/new-inventory/',
    );
    expect(ranked).toHaveLength(1);
    expect(ranked[0]!.title).toContain('2025 Ford F-150');
    expect(ranked[0]!.price).toBe('$52,000');
  });
});

const field = (overrides: Partial<FieldDescriptor>): FieldDescriptor => ({
  uid: Math.random().toString(36),
  tag: 'input',
  type: 'text',
  name: '',
  idAttr: '',
  placeholder: '',
  ariaLabel: '',
  autocomplete: '',
  label: '',
  required: false,
  visible: true,
  options: [],
  ...overrides,
});

describe('form field classification', () => {
  it.each([
    [{ name: 'firstName' }, 'firstName'],
    [{ label: 'Last Name*' }, 'lastName'],
    [{ name: 'contact[email]', type: 'email' }, 'email'],
    [{ placeholder: 'Confirm Email' }, 'emailConfirm'],
    [{ name: 'phone_number', type: 'tel' }, 'phone'],
    [{ placeholder: 'Zip Code' }, 'zip'],
    [{ label: 'Zip Code', type: 'tel', name: 'zip' }, 'zip'],
    [{ tag: 'textarea' as const, name: 'msg' }, 'comments'],
    [{ label: 'Your Name' }, 'fullName'],
    [{ label: 'Social Security Number' }, 'sensitive'],
    [{ name: 'website' }, 'unknown'],
    [{ type: 'checkbox', label: 'I agree to the privacy policy' }, 'consent'],
    [{ label: 'Middle Name' }, 'unknown'],
    [{ type: 'checkbox', label: 'Yes, send me marketing/promotional SMS' }, 'unknown'],
    [{ type: 'checkbox', label: 'No, I do not want SMS' }, 'unknown'],
    [{ type: 'radio', label: 'Yes, I consent to receive text messages' }, 'consentChoice'],
  ])('%o -> %s', (overrides, role) => {
    expect(classifyField(field(overrides))).toBe(role);
  });

  it('rejects credit applications and accepts lead forms', () => {
    const base: Omit<FormDescriptor, 'fields' | 'heading'> = { uid: 'f', frameIndex: 0, frameUrl: '', isFormTag: true, visible: true, inDialog: false, text: '', submitUids: [{ uid: 'b', text: 'Submit', type: 'submit' }] };
    const lead = evaluateForm({ ...base, heading: 'Check Availability', fields: [field({ name: 'first_name' }), field({ name: 'last_name' }), field({ type: 'email', name: 'email' }), field({ type: 'tel', name: 'phone' })] });
    const credit = evaluateForm({ ...base, heading: 'Credit Application', fields: [field({ name: 'first_name' }), field({ type: 'email', name: 'email' }), field({ label: 'SSN' })] });
    expect(lead.score).toBeGreaterThanOrEqual(60);
    expect(credit.score).toBeLessThan(60);
  });

  it('prefers email as contact preference', () => {
    expect(chooseOption([{ value: '', text: 'Select' }, { value: 'p', text: 'Phone' }, { value: 'e', text: 'Email' }], 'contactPreference')).toBe('e');
  });
});

describe('confirmation text', () => {
  it.each([
    'Thank you! Your request has been received.',
    'Thanks for your inquiry, a sales consultant will contact you shortly.',
    'Your message has been sent successfully.',
    'Success!',
    'We will be in touch soon.',
  ])('accepts "%s"', (text) => expect(isConfirmationText(text)).toBe(true));

  it.each([
    'Thank you for visiting our dealership',
    'By submitting this form you agree to be contacted',
    'Value your trade',
    'Please enter a valid email',
  ])('rejects "%s"', (text) => expect(isConfirmationText(text)).toBe(false));
});

describe('utilities', () => {
  it('normalizes URLs and blocks private targets', () => {
    expect(normalizeHomepageUrl('exampledealer.com')).toBe('https://exampledealer.com/');
    expect(normalizeHomepageUrl('http://localhost:3000')).toBeNull();
    expect(normalizeHomepageUrl('http://192.168.1.4')).toBeNull();
    expect(normalizeHomepageUrl('ftp://dealer.com')).toBeNull();
    expect(siteKey('https://www.dealer.com/x')).toBe('dealer.com');
  });

  it('extracts VINs and ZIPs', () => {
    expect(extractVin('/new/2025-Toyota-Camry-4T1C11AK5RU123456.htm')).toBe('4T1C11AK5RU123456');
    expect(extractVin('/inventory/aaaaaaaaaaaaaaaaa')).toBeUndefined();
    expect(pickPrice('Save $2,275 today! MSRP $34,120 Sale Price $31,845')).toBe('$34,120');
    expect(pickPrice('Discount $2,275 Total $31,845')).toBe('$31,845');
    expect(mostCommonZip('Visit us at 100 Main St, Houston, TX 77074. Houston, TX 77074')).toBe('77074');
  });
});
