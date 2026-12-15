import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { APP_CONFIG } from './app-config';
import type { Job, StartResponse } from '../models/automation.models';

/** Thin HttpClient wrapper around the backend REST API. */
@Injectable({ providedIn: 'root' })
export class AutomationApiService {
  private readonly http = inject(HttpClient);
  private readonly config = inject(APP_CONFIG);

  start(url: string, dryRun: boolean): Observable<StartResponse> {
    return this.http.post<StartResponse>(`${this.config.apiBaseUrl}/api/automation/start`, { url, dryRun });
  }

  status(jobId: string): Observable<Job> {
    return this.http.get<Job>(`${this.config.apiBaseUrl}/api/automation/status/${encodeURIComponent(jobId)}`);
  }

  reportUrl(jobId: string): string {
    return `${this.config.apiBaseUrl}/api/automation/report/${encodeURIComponent(jobId)}`;
  }
}
