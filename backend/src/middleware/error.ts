import type { ErrorRequestHandler } from 'express';
import { ZodError } from 'zod';
import { ApiError } from '../utils/api.js';
import { logger } from '../config/logger.js';

export const errorHandler: ErrorRequestHandler = (error, req, res, _next) => {
  if (error instanceof ZodError) {
    const issue = error.issues[0];
    const field = issue?.path?.join('.') || 'values';
    const messages: Record<string, string> = { scheduledStart: 'Check start date', scheduledEnd: 'Check end date', title: 'Task name required', memberIds: 'Select employees', stockItems: 'Stock items invalid', checklist: 'Checklist invalid' };
    const message = (issue?.path?.[0] ? messages[String(issue.path[0])] : undefined) ?? `Check ${field.replaceAll('_', ' ')}`;
    res.status(400).json({ success: false, error: { code: 'VALIDATION_ERROR', message, details: error.flatten() }, requestId: req.headers['x-request-id'] });
    return;
  }
  if (error instanceof ApiError) {
    res.status(error.status).json({ success: false, error: { code: error.code, message: error.message, details: error.details }, requestId: req.headers['x-request-id'] });
    return;
  }
  logger.error({ err: error, requestId: req.headers['x-request-id'] }, 'Unhandled request error');
  if (['P2024','P2028','P1001','P1017'].includes(error?.code)) {
    res.status(503).json({ success: false, error: { code: 'DATABASE_UNAVAILABLE', message: 'Database busy. Check and retry.' }, requestId: req.headers['x-request-id'] });
    return;
  }
  res.status(500).json({ success: false, error: { code: 'INTERNAL_ERROR', message: 'An unexpected error occurred' }, requestId: req.headers['x-request-id'] });
};
