import express, { type NextFunction, type Request, type Response } from 'express';
import cors from 'cors';
import path from 'node:path';
import { config } from './config/index.js';
import { automationRouter } from './routes/automation.routes.js';
import { healthRouter } from './routes/health.routes.js';
import { HttpError } from './utils/errors.js';
import { createLogger } from './utils/logger.js';
import type { ApiError } from './types/index.js';

const log = createLogger('http');

export function createApp() {
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  const allowAll = config.allowedOrigins.includes('*');
  app.use(
    cors({
      origin: (origin, callback) => {
        if (!origin || allowAll || config.allowedOrigins.includes(origin)) return callback(null, true);
        return callback(null, false);
      },
    }),
  );
  app.use(express.json({ limit: '10kb' }));

  app.get('/', (_req, res) => {
    res.json({ name: 'Dealership Lead Tester API', health: '/api/health', start: 'POST /api/automation/start' });
  });
  app.use('/api/health', healthRouter);
  app.use('/api/automation', automationRouter);
  app.use(
    '/artifacts',
    express.static(path.join(config.dataDir, 'artifacts'), { fallthrough: false, maxAge: '1h', dotfiles: 'deny' }),
  );

  app.use((_req, res) => {
    res.status(404).json({ error: 'Not found', code: 'NOT_FOUND' } satisfies ApiError);
  });

  app.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (error instanceof HttpError) {
      res.status(error.status).json({ error: error.message, code: error.code } satisfies ApiError);
      return;
    }
    const status = (error as { status?: number }).status;
    if (status && status >= 400 && status < 500) {
      res.status(status).json({ error: (error as Error).message, code: 'BAD_REQUEST' } satisfies ApiError);
      return;
    }
    log.error('Unhandled error', error);
    res.status(500).json({ error: 'Internal server error', code: 'INTERNAL' } satisfies ApiError);
  });
  return app;
}
