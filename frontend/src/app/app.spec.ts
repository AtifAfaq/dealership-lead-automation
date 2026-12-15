import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { App } from './app';
import { validateDealerUrl } from './features/start-form/start-form';

describe('App', () => {
  beforeEach(async () => {
    sessionStorage.clear();
    await TestBed.configureTestingModule({
      imports: [App],
      providers: [provideHttpClient(), provideHttpClientTesting()],
    }).compileComponents();
  });

  it('renders the title and the start form', async () => {
    const fixture = TestBed.createComponent(App);
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('h1')?.textContent).toContain('Dealership Lead Tester');
    expect(el.querySelector('#dealer-url')).toBeTruthy();
    expect(el.querySelector('button[type="submit"]')?.textContent).toContain('Start Automation');
  });
});

describe('validateDealerUrl', () => {
  it('adds https and accepts public hosts', () => {
    expect(validateDealerUrl('exampledealer.com').url).toBe('https://exampledealer.com/');
  });
  it('rejects empty, local and malformed input', () => {
    expect(validateDealerUrl('').error).toBeTruthy();
    expect(validateDealerUrl('http://localhost:3000').error).toBeTruthy();
    expect(validateDealerUrl('ftp://dealer.com').error).toBeTruthy();
  });
});
