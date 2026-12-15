import { HttpErrorResponse } from '@angular/common/http';
import { DestroyRef, Injectable, computed, inject, signal } from '@angular/core';
import { Subscription, timer, switchMap, catchError, of, EMPTY } from 'rxjs';
import { AutomationApiService } from './automation-api.service';
import { APP_CONFIG } from './app-config';
import { TERMINAL_STATUSES, type Job } from '../models/automation.models';

export type ViewState = 'idle' | 'starting' | 'processing' | 'finished';

const JOB_KEY = 'dlt.activeJobId';

/**
 * Signal-based state for one automation run: starts a job, polls its status
 * every 2 seconds, and stops polling when the job reaches a final state.
 */
@Injectable({ providedIn: 'root' })
export class AutomationStore {
  private readonly api = inject(AutomationApiService);
  private readonly config = inject(APP_CONFIG);
  private polling?: Subscription;
  private consecutiveErrors = 0;

  readonly job = signal<Job | null>(null);
  readonly error = signal<string | null>(null);
  readonly starting = signal(false);
  readonly submittedUrl = signal<string>('');

  readonly view = computed<ViewState>(() => {
    const job = this.job();
    if (this.starting()) return 'starting';
    if (!job) return 'idle';
    return TERMINAL_STATUSES.has(job.status) ? 'finished' : 'processing';
  });

  readonly progress = computed(() => {
    const stages = this.job()?.stages ?? [];
    if (!stages.length) return 0;
    const done = stages.filter((s) => s.status === 'DONE' || s.status === 'SKIPPED').length;
    const running = stages.some((s) => s.status === 'RUNNING') ? 0.5 : 0;
    return Math.round(((done + running) / stages.length) * 100);
  });

  readonly reportUrl = computed(() => {
    const job = this.job();
    return job ? this.api.reportUrl(job.id) : null;
  });

  constructor() {
    inject(DestroyRef).onDestroy(() => this.stopPolling());
    // Resume a job after a page reload so progress is never lost.
    const saved = typeof sessionStorage !== 'undefined' ? sessionStorage.getItem(JOB_KEY) : null;
    if (saved) this.poll(saved);
  }

  start(url: string, dryRun: boolean): void {
    this.reset();
    this.starting.set(true);
    this.submittedUrl.set(url);
    this.api.start(url, dryRun).subscribe({
      next: ({ jobId }) => {
        sessionStorage.setItem(JOB_KEY, jobId);
        this.poll(jobId, true);
      },
      error: (err: unknown) => {
        this.starting.set(false);
        this.error.set(describeError(err));
      },
    });
  }

  reset(): void {
    this.stopPolling();
    this.job.set(null);
    this.error.set(null);
    this.starting.set(false);
    sessionStorage.removeItem(JOB_KEY);
  }

  private poll(jobId: string, fresh = false): void {
    this.stopPolling();
    this.consecutiveErrors = 0;
    this.polling = timer(0, this.config.pollIntervalMs)
      .pipe(
        switchMap(() =>
          this.api.status(jobId).pipe(
            catchError((err: unknown) => {
              this.consecutiveErrors++;
              if (err instanceof HttpErrorResponse && err.status === 404) {
                this.reset();
                if (fresh) this.error.set('The job could not be found on the server.');
                return EMPTY;
              }
              // Tolerate brief network blips; surface the error after several failures.
              if (this.consecutiveErrors >= 5) this.error.set(`Lost contact with the server: ${describeError(err)}`);
              return of(null);
            }),
          ),
        ),
      )
      .subscribe((job) => {
        if (!job) return;
        this.consecutiveErrors = 0;
        this.error.set(null);
        this.starting.set(false);
        this.job.set(job);
        if (TERMINAL_STATUSES.has(job.status)) {
          this.stopPolling();
          sessionStorage.removeItem(JOB_KEY);
        }
      });
  }

  private stopPolling(): void {
    this.polling?.unsubscribe();
    this.polling = undefined;
  }
}

export function describeError(err: unknown): string {
  if (err instanceof HttpErrorResponse) {
    if (err.status === 0) return 'The automation server is unreachable. It may be starting up; try again in a minute.';
    const body = err.error as { error?: string } | null;
    return body?.error ?? `Server error (HTTP ${err.status}).`;
  }
  return err instanceof Error ? err.message : 'Unexpected error.';
}
