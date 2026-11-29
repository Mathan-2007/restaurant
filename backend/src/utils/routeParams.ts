import type { Request } from 'express';
import { ApiError } from './api.js';

export function routeParams(req: Request): Record<string, string> {
  const params: Record<string, string> = Object.create(null);
  for (const [key, value] of Object.entries(req.params)) {
    if (typeof value !== 'string' || !value) throw new ApiError(400, 'Invalid route parameter', 'INVALID_ROUTE_PARAMETER');
    params[key] = value;
  }
  return params;
}
