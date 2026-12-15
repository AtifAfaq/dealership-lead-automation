import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import type { Job } from '../../core/models/automation.models';
import { StatusBadge } from '../../shared/status-badge/status-badge';

const OUTCOME_COPY: Record<string, { title: string; body: string }> = {
  SUCCESS: { title: 'Inquiry confirmed', body: 'The inquiry was submitted and the dealership explicitly acknowledged it.' },
  BLOCKED: { title: 'Blocked', body: 'The website prevented automation (CAPTCHA, bot protection or another blocker). Nothing was bypassed.' },
  NO_CONFIRMATION: { title: 'No confirmation', body: 'The form submission was attempted, but no reliable confirmation was detected.' },
  FAILED: { title: 'Failed', body: 'The automation could not complete the workflow.' },
};

@Component({
  selector: 'app-result-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [StatusBadge],
  templateUrl: './result-panel.html',
})
export class ResultPanel {
  readonly job = input.required<Job>();
  readonly reportUrl = input<string | null>(null);
  readonly runAnother = output<void>();

  readonly isDryRun = computed(() => this.job().dryRun && this.job().outcome === 'NO_CONFIRMATION');
  readonly outcomeKey = computed(() => (this.isDryRun() ? 'DRY_RUN' : (this.job().outcome ?? this.job().status)));
  readonly copy = computed(() =>
    this.isDryRun()
      ? { title: 'Dry run finished', body: 'The inquiry form was found and filled. It was intentionally not submitted.' }
      : (OUTCOME_COPY[this.job().outcome ?? 'FAILED'] ?? OUTCOME_COPY['FAILED']),
  );
  readonly duration = computed(() => {
    const ms = this.job().durationMs ?? 0;
    const s = Math.round(ms / 1000);
    return s >= 60 ? `${Math.floor(s / 60)}m ${s % 60}s` : `${s}s`;
  });
  readonly submissionLabel = computed(() => {
    const inquiry = this.job().result.inquiry;
    if (!inquiry) return 'Not attempted (no form reached)';
    const labels: Record<string, string> = {
      NOT_ATTEMPTED: 'Not attempted',
      FORM_FILLED: inquiry.dryRun ? 'Form filled (dry run, not submitted)' : 'Form filled, not submitted',
      SUBMIT_CLICKED: 'Submit clicked, no lead request observed',
      REQUEST_SENT: 'Submission request sent',
      REQUEST_ACCEPTED: 'Submission request accepted by the server',
      CONFIRMED: 'Submitted and explicitly confirmed',
    };
    return labels[inquiry.submissionState] ?? inquiry.submissionState;
  });
  readonly strongEvidence = computed(() => this.job().result.confirmation?.evidence.filter((e) => e.strong) ?? []);
  readonly otherEvidence = computed(() => this.job().result.confirmation?.evidence.filter((e) => !e.strong) ?? []);
}
