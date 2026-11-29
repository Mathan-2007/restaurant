import 'dotenv/config';
import { z } from 'zod';

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(4000),
  DATABASE_URL: z.string().min(1),
  SESSION_SECRET: z.string().min(32),
  CSRF_SECRET: z.string().min(32),
  CORS_ORIGIN: z.string().default('http://localhost:5173'),
  COOKIE_SECURE: z.enum(['true', 'false']).default('false'),
  LOG_LEVEL: z.string().default('info'),
  PRINT_BRIDGE_URL: z.preprocess((value) => value === '' ? undefined : value, z.url().optional()),
  PRINT_BRIDGE_TOKEN: z.preprocess((value) => value === '' ? undefined : value, z.string().min(32).max(512).optional()),
  GOOGLE_CLIENT_IDS: z.string().default(''),
});

export const env = schema.superRefine((value, ctx) => {
  if (value.NODE_ENV !== 'production') return;
  const issue = (path: string, message: string) => ctx.addIssue({ code: 'custom', path: [path], message });
  if (Boolean(value.PRINT_BRIDGE_URL) !== Boolean(value.PRINT_BRIDGE_TOKEN)) issue('PRINT_BRIDGE_URL', 'Configure both the production print bridge URL and token');
  if (value.PRINT_BRIDGE_URL && new URL(value.PRINT_BRIDGE_URL).protocol !== 'https:') issue('PRINT_BRIDGE_URL', 'The production print bridge requires HTTPS');
  if (value.COOKIE_SECURE !== 'true') issue('COOKIE_SECURE', 'Production requires secure cookies');
  if (value.SESSION_SECRET === value.CSRF_SECRET || [value.SESSION_SECRET, value.CSRF_SECRET].some((secret) => /^replace-with|^change-me/i.test(secret))) {
    issue('SESSION_SECRET', 'Set different, independently generated production secrets');
  }
  if (value.CORS_ORIGIN.split(',').some((origin) => !origin.trim().startsWith('https://'))) issue('CORS_ORIGIN', 'Production origins must use HTTPS');
}).parse(process.env);
