import { Router } from 'express';
import { getReport, getStatus, listJobs, startAutomation } from '../controllers/automation.controller.js';

export const automationRouter = Router();

automationRouter.post('/start', startAutomation);
automationRouter.get('/status/:jobId', getStatus);
automationRouter.get('/report/:jobId', getReport);
automationRouter.get('/jobs', listJobs);
