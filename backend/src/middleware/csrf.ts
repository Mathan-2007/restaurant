import type { RequestHandler } from 'express';
import { timingSafeEqual, createHmac } from 'node:crypto';
import { env } from '../config/env.js';
import { ApiError } from '../utils/api.js';
import { sessionKey, sessionTokenFromRequest } from '../utils/session.js';

function sign(value: string) { return createHmac('sha256', env.CSRF_SECRET).update(value).digest('hex'); }

export const csrfProtect: RequestHandler = (req, _res, next) => {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method) || (req.baseUrl === '/api/auth' && ['/login', '/google', '/mobile/login', '/mobile/google', '/mobile/refresh'].includes(req.path))) return next();
  const token = req.headers['x-csrf-token'];
  const sessionId = sessionKey(req.cookies?.sid) || sessionTokenFromRequest(req);
  if (typeof token !== 'string' || !sessionId) throw new ApiError(403, 'CSRF validation failed', 'CSRF_REQUIRED');
  const expected = sign(sessionId);
  const actual = Buffer.from(token);
  const expectedBuffer = Buffer.from(expected);
  if (actual.length !== expectedBuffer.length || !timingSafeEqual(actual, expectedBuffer)) throw new ApiError(403, 'CSRF validation failed', 'CSRF_INVALID');
  next();
};

export function createCsrfToken(sessionId: string) { return sign(sessionId); }
