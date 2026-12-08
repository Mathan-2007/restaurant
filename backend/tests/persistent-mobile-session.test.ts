import { afterEach, describe, expect, it, vi } from 'vitest';
import { prisma } from '../src/config/database.js';
import { findActiveSession, newMobileCredentials, renewMobileAccess, sessionKey, SESSION_LIFETIME_MS } from '../src/utils/session.js';
import { csrfProtect, createCsrfToken } from '../src/middleware/csrf.js';
import { authRouter } from '../src/modules/auth/auth.routes.js';
import { errorHandler } from '../src/middleware/error.js';
import express from 'express';
import request from 'supertest';

afterEach(()=>vi.restoreAllMocks());
const now=new Date('2026-12-06T10:00:00Z');

describe('persistent mobile credentials',()=>{
  it('issues separate high entropy secrets and finite access lifetime',()=>{
    const a=newMobileCredentials(now),b=newMobileCredentials(now);
    expect(a.id).toBe(sessionKey(a.refreshToken));
    expect(a.accessHash).toBe(sessionKey(a.accessToken));
    expect(a.id).not.toBe(a.accessHash);
    expect(b.id).not.toBe(a.id);
    expect(a.expiresAt.getTime()-now.getTime()).toBe(SESSION_LIFETIME_MS);
  });
  it('does not accept a refresh credential as a normal bearer',async()=>{
    const creds=newMobileCredentials(now);
    const find=vi.spyOn(prisma.session,'findFirst').mockResolvedValue(null);
    await findActiveSession(creds.id);
    expect(find.mock.calls[0]?.[0]?.where).toMatchObject({
      OR:[{id:creds.id,mobileAccessHash:null},{mobileAccessHash:creds.id}],
      revokedAt:null,user:{status:'ACTIVE',archivedAt:null}
    });
  });
  it('mobile bearer lookup excludes legacy cookie and nonrenewable sessions',async()=>{
    const find=vi.spyOn(prisma.session,'findFirst').mockResolvedValue(null);
    await findActiveSession('hash',true);
    const where=find.mock.calls[0]?.[0]?.where;
    expect(where).toMatchObject({mobileAccessHash:'hash',revokedAt:null});
    expect(where).not.toHaveProperty('OR');
  });
  it('renews only a mobile session with an active account and no revocation, even after access expiry',async()=>{
    const creds=newMobileCredentials(now);
    const update=vi.spyOn(prisma.session,'updateMany').mockResolvedValue({count:1});
    const result=await renewMobileAccess(creds.refreshToken,new Date(now.getTime()+60*60*24*1000));
    expect(result?.accessToken).not.toBe(creds.accessToken);
    expect(result?.accessHash).toBe(sessionKey(result?.accessToken));
    expect(update.mock.calls[0]?.[0]?.where).toEqual({id:creds.id,mobileAccessHash:{not:null},revokedAt:null,user:{status:'ACTIVE',archivedAt:null}});
    expect(update.mock.calls[0]?.[0]?.data).toEqual({mobileAccessHash:result?.accessHash,expiresAt:result?.expiresAt});
  });
  it('does not renew a revoked, unknown, archived, disabled or legacy web session',async()=>{
    const update=vi.spyOn(prisma.session,'updateMany').mockResolvedValue({count:0});
    expect(await renewMobileAccess(newMobileCredentials().refreshToken)).toBeNull();
    expect(await renewMobileAccess('invalid')).toBeNull();
    expect(update).toHaveBeenCalledTimes(1);
  });
  it('renew endpoint rejects revoked sessions with explicit 401 and accepts valid credential without CSRF cookie',async()=>{
    const app=express();app.use(express.json());app.use('/api/auth',csrfProtect,authRouter);app.use(errorHandler);
    const update=vi.spyOn(prisma.session,'updateMany').mockResolvedValueOnce({count:0}).mockResolvedValueOnce({count:1});
    const refreshToken=newMobileCredentials().refreshToken;
    const denied=await request(app).post('/api/auth/mobile/refresh').send({refreshToken});
    expect(denied.status).toBe(401);expect(denied.body.error.code).toBe('SESSION_REVOKED');
    const allowed=await request(app).post('/api/auth/mobile/refresh').send({refreshToken});
    expect(allowed.status).toBe(200);expect(allowed.headers['cache-control']).toBe('no-store');
    expect(allowed.body.data.csrfToken).toBe(createCsrfToken(sessionKey(allowed.body.data.accessToken)!));
    expect(allowed.body.data.refreshToken).toBeUndefined();
    expect(update).toHaveBeenCalledTimes(2);
  });
});
