import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import type { Job } from '../../core/models/automation.models';
import { StatusBadge } from '../../shared/status-badge/status-badge';

@Component({
  selector: 'app-progress-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [StatusBadge],
  templateUrl: './progress-panel.html',
})
export class ProgressPanel {
  readonly job = input.required<Job>();
  readonly progress = input(0);
  readonly error = input<string | null>(null);

  readonly currentStage = computed(() => this.job().stages.find((s) => s.status === 'RUNNING'));
  readonly recentLogs = computed(() => this.job().logs.slice(-6).reverse());
}
