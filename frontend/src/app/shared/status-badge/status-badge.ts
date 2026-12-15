import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';

const LABELS: Record<string, string> = {
  SUCCESS: 'Success',
  BLOCKED: 'Blocked',
  NO_CONFIRMATION: 'No confirmation',
  FAILED: 'Failed',
  QUEUED: 'Queued',
  RUNNING: 'Running',
  COMPLETED: 'Completed',
  DRY_RUN: 'Dry run',
};

/** Colored pill for a job status or outcome. */
@Component({
  selector: 'app-status-badge',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<span class="badge" [attr.data-tone]="tone()">{{ label() }}</span>`,
})
export class StatusBadge {
  readonly value = input.required<string>();
  readonly label = computed(() => LABELS[this.value()] ?? this.value());
  readonly tone = computed(() => {
    switch (this.value()) {
      case 'SUCCESS':
        return 'success';
      case 'BLOCKED':
      case 'NO_CONFIRMATION':
        return 'warning';
      case 'FAILED':
        return 'danger';
      case 'RUNNING':
      case 'QUEUED':
        return 'info';
      default:
        return 'neutral';
    }
  });
}
