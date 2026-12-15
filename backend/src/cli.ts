/**
 * Command-line runner used for local testing: runs one dealership URL through
 * the same service the API uses and prints the final report.
 *
 *   npm run cli -- https://www.exampledealer.com            (real submission)
 *   npm run cli -- https://www.exampledealer.com --dry-run  (never clicks submit)
 */
import { automationService } from './services/automation-service.js';
import { browserManager } from './automation/browser.js';
import { sleep } from './utils/text.js';

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const url = args.find((a) => !a.startsWith('--'));
  if (!url) {
    console.error('Usage: npm run cli -- <dealership-url> [--dry-run]');
    process.exit(2);
  }
  await automationService.init();
  const job = automationService.start(url, args.includes('--dry-run'));
  console.log(`Job ${job.id} started for ${job.url}${job.dryRun ? ' (dry run)' : ''}`);
  while (!job.finishedAt) await sleep(1000);
  await sleep(500);
  const { logs: _logs, ...summary } = job;
  console.log(JSON.stringify(summary, null, 2));
  console.log(`\nRESULT: ${job.outcome} (${job.status}) in ${((job.durationMs ?? 0) / 1000).toFixed(1)}s`);
  await browserManager.close();
}

main().catch(async (error) => {
  console.error(error instanceof Error ? error.message : error);
  await browserManager.close();
  process.exit(1);
});
