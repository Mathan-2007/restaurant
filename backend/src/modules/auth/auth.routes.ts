import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import argon2 from 'argon2';
import { z } from 'zod';
import { prisma } from '../../config/database.js';
import { env } from '../../config/env.js';
import { ApiError, ok } from '../../utils/api.js';
import { requireAccountSession } from '../../middleware/auth.js';
import { createCsrfToken } from '../../middleware/csrf.js';
import { newSessionToken, sessionKey } from '../../utils/session.js';
import { OAuth2Client } from 'google-auth-library';

export const authRouter = Router();

const loginLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 10, standardHeaders: 'draft-8', legacyHeaders: false });
const loginSchema = z.object({ email: z.email().transform((value) => value.toLowerCase()), password: z.string().min(8).max(128) });
const cookieOptions = { httpOnly: true, secure: env.COOKIE_SECURE === 'true', sameSite: env.NODE_ENV === 'production' ? 'strict' as const : 'lax' as const, path: '/' };
const sessionLifetime = 12 * 60 * 60 * 1000;

authRouter.post('/login', loginLimiter, async (req, res, next) => {
  try {
    const input = loginSchema.parse(req.body);
    const user = await prisma.user.findUnique({ where: { email: input.email }, include: { role: true } });
    if (!user || user.archivedAt) throw new ApiError(401, 'Invalid email or password', 'INVALID_CREDENTIALS');
    if (user.lockoutEnd && user.lockoutEnd > new Date()) throw new ApiError(423, 'Account temporarily locked', 'ACCOUNT_LOCKED');
    const valid = await argon2.verify(user.passwordHash, input.password);
    if (!valid) {
      await prisma.$transaction(async (tx) => {
        const attempts = await tx.user.updateMany({ where: { id: user.id, passwordHash: user.passwordHash }, data: { failedLoginAttempts: { increment: 1 } } });
        if (attempts.count) await tx.user.updateMany({ where: { id: user.id, failedLoginAttempts: { gte: 10 }, OR: [{ lockoutEnd: null }, { lockoutEnd: { lte: new Date() } }] }, data: { lockoutEnd: new Date(Date.now() + 15 * 60 * 1000) } });
        await tx.auditLog.create({ data: { actorId: user.id, action: 'AUTH_LOGIN_FAILED', module: 'SECURITY', resourceType: 'user', resourceId: user.id, requestId: String(req.headers['x-request-id']), ipAddress: req.ip, userAgent: req.get('user-agent')?.slice(0, 500), result: 'FAILURE' } });
      });
      throw new ApiError(401, 'Invalid email or password', 'INVALID_CREDENTIALS');
    }
    if (user.status !== 'ACTIVE') throw new ApiError(403, 'Account is not active', 'ACCOUNT_INACTIVE');

    const token = newSessionToken();
    const id = sessionKey(token)!;
    const oldSessionId = sessionKey(req.cookies?.sid);
    const currentUser = await prisma.$transaction(async (tx) => {
      const now = new Date();
      const updated = await tx.user.updateMany({ where: { id: user.id, passwordHash: user.passwordHash, status: 'ACTIVE', archivedAt: null, OR: [{ lockoutEnd: null }, { lockoutEnd: { lte: now } }] }, data: { failedLoginAttempts: 0, lockoutEnd: null } });
      if (!updated.count) throw new ApiError(401, 'Account credentials changed. Sign in again.', 'INVALID_CREDENTIALS');
      if (oldSessionId) await tx.session.updateMany({ where: { id: oldSessionId, revokedAt: null }, data: { revokedAt: now } });
      await tx.session.create({ data: { id, userId: user.id, expiresAt: new Date(now.getTime() + sessionLifetime), csrfTokenHash: 'derived-from-session-key', userAgent: req.get('user-agent')?.slice(0, 250), ipAddress: req.ip?.slice(0, 45) } });
      await tx.auditLog.create({ data: { actorId: user.id, action: 'AUTH_LOGIN', module: 'SECURITY', resourceType: 'user', resourceId: user.id, requestId: String(req.headers['x-request-id']), ipAddress: req.ip, userAgent: req.get('user-agent')?.slice(0, 500) } });
      return tx.user.findUniqueOrThrow({ where: { id: user.id }, select: { id: true, fullName: true, email: true, role: { select: { name: true } }, forcePasswordChange: true } });
    });
    res.cookie('sid', token, { ...cookieOptions, maxAge: sessionLifetime });
    ok(res, { user: { id: currentUser.id, name: currentUser.fullName, email: currentUser.email, role: currentUser.role.name, forcePasswordChange: currentUser.forcePasswordChange }, csrfToken: createCsrfToken(id) });
  } catch (error) { next(error); }
});

authRouter.get('/me', requireAccountSession, async (req, res, next) => {
  try {
    const user = await prisma.user.findUnique({ where: { id: req.auth!.userId }, select: { id: true, fullName: true, email: true, forcePasswordChange: true, role: { select: { name: true } }, employeeAssignments: { select: { shop: { select: { id: true, code: true, name: true } } } }, managerAssignments: { select: { shop: { select: { id: true, code: true, name: true } } } } } });
    if (!user) throw new ApiError(404, 'User not found', 'USER_NOT_FOUND');
    ok(res, { id: user.id, name: user.fullName, email: user.email, forcePasswordChange: user.forcePasswordChange, role: user.role.name, employeeShops: user.employeeAssignments.map((a) => ({ id: a.shop.id, code: a.shop.code, name: a.shop.name })), managerShops: user.managerAssignments.map((a) => ({ id: a.shop.id, code: a.shop.code, name: a.shop.name })), csrfToken: createCsrfToken(req.auth!.sessionId) });
  } catch (error) { next(error); }
});

authRouter.post('/logout', requireAccountSession, async (req, res, next) => {
  try {
    await prisma.$transaction(async (tx) => {
      await tx.session.updateMany({ where: { id: req.auth!.sessionId, revokedAt: null }, data: { revokedAt: new Date() } });
      await tx.auditLog.create({ data: { actorId: req.auth!.userId, action: 'AUTH_LOGOUT', module: 'SECURITY', resourceType: 'user', resourceId: req.auth!.userId, requestId: String(req.headers['x-request-id']) } });
    });
    res.clearCookie('sid', cookieOptions);
    ok(res, { loggedOut: true });
  } catch (error) { next(error); }
});

const passwordSchema = z.object({ currentPassword: z.string().min(8).max(128), newPassword: z.string().min(12).max(128) }).refine((value) => value.currentPassword !== value.newPassword, { path: ['newPassword'], message: 'Choose a different password' });
authRouter.post('/password', requireAccountSession, async (req, res, next) => {
  try {
    const input = passwordSchema.parse(req.body);
    const user = await prisma.user.findUnique({ where: { id: req.auth!.userId }, select: { passwordHash: true } });
    if (!user || !(await argon2.verify(user.passwordHash, input.currentPassword))) throw new ApiError(400, 'Current password is incorrect', 'PASSWORD_INCORRECT');
    const passwordHash = await argon2.hash(input.newPassword, { type: argon2.argon2id });
    await prisma.$transaction(async (tx) => {
      const result = await tx.user.updateMany({ where: { id: req.auth!.userId, passwordHash: user.passwordHash, status: 'ACTIVE', archivedAt: null }, data: { passwordHash, forcePasswordChange: false, passwordChangedAt: new Date() } });
      if (!result.count) throw new ApiError(409, 'Account credentials changed. Sign in again.', 'PASSWORD_CHANGED');
      await tx.session.updateMany({ where: { userId: req.auth!.userId, revokedAt: null }, data: { revokedAt: new Date() } });
      await tx.auditLog.create({ data: { actorId: req.auth!.userId, action: 'PASSWORD_CHANGE', module: 'SECURITY', resourceType: 'user', resourceId: req.auth!.userId, requestId: String(req.headers['x-request-id']) } });
    });
    res.clearCookie('sid', cookieOptions);
    ok(res, { changed: true });
  } catch (error) { next(error); }
});

authRouter.get('/csrf', requireAccountSession, (req, res) => {
  ok(res, { csrfToken: createCsrfToken(req.auth!.sessionId) });
});

const googleSchema = z.object({ idToken: z.string().min(20).max(5000) });

authRouter.post('/google', loginLimiter, async (req, res, next) => {
  try {
    const { idToken } = googleSchema.parse(req.body);
    if (!env.GOOGLE_CLIENT_IDS) throw new ApiError(503, 'Google Sign-In is not configured', 'GOOGLE_NOT_CONFIGURED');
    const audiences = env.GOOGLE_CLIENT_IDS.split(',').map((value) => value.trim()).filter(Boolean);
    if (!audiences.length) throw new ApiError(503, 'Google Sign-In is not configured', 'GOOGLE_NOT_CONFIGURED');
    const ticket = await new OAuth2Client().verifyIdToken({ idToken, audience: audiences });
    const payload = ticket.getPayload();
    if (!payload?.sub || !payload.email || payload.email_verified !== true) throw new ApiError(401, 'Google identity could not be verified', 'INVALID_GOOGLE_IDENTITY');

    const email = payload.email.toLowerCase();
    const existingBySubject = await prisma.user.findUnique({ where: { googleSubject: payload.sub }, include: { role: true, employeeAssignments: { include: { shop: true } }, managerAssignments: { include: { shop: true } } } });
    const provisioned = existingBySubject ?? await prisma.user.findUnique({ where: { email }, include: { role: true, employeeAssignments: { include: { shop: true } }, managerAssignments: { include: { shop: true } } } });
    if (!provisioned || provisioned.archivedAt) throw new ApiError(403, 'No provisioned employee account matches this Google account', 'EMPLOYEE_NOT_PROVISIONED');
    if (provisioned.status !== 'ACTIVE') throw new ApiError(403, 'Account is not active', 'ACCOUNT_INACTIVE');
    if (provisioned.googleSubject && provisioned.googleSubject !== payload.sub) throw new ApiError(403, 'Google identity does not match this employee account', 'GOOGLE_SUBJECT_MISMATCH');

    const token = newSessionToken();
    const id = sessionKey(token)!;
    const now = new Date();
    await prisma.$transaction(async (tx) => {
      await tx.user.update({ where: { id: provisioned.id }, data: { googleSubject: payload.sub, googleEmailVerified: true, failedLoginAttempts: 0, lockoutEnd: null } });
      await tx.session.create({ data: { id, userId: provisioned.id, expiresAt: new Date(now.getTime() + sessionLifetime), csrfTokenHash: 'derived-from-session-key', userAgent: req.get('user-agent')?.slice(0, 250), ipAddress: req.ip?.slice(0, 45) } });
      await tx.auditLog.create({ data: { actorId: provisioned.id, action: 'AUTH_GOOGLE_LOGIN', module: 'SECURITY', resourceType: 'user', resourceId: provisioned.id, requestId: String(req.headers['x-request-id']), ipAddress: req.ip, userAgent: req.get('user-agent')?.slice(0, 500) } });
    });

    ok(res, {
      accessToken: token,
      expiresAt: new Date(now.getTime() + sessionLifetime).toISOString(),
      csrfToken: createCsrfToken(id),
      user: {
        id: provisioned.id,
        name: provisioned.fullName,
        email: provisioned.email,
        role: provisioned.role.name,
        employeeShops: provisioned.employeeAssignments.map((assignment) => ({ id: assignment.shop.id, code: assignment.shop.code, name: assignment.shop.name })),
        managerShops: provisioned.managerAssignments.map((assignment) => ({ id: assignment.shop.id, code: assignment.shop.code, name: assignment.shop.name })),
      },
    });
  } catch (error) { next(error); }
});

authRouter.post('/mobile/logout', requireAccountSession, async (req, res, next) => {
  try {
    await prisma.session.updateMany({ where: { id: req.auth!.sessionId, revokedAt: null }, data: { revokedAt: new Date() } });
    ok(res, { loggedOut: true });
  } catch (error) { next(error); }
});

authRouter.post('/mobile/login', loginLimiter, async (req, res, next) => {
  try {
    if (env.NODE_ENV === 'production') throw new ApiError(404, 'Development login is unavailable', 'ROUTE_NOT_AVAILABLE');
    const input = loginSchema.parse(req.body);
    const user = await prisma.user.findUnique({ where: { email: input.email }, include: { role: true, employeeAssignments: { include: { shop: true } }, managerAssignments: { include: { shop: true } } } });
    if (!user || !(await argon2.verify(user.passwordHash, input.password)) || user.archivedAt) throw new ApiError(401, 'Invalid email or password', 'INVALID_CREDENTIALS');
    if (user.status !== 'ACTIVE') throw new ApiError(403, 'Account is not active', 'ACCOUNT_INACTIVE');
    const token = newSessionToken();
    const id = sessionKey(token)!;
    const now = new Date();
    await prisma.session.create({ data: { id, userId: user.id, expiresAt: new Date(now.getTime() + sessionLifetime), csrfTokenHash: 'derived-from-session-key', userAgent: req.get('user-agent')?.slice(0, 250), ipAddress: req.ip?.slice(0, 45) } });
    ok(res, { accessToken: token, expiresAt: new Date(now.getTime() + sessionLifetime).toISOString(), csrfToken: createCsrfToken(id), user: { id: user.id, name: user.fullName, email: user.email, role: user.role.name, employeeShops: user.employeeAssignments.map((a) => ({ id: a.shop.id, code: a.shop.code, name: a.shop.name })), managerShops: user.managerAssignments.map((a) => ({ id: a.shop.id, code: a.shop.code, name: a.shop.name })) } });
  } catch (error) { next(error); }
});
