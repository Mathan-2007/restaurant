import express from 'express';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { prisma } from '../src/config/database.js';
import { adminRouter } from '../src/modules/admin/admin.routes.js';
import { csrfProtect, createCsrfToken } from '../src/middleware/csrf.js';
import { errorHandler } from '../src/middleware/error.js';
import { newSessionToken, sessionKey } from '../src/utils/session.js';
// Real Express authorization and routes; database operations are mocked.
const app = express();
app.use(express.json()); app.use('/api/admin', csrfProtect, adminRouter); app.use(errorHandler);
const token = newSessionToken(), csrf = createCsrfToken(sessionKey(token)!);
const actor = { id: 'session', userId: 'admin', expiresAt: new Date(Date.now() + 60_000), user: { forcePasswordChange: false, role: { name: 'ADMIN' } } };
const branch = { id: 'b', name: 'Branch', active: true, isOpen: true, archivedAt: null, deletedAt: null };
const employee = { id: 'u', email: 'fixture@example.test', fullName: 'Employee', role: { name: 'WAITER' }, status: 'ACTIVE', archivedAt: null, deletedAt: null, employeeAssignments: [{ shopId: 'b' }], managerAssignments: [] };
const invoke = (path: string, reason = 'No longer required') => request(app).delete('/api/admin' + path).set('Authorization', 'Bearer ' + token).set('X-CSRF-Token', csrf).send({ reason });
let tx: any, session: any;
beforeEach(() => {
  session = vi.spyOn(prisma.session, 'findFirst').mockResolvedValue(actor as any);
  tx = { $queryRaw: vi.fn().mockResolvedValue([]), shop: { findUnique: vi.fn().mockResolvedValue(branch), update: vi.fn() }, order: { count: vi.fn().mockResolvedValue(0) }, payment: { count: vi.fn().mockResolvedValue(0) }, refund: { count: vi.fn().mockResolvedValue(0) }, taskAssignment: { count: vi.fn().mockResolvedValue(0) }, taskSchedule: { updateMany: vi.fn() }, user: { findUnique: vi.fn().mockResolvedValue(employee), count: vi.fn().mockResolvedValue(1), update: vi.fn(), updateMany: vi.fn() }, managerShopAssignment: { deleteMany: vi.fn() }, employeeShopAssignment: { deleteMany: vi.fn() }, session: { updateMany: vi.fn() }, auditLog: { create: vi.fn() }, outboxEvent: { create: vi.fn() } };
  vi.spyOn(prisma, '$transaction').mockImplementation((async (fn: any) => fn(tx)) as any);
});
afterEach(() => vi.restoreAllMocks());
describe('admin deletion', () => {
  it('rejects unauthenticated, non-admin, CSRF-free and invalid reasons', async () => {
    expect((await request(app).delete('/api/admin/users/u').send({ reason: 'fixture' })).status).toBe(403);
    session.mockResolvedValueOnce({ ...actor, user: { ...actor.user, role: { name: 'MANAGER' } } });
    expect((await invoke('/users/u')).status).toBe(403);
    expect((await request(app).delete('/api/admin/branches/b').set('Authorization', 'Bearer ' + token).send({ reason: 'fixture' })).status).toBe(403);
    expect((await invoke('/users/u', 'x')).status).toBe(400);
    expect(tx.user.update).not.toHaveBeenCalled(); expect(tx.shop.update).not.toHaveBeenCalled();
  });
  it('revokes employee access, removes memberships, retains history and audits', async () => {
    const result = await invoke('/users/u');
    expect(result.status, JSON.stringify(result.body)).toBe(200); expect(result.body.data).toEqual({ id: 'u', deleted: true });
    expect(tx.user.update).toHaveBeenCalledWith({ where: { id: 'u' }, data: { status: 'INACTIVE', archivedAt: expect.any(Date), deletedAt: expect.any(Date), shopId: null } });
    expect(tx.session.updateMany).toHaveBeenCalledWith({ where: { userId: 'u', revokedAt: null }, data: { revokedAt: expect.any(Date), pushToken:null } });
    for (const d of [tx.employeeShopAssignment, tx.managerShopAssignment]) expect(d.deleteMany).toHaveBeenCalledWith({ where: { userId: 'u' } });
    expect(tx.auditLog.create.mock.calls[0][0].data).toMatchObject({ action: 'USER_DELETED', resourceId: 'u', reason: 'No longer required' });
  });
  it('protects self and last active administrator', async () => {
    expect((await invoke('/users/admin')).body.error.code).toBe('SELF_DELETE');
    tx.user.findUnique.mockResolvedValueOnce({ ...employee, role: { name: 'ADMIN' } }).mockResolvedValueOnce({ ...employee, email:'mathan007.2007@gmail.com', googleSubject:'verified-owner',googleEmailVerified:true,role:{name:'ADMIN'} });
    expect((await invoke('/users/u')).body.error.code).toBe('LAST_ADMIN'); expect(tx.user.update).not.toHaveBeenCalled();
  });
  it('revoke device leaves account active, clears push registration, protects admins and owner',async()=>{
    const revoke=()=>request(app).post('/api/admin/users/u/revoke-sessions').set('Authorization','Bearer '+token).set('X-CSRF-Token',csrf).send({reason:'Lost phone'});
    tx.session.updateMany.mockResolvedValue({count:1});
    expect((await revoke()).status).toBe(200);
    expect(tx.session.updateMany).toHaveBeenCalledWith({where:{userId:'u',revokedAt:null,mobileAccessHash:{not:null}},data:{revokedAt:expect.any(Date),pushToken:null}});
    expect(tx.user.update).not.toHaveBeenCalled();
    tx.user.findUnique.mockResolvedValue({...employee,role:{name:'ADMIN'}});
    expect((await revoke()).body.error.code).toBe('SUPER_ADMIN_REQUIRED');
    tx.user.findUnique.mockResolvedValue({...employee,email:'mathan007.2007@gmail.com',role:{name:'ADMIN'}});
    expect((await revoke()).body.error.code).toBe('OWNER_PROTECTED');
    expect(tx.session.updateMany).toHaveBeenCalledTimes(1);
  });
  it.each(['order', 'payment', 'refund', 'taskAssignment'])('blocks unresolved %s', async (model) => {
    tx[model].count.mockResolvedValue(1);
    const result = await invoke('/branches/b'); expect(result.status).toBe(409); expect(result.body.error.code).toBe('BRANCH_UNRESOLVED');
    expect(tx.shop.update).not.toHaveBeenCalled(); expect(tx.employeeShopAssignment.deleteMany).not.toHaveBeenCalled();
  });
  it('deletes branch, disables schedules, retains user accounts', async () => {
    const result = await invoke('/branches/b'); expect(result.status, JSON.stringify(result.body)).toBe(200);
    expect(tx.shop.update).toHaveBeenCalledWith({ where: { id: 'b' }, data: { active: false, isOpen: false, archivedAt: expect.any(Date), deletedAt: expect.any(Date) } });
    expect(tx.taskSchedule.updateMany).toHaveBeenCalledWith({ where: { shopId: 'b', active: true }, data: { active: false } });
    for (const d of [tx.employeeShopAssignment, tx.managerShopAssignment]) expect(d.deleteMany).toHaveBeenCalledWith({ where: { shopId: 'b' } });
    expect(tx.user.update).not.toHaveBeenCalled(); expect(tx.auditLog.create.mock.calls[0][0].data).toMatchObject({ action: 'BRANCH_DELETED', resourceId: 'b' });
  });
  it('supports retry and blocks restoration of deleted records', async () => {
    tx.user.findUnique.mockResolvedValue({ ...employee, deletedAt: new Date() }); tx.shop.findUnique.mockResolvedValue({ ...branch, deletedAt: new Date() });
    expect((await invoke('/users/u')).status).toBe(200); expect((await invoke('/branches/b')).status).toBe(200);
    expect((await request(app).patch('/api/admin/users/u').set('Authorization','Bearer '+token).set('X-CSRF-Token',csrf).send({status:'ACTIVE'})).status).toBe(404);
    expect((await request(app).post('/api/admin/branches/b/archive').set('Authorization','Bearer '+token).set('X-CSRF-Token',csrf).send({active:true,reason:'restore'})).status).toBe(404);
    expect(tx.user.update).not.toHaveBeenCalled(); expect(tx.shop.update).not.toHaveBeenCalled();
  });
  it('hides deleted records in list and counts', async () => {
    const users = vi.spyOn(prisma.user,'findMany').mockResolvedValue([]), userCount = vi.spyOn(prisma.user,'count').mockResolvedValue(0);
    const shops = vi.spyOn(prisma.shop,'findMany').mockResolvedValue([]), shopCount = vi.spyOn(prisma.shop,'count').mockResolvedValue(0);
    for (const path of ['users','branches']) expect((await request(app).get('/api/admin/'+path).set('Authorization','Bearer '+token)).status).toBe(200);
    for (const spy of [users,userCount,shops,shopCount]) expect(spy.mock.calls[0]?.[0]?.where).toMatchObject({deletedAt:null});
  });
});
