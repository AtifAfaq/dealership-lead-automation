import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { AutomationStore } from './core/services/automation-store';
import { StartForm, type StartRequest } from './features/start-form/start-form';
import { ProgressPanel } from './features/progress-panel/progress-panel';
import { ResultPanel } from './features/result-panel/result-panel';

@Component({
  selector: 'app-root',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [StartForm, ProgressPanel, ResultPanel],
  template: `
    <main class="shell">
      <header class="hero">
        <h1>Dealership Lead Tester</h1>
        <p>
          Enter a dealership homepage. The backend finds the new-vehicle inventory, opens a vehicle, submits a test
          inquiry and reports whether the dealership confirmed receipt.
        </p>
      </header>

      @switch (store.view()) {
        @case ('processing') {
          <app-progress-panel [job]="store.job()!" [progress]="store.progress()" [error]="store.error()" />
        }
        @case ('finished') {
          <app-result-panel [job]="store.job()!" [reportUrl]="store.reportUrl()" (runAnother)="store.reset()" />
        }
        @default {
          <app-start-form [busy]="store.view() === 'starting'" [serverError]="store.error()" (start)="onStart($event)" />
        }
      }
    </main>
  `,
})
export class App {
  protected readonly store = inject(AutomationStore);

  onStart(request: StartRequest): void {
    this.store.start(request.url, request.dryRun);
  }
}
