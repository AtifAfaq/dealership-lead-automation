// Writes public/env.js from environment variables so one build can target any backend.
// Netlify: set API_BASE_URL in Site settings > Environment variables.
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const env = {
  apiBaseUrl: process.env.API_BASE_URL || 'http://localhost:3000',
  pollIntervalMs: Number(process.env.POLL_INTERVAL_MS || 2000),
};
const target = fileURLToPath(new URL('../public/env.js', import.meta.url));
writeFileSync(target, `window.__env = ${JSON.stringify(env, null, 2)};\n`);
console.log(`Wrote ${target} (apiBaseUrl=${env.apiBaseUrl})`);
