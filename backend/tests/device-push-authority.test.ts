import { describe,it,expect,vi,afterEach } from 'vitest';
import { prisma } from '../src/config/database.js';
import { isSuperAdmin, requireAdminAuthority, OWNER_EMAIL } from '../src/utils/adminAuthority.js';
import { enqueuePush,pushKind,pushMessage,processPushQueue } from '../src/jobs/pushNotifications.js';
import { createHash } from 'node:crypto';
import { OAuth2Client } from 'google-auth-library';
import { env } from '../src/config/env.js';
import { authRouter } from '../src/modules/auth/auth.routes.js';
import { errorHandler } from '../src/middleware/error.js';
import express from 'express';
import request from 'supertest';
afterEach(()=>{vi.restoreAllMocks();vi.unstubAllGlobals();delete process.env.SUPER_ADMIN_RECOVERY_CODE_HASH;});
const owner={email:OWNER_EMAIL,googleSubject:'verified-owner',googleEmailVerified:true,role:{name:'ADMIN'},status:'ACTIVE',archivedAt:null};
describe('owner authorization',()=>{
 it('requires verified Google identity and admin role',()=>{
   expect(isSuperAdmin(owner)).toBe(true);
   expect(isSuperAdmin({...owner,googleEmailVerified:false})).toBe(false);
   expect(isSuperAdmin({...owner,googleSubject:null})).toBe(false);
   expect(isSuperAdmin({...owner,role:{name:'WAITER'}})).toBe(false);
 });
 it('normal admin cannot create, modify or remove another admin; owner can but cannot remove own account',async()=>{
   const tx:any={user:{findUnique:vi.fn().mockResolvedValue({...owner,email:'other@example.test'})}};
   await expect(requireAdminAuthority(tx,'a',undefined,'ADMIN')).rejects.toMatchObject({code:'SUPER_ADMIN_REQUIRED'});
   await expect(requireAdminAuthority(tx,'a',{email:'other@example.test',role:{name:'ADMIN'}})).rejects.toMatchObject({code:'SUPER_ADMIN_REQUIRED'});
   await expect(requireAdminAuthority(tx,'a',{email:OWNER_EMAIL,role:{name:'ADMIN'}})).rejects.toMatchObject({code:'OWNER_PROTECTED'});
   tx.user.findUnique.mockResolvedValue(owner);
   await expect(requireAdminAuthority(tx,'owner',undefined,'ADMIN')).resolves.toBeUndefined();
   await expect(requireAdminAuthority(tx,'owner',{email:'other@example.test',role:{name:'ADMIN'}})).resolves.toBeUndefined();
 });
});
describe('Google single-device route',()=>{
 function setup(identity:any,connected:boolean){
  (env as any).GOOGLE_CLIENT_IDS='fixture.apps.googleusercontent.com';
  vi.spyOn(OAuth2Client.prototype,'verifyIdToken').mockResolvedValue({getPayload:()=>({sub:identity.googleSubject,email:identity.email,email_verified:true})} as never);
  vi.spyOn(prisma.user,'findUnique').mockResolvedValue(identity as any);
  const tx:any={$queryRaw:vi.fn(),user:{updateMany:vi.fn().mockResolvedValue({count:1})},session:{findFirst:vi.fn().mockResolvedValue(connected?{id:'old'}:null),create:vi.fn(),updateMany:vi.fn()},auditLog:{create:vi.fn()}};
  vi.spyOn(prisma,'$transaction').mockImplementation((async(fn:any)=>fn(tx)) as any);
  const app=express();app.use(express.json(),authRouter,errorHandler);
  return {tx,app};
 }
 const employee={...owner,id:'employee',email:'waiter@example.test',googleSubject:'employee',fullName:'Waiter',role:{name:'WAITER'},employeeAssignments:[],managerAssignments:[]};
 it('first login creates one session; second device does not replace existing even when access expired',async()=>{
  let {tx,app}=setup(employee,false);
  const first=await request(app).post('/google').send({idToken:'a'.repeat(30)});
  expect(first.status,JSON.stringify(first.body)).toBe(200);expect(tx.session.create).toHaveBeenCalledTimes(1);
  tx.session.findFirst.mockResolvedValue({id:'old'});
  const second=await request(app).post('/google').send({idToken:'a'.repeat(30)});
  expect(second.status).toBe(409);expect(second.body.error.code).toBe('DEVICE_ALREADY_CONNECTED');
  expect(tx.session.create).toHaveBeenCalledTimes(1);expect(tx.session.updateMany).not.toHaveBeenCalled();
  expect(tx.session.findFirst.mock.calls[0][0].where).toEqual({userId:'employee',mobileAccessHash:{not:null},revokedAt:null});
  tx.session.findFirst.mockResolvedValue(null);
  expect((await request(app).post('/google').send({idToken:'a'.repeat(30)})).status).toBe(200);
 });
 it('owner recovery requires verified Google identity and valid separately configured code',async()=>{
  const {tx,app}=setup({...employee,...owner,id:'owner'},true);
  process.env.SUPER_ADMIN_RECOVERY_CODE_HASH=createHash('sha256').update('fixture-secret').digest('hex');
  expect((await request(app).post('/google').send({idToken:'a'.repeat(30),recoveryCode:'wrong'})).status).toBe(409);
  expect(tx.session.updateMany).not.toHaveBeenCalled();
  const result=await request(app).post('/google').send({idToken:'a'.repeat(30),recoveryCode:'fixture-secret'});
  expect(result.status,JSON.stringify(result.body)).toBe(200);expect(result.body.data.user.superAdmin).toBe(true);
  expect(tx.session.updateMany).toHaveBeenCalledWith(expect.objectContaining({data:{revokedAt:expect.any(Date),pushToken:null}}));
 });
});
describe('durable push queue',()=>{
 const event={id:'event',type:'push.task.assigned',payload:{shopId:'branch',taskId:'task'},createdAt:new Date()};
 it('selects only assigned recipients in active shop and deduplicates delivery rows',async()=>{
  const employees=vi.spyOn(prisma.employeeShopAssignment,'findMany').mockResolvedValue([{userId:'w'}] as any);
  const sessions=vi.spyOn(prisma.session,'findMany').mockResolvedValue([{id:'s',userId:'w',pushToken:'ExponentPushToken[fixture]'}] as any);
  const queue=vi.spyOn(prisma.pushDelivery,'createMany').mockResolvedValue({count:1});
  await enqueuePush(event);
  expect(employees.mock.calls[0][0]?.where).toMatchObject({shopId:'branch',user:{role:{name:{in:['WAITER','CASHIER','KITCHEN_STAFF','OUTLET']}},taskAssignments:{some:{assignmentId:'task',assignment:{shopId:'branch'}}}}});
  expect(sessions.mock.calls[0][0]?.where).toMatchObject({userId:{in:['w']},revokedAt:null,mobileAccessHash:{not:null}});
  expect(queue).toHaveBeenCalledWith({data:[{eventId:'event',sessionId:'s',shopId:'branch',resourceId:'task',kind:'TASK'}],skipDuplicates:true});
 });
 it('routes edited order only to chef, supplies distinct channel, ignores unrelated outbox events',async()=>{
  const employees=vi.spyOn(prisma.employeeShopAssignment,'findMany').mockResolvedValue([]);
  vi.spyOn(prisma.session,'findMany').mockResolvedValue([]);
  await enqueuePush({...event,type:'order.revised',payload:{shopId:'branch',orderId:'o'}});
  expect(employees.mock.calls[0][0]?.where).toMatchObject({shopId:'branch',user:{role:{name:'KITCHEN_STAFF'}}});
  expect(pushMessage({kind:'REVISION',eventId:'event',resourceId:'o',shopId:'branch'},'token')).toMatchObject({channelId:'kitchen-revisions-v2',sound:'dinepilot_revision.wav',data:{eventId:'event'}});
  expect(pushKind('task.updated')).toBeNull();
 });
 it('checks membership and revocation again before contacting Expo; records actual mock provider ticket',async()=>{
  const row={id:'d',eventId:'event',sessionId:'s',shopId:'branch',resourceId:'task',kind:'TASK',attempts:0,createdAt:new Date(),status:'PENDING'};
  vi.spyOn(prisma.pushDelivery,'findMany').mockResolvedValueOnce([row] as any).mockResolvedValueOnce([]);
  vi.spyOn(prisma.pushDelivery,'updateMany').mockResolvedValue({count:1});
  const update=vi.spyOn(prisma.pushDelivery,'update').mockResolvedValue({} as any);
  vi.spyOn(prisma.employeeShopAssignment,'findMany').mockResolvedValue([{userId:'w'}] as any);
  vi.spyOn(prisma.session,'findMany').mockResolvedValue([{id:'s',pushToken:'ExpoPushToken[fixture]'}] as any);
  const fetch=vi.fn().mockResolvedValue({ok:true,json:async()=>({data:{status:'ok',id:'ticket'}})});
  vi.stubGlobal('fetch',fetch);
  await processPushQueue();
  expect(fetch).toHaveBeenCalledTimes(1);expect(update.mock.calls[0][0].data).toMatchObject({status:'TICKET',ticketId:'ticket'});
 });
});
