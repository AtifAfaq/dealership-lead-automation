import { Router } from 'express';
import { automationService } from '../services/automation-service.js';

export const healthRouter = Router();

healthRouter.get('/', (_req, res) => {
  res.json({
    status: 'ok',
    queue: { waiting: automationService.queue.size, running: automationService.queue.active },
    time: new Date().toISOString(),
  });
});
