import { ChangeDetectionStrategy, Component, computed, input, output, signal } from '@angular/core';

export interface StartRequest {
  url: string;
  dryRun: boolean;
}

/** Validates a homepage URL the same way the backend does (public http/https host). */
export function validateDealerUrl(raw: string): { url: string | null; error: string | null } {
  const value = raw.trim();
  if (!value) return { url: null, error: 'Enter a dealership homepage URL.' };
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(value) ? value : `https://${value}`;
  try {
    const url = new URL(withScheme);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return { url: null, error: 'Only http and https URLs are supported.' };
    if (!url.hostname.includes('.') || /^(localhost|127\.|10\.|192\.168\.)/.test(url.hostname)) {
      return { url: null, error: 'Enter a public website address, for example https://www.exampledealer.com' };
    }
    return { url: url.toString(), error: null };
  } catch {
    return { url: null, error: 'That does not look like a valid URL.' };
  }
}

@Component({
  selector: 'app-start-form',
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './start-form.html',
})
export class StartForm {
  readonly busy = input(false);
  readonly serverError = input<string | null>(null);
  readonly start = output<StartRequest>();

  readonly url = signal('');
  readonly dryRun = signal(false);
  readonly touched = signal(false);
  readonly validation = computed(() => validateDealerUrl(this.url()));
  readonly showError = computed(() => this.touched() && !!this.validation().error);

  onInput(event: Event): void {
    this.url.set((event.target as HTMLInputElement).value);
  }

  onDryRun(event: Event): void {
    this.dryRun.set((event.target as HTMLInputElement).checked);
  }

  submit(event: Event): void {
    event.preventDefault();
    this.touched.set(true);
    const { url } = this.validation();
    if (!url || this.busy()) return;
    this.start.emit({ url, dryRun: this.dryRun() });
  }
}
