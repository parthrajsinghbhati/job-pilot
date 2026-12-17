import { Request, Response, NextFunction, RequestHandler } from 'express';
import { logger } from '../utils/logger';

export interface HttpError extends Error {
  status?: number;
}

/**
 * Wraps an async route handler so thrown/rejected errors are forwarded to the
 * centralized error handler instead of crashing the process or hanging.
 */
export const asyncHandler =
  (fn: (req: Request, res: Response, next: NextFunction) => Promise<unknown>): RequestHandler =>
  (req, res, next) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };

/**
 * Centralized error handler producing a consistent error shape. Must be the
 * last middleware registered.
 */
export const errorHandler = (err: HttpError, req: Request, res: Response, _next: NextFunction) => {
  const status = err.status && err.status >= 400 && err.status < 600 ? err.status : 500;
  if (status >= 500) {
    logger.error({ err, path: req.path, method: req.method }, 'request failed');
  } else {
    logger.warn({ msg: err.message, path: req.path, method: req.method }, 'request error');
  }
  res.status(status).json({ error: status >= 500 ? 'The server could not complete this request.' : err.message });
};
