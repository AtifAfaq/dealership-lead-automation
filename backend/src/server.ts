import { createApp } from './app.js';
import { config } from './config/index.js';
import { automationService } from './services/automation-service.js';
import { browserManager } from './automation/browser.js';
import { createLogger } from './utils/logger.js';

const log = createLogger('server');

async function main(): Promise<void> {
  await automationService.init();
  const app = createApp();
  const server = app.listen(config.port, () => {
    log.info(`Dealership Lead Tester API listening on port ${config.port}`);
    log.info(`Allowed origins: ${config.allowedOrigins.join(', ')}`);
  });

  const shutdown = async (signal: string) => {
    log.info(`${signal} received, shutting down`);
    server.close();
    await browserManager.close();
    process.exit(0);
  };
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('unhandledRejection', (reason) => log.error('Unhandled promise rejection', reason));
}

main().catch((error) => {
  log.error('Failed to start server', error);
  process.exit(1);
});
