import { InjectionToken } from '@angular/core';

export interface AppConfig {
  apiBaseUrl: string;
  pollIntervalMs: number;
}

declare global {
  interface Window {
    __env?: Partial<AppConfig>;
  }
}

/**
 * Runtime configuration read from public/env.js, which is generated at build
 * time from the API_BASE_URL environment variable (see scripts/set-env.mjs).
 * This lets Netlify point the same build at any backend.
 */
export const APP_CONFIG = new InjectionToken<AppConfig>('APP_CONFIG', {
  providedIn: 'root',
  factory: () => {
    const env = (typeof window !== 'undefined' && window.__env) || {};
    return {
      apiBaseUrl: (env.apiBaseUrl ?? 'http://localhost:3000').replace(/\/+$/, ''),
      pollIntervalMs: env.pollIntervalMs ?? 2000,
    };
  },
});
