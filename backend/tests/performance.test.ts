import { describe, expect, it, vi, afterEach } from 'vitest';
import { Prisma } from '@prisma/client';
import express from 'express';
import request from 'supertest';
import { summarizeManagerShops, branchDayBounds } from '../src/modules/shops/managerOverview.js';
import { prisma } from '../src/config/database.js';
import { tasksRouter } from '../src/modules/tasks/tasks.routes.js';
import { errorHandler } from '../src/middleware/error.js';

const now = new Date('2026-12-06T08:00:00Z');
function shop(id: string, timezone = 'Asia/Kolkata') {
  return { id, name: id, code: id, address: null, isOpen: true, timezone, settings: {timezone, currency:'INR'} };
}
const rowCount=(shopId:string,n:number)=>({shopId,_count:{_all:n}});
const task=(shopId:string,status:string,type='CHECKLIST',start='2026-12-06T07:30:00Z',end='2026-12-06T07:45:00Z')=>({shopId,status,operationalType:type,scheduledStart:new Date(start),scheduledEnd:new Date(end)});
function fakeDb() {
  return {
    order:{groupBy:vi.fn().mockResolvedValue([{shopId:'a',status:'PAID',_count:{_all:5},_sum:{confirmedTotal:new Prisma.Decimal('120.50')}},{shopId:'a',status:'PREPARING',_count:{_all:2},_sum:{confirmedTotal:null}}])},
    taskAssignment:{findMany:vi.fn().mockResolvedValue([task('a','COMPLETED'),task('a','SCHEDULED'),task('a','SCHEDULED','SERVICE_SHIFT'),task('a','SCHEDULED','CHECKLIST','2026-12-06T07:59:00Z','2026-12-06T09:00:00Z'),task('a','CANCELLED')])},
    employeeShopAssignment:{groupBy:vi.fn().mockResolvedValue([rowCount('a',4)])},
    shift:{groupBy:vi.fn().mockResolvedValue([rowCount('a',2)])},
    remainingFoodRecord:{groupBy:vi.fn().mockResolvedValue([rowCount('a',2)])},
    notification:{groupBy:vi.fn().mockResolvedValue([rowCount('a',3)])},
  };
}
describe('manager overview batch aggregation',()=>{
  it('produces same counts/sales and zero values for shops without records, with six calls for nine shops',async()=>{
    const db=fakeDb();
    const result=await summarizeManagerShops(db as any,[shop('a'),...Array.from({length:8},(_,i)=>shop('b'+i))],now);
    expect(result).toHaveLength(9);
    expect(result[0]).toMatchObject({today:{sales:120.5,orders:7,activeOrders:2,completedOrders:5},employees:{total:4,working:2},tasks:{assigned:5,completed:2,ongoing:1,overdue:1},missingYesterdayRemainingFood:false,operationalAlertCount:3});
    expect(result[8]).toMatchObject({today:{sales:0,orders:0,activeOrders:0,completedOrders:0},tasks:{assigned:0,completed:0,ongoing:0,overdue:0},missingYesterdayRemainingFood:true});
    const calls=[db.order.groupBy,db.taskAssignment.findMany,db.employeeShopAssignment.groupBy,db.shift.groupBy,db.remainingFoodRecord.groupBy,db.notification.groupBy];
    expect(calls.reduce((sum,fn)=>sum+fn.mock.calls.length,0)).toBe(6);
    expect(db.order.groupBy.mock.calls[0][0].where.shopId.in).toHaveLength(9);
  });
  it('uses distinct local-day bounds, including Indian midnight and DST days',()=>{
    expect(branchDayBounds(now,'Asia/Kolkata').start.toISOString()).toBe('2026-12-05T18:30:00.000Z');
    expect(branchDayBounds(now,'Asia/Kolkata').end.toISOString()).toBe('2026-12-06T18:30:00.000Z');
    const dst=branchDayBounds(new Date('2026-03-08T12:00:00Z'),'America/New_York');
    expect(dst.end.getTime()-dst.start.getTime()).toBe(23*3600000);
  });
  it('does not query when no shops are assigned',async()=>{
    const db=fakeDb(); expect(await summarizeManagerShops(db as any,[],now)).toEqual([]);expect(db.order.groupBy).not.toHaveBeenCalled();
  });
});
const app=express();
app.use('/api/tasks',tasksRouter);
app.use(errorHandler);
const token='A'.repeat(43);
function authorize(role='MANAGER', branch=true){
  vi.spyOn(prisma.session,'findFirst').mockResolvedValue({id:'test',userId:'user',expiresAt:new Date('2099-01-01'),user:{forcePasswordChange:false,role:{name:role}}} as any);
  vi.spyOn(prisma.managerShopAssignment,'findFirst').mockResolvedValue(branch?{userId:'user'} as any:null);
  vi.spyOn(prisma.permission,'findUnique').mockResolvedValue({allowed:true,enforced:true} as any);
}
afterEach(()=>vi.restoreAllMocks());
describe('scoped lazy task APIs',()=>{
  it('returns ten rows and a deterministic next cursor, without full task detail data',async()=>{
    authorize();
    const rows=Array.from({length:11},(_,i)=>({id:'task'+String(i).padStart(2,'0'),title:'Opening',status:'SCHEDULED',operationalType:'CHECKLIST',scheduledStart:new Date('2026-12-06T07:00:00Z'),scheduledEnd:new Date('2026-12-06T07:05:00Z'),members:[{userId:'user',status:'SCHEDULED'}]}));
    const find=vi.spyOn(prisma.taskAssignment,'findMany').mockResolvedValue(rows as any);
    const count=vi.spyOn(prisma.taskAssignment,'count').mockResolvedValueOnce(35).mockResolvedValueOnce(18).mockResolvedValueOnce(17);
    const res=await request(app).get('/api/tasks/branch/progress').set('Authorization','Bearer '+token);
    expect(res.status).toBe(200);expect(res.body.data.items).toHaveLength(10);expect(res.body.data).toMatchObject({total:35,completed:18,pendingTotal:17,next:{afterId:'task09'}});
    expect(find.mock.calls[0][0]).toMatchObject({take:11,orderBy:[{scheduledStart:'asc'},{id:'asc'}]});
    expect(find.mock.calls[0][0]?.select).not.toHaveProperty('photoEvidence');
    find.mockResolvedValue(rows.slice(10) as any);
    const more=await request(app).get('/api/tasks/branch/progress').query({...res.body.data.next,asOf:res.body.data.asOf}).set('Authorization','Bearer '+token);
    expect(more.status).toBe(200);expect(more.body.data.items).toHaveLength(1);expect(more.body.data.next).toBeNull();expect(count).toHaveBeenCalledTimes(3);
    expect(find.mock.calls[1][0]?.where).toMatchObject({AND:[{shopId:'branch'}, {OR:[{scheduledStart:{gt:new Date(rows[9].scheduledStart)}},{scheduledStart:new Date(rows[9].scheduledStart),id:{gt:'task09'}}]}]});
  });
  it('loads only the requested task from the authorized branch',async()=>{
    authorize();const find=vi.spyOn(prisma.taskAssignment,'findFirst').mockResolvedValue({id:'task-1',shopId:'branch',photoEvidence:[],members:[],checklists:[]} as any);
    const res=await request(app).get('/api/tasks/branch/assignments/task-1').set('Authorization','Bearer '+token);
    expect(res.status).toBe(200);expect(res.body.data.id).toBe('task-1');expect(find.mock.calls[0][0]?.where).toEqual({id:'task-1',shopId:'branch'});
  });
  it('rejects unauthenticated and other-branch requests before reading tasks',async()=>{
    const find=vi.spyOn(prisma.taskAssignment,'findMany');
    expect((await request(app).get('/api/tasks/branch/progress')).status).toBe(401);
    authorize('MANAGER',false);
    expect((await request(app).get('/api/tasks/branch/progress').set('Authorization','Bearer '+token)).status).toBe(403);
    expect(find).not.toHaveBeenCalled();
  });
});

describe('live multi-branch subscriptions',()=>{
  it('keeps both authorized rooms, rejects unauthorized shops, and preserves single-room behavior',async()=>{
    const { createServer } = await import('node:http');
    const { Server } = await import('socket.io');
    const { io: connect } = await import('socket.io-client');
    const { initializeSockets, publishShopEvent } = await import('../src/sockets/index.js');
    authorize();
    vi.spyOn(prisma.managerShopAssignment,'findFirst').mockImplementation((args:any)=>Promise.resolve(args?.where?.shopId==='forbidden'?null:{userId:'user'}) as any);
    const server=createServer(), io=new Server(server);
    initializeSockets(io);
    await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
    const port=(server.address() as {port:number}).port;
    const client=connect('http://127.0.0.1:'+port,{auth:{token},transports:['websocket'],reconnection:false,autoConnect:false});
    try{
      await new Promise<void>((resolve,reject)=>{client.once('connect',resolve);client.once('connect_error',reject);client.connect();});
      expect(await client.timeout(1000).emitWithAck('shop.subscribe',{shopId:'a',multi:true})).toEqual({ok:true});
      expect(await client.timeout(1000).emitWithAck('shop.subscribe',{shopId:'b',multi:true})).toEqual({ok:true});
      expect(await client.timeout(1000).emitWithAck('shop.subscribe',{shopId:'forbidden',multi:true})).toEqual({ok:false});
      const socket=io.sockets.sockets.get(client.id!)!;
      expect(socket.rooms.has('shop:a')).toBe(true);expect(socket.rooms.has('shop:b')).toBe(true);expect(socket.rooms.has('shop:forbidden')).toBe(false);
      const incoming=new Promise<any>(resolve=>client.once('task.updated',resolve));
      await publishShopEvent(io,'task.updated','evt',{shopId:'a'});
      expect(await incoming).toEqual({eventId:'evt',shopId:'a'});
      expect(await client.timeout(1000).emitWithAck('shop.subscribe',{shopId:'b'})).toEqual({ok:true});
      expect(socket.rooms.has('shop:a')).toBe(false);expect(socket.rooms.has('shop:b')).toBe(true);
      expect([...socket.data.shopIds]).toEqual(['b']);
    }finally{client.disconnect();await io.close();}
  });
});

describe('admin aggregate dashboard',()=>{
  it('retains order counts, collected amounts, refunds, inventory and task totals',async()=>{
    const {adminRouter}=await import('../src/modules/admin/admin.routes.js');
    const admin=express();admin.use('/api/admin',adminRouter);admin.use(errorHandler);
    authorize('ADMIN');
    const decimal=(n:string)=>new Prisma.Decimal(n);
    vi.spyOn(prisma.shop,'findMany').mockResolvedValue([{id:'branch',active:true,isOpen:true,settings:{currency:'INR'}}] as any);
    vi.spyOn(prisma.user,'groupBy').mockResolvedValue([{status:'ACTIVE',_count:{_all:3}},{status:'INACTIVE',_count:{_all:1}}] as any);
    vi.spyOn(prisma.order,'groupBy').mockResolvedValue([{status:'PAID',type:'DINE_IN',_count:{_all:2}},{status:'CANCELLED',type:'TAKEAWAY',_count:{_all:1}}] as any);
    vi.spyOn(prisma.order,'findMany').mockResolvedValue([{subtotal:decimal('100'),recognizedAt:now}] as any);
    vi.spyOn(prisma.payment,'groupBy').mockResolvedValue([{status:'SUCCEEDED',methodCode:'CASH',_count:{_all:3},_sum:{amount:decimal('100.50')}},{status:'PENDING',methodCode:'CASH',_count:{_all:2},_sum:{amount:decimal('30')}}] as any);
    vi.spyOn(prisma.purchase,'aggregate').mockResolvedValue({_sum:{total:decimal('5.25')}} as any);
    vi.spyOn(prisma.expense,'findMany').mockResolvedValue([{amount:decimal('20'),expenseDate:now}] as any);
    vi.spyOn(prisma.payroll,'findMany').mockResolvedValue([{netPay:decimal('30'),paidAt:now}] as any);
    vi.spyOn(prisma.inventoryItem,'count').mockResolvedValueOnce(9).mockResolvedValueOnce(2);
    vi.spyOn(prisma.taskAssignment,'groupBy').mockResolvedValue([{status:'COMPLETED',_count:{_all:4}},{status:'OVERDUE',_count:{_all:2}},{status:'CANCELLED',_count:{_all:1}}] as any);
    vi.spyOn(prisma.refund,'aggregate').mockResolvedValue({_sum:{amount:decimal('10.25')}} as any);
    vi.spyOn(prisma.auditLog,'count').mockResolvedValue(7);
    vi.spyOn(prisma,'$transaction').mockResolvedValue({sales:{grossSales:'100.00',tax:'0.00',grossProfit:'30.00',netProfit:'20.00',margin:'30.00'},stock:{unknownItems:0}} as any);
    const res=await request(admin).get('/api/admin/dashboard').query({start:'2026-12-06T00:00:00Z',end:'2026-12-06T23:59:59Z',branchIds:'branch'}).set('Authorization','Bearer '+token);
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({employees:{total:4,active:3},orders:{total:3,completed:2,cancelled:1,dineIn:2,takeaway:1},payments:{pending:2,succeeded:3,byMethod:[{method:'CASH',amount:'100.50'}]},sales:{collections:'100.50',refunds:'10.25',netCollections:'90.25'},expenses:{purchases:'5.25',operating:'20.00',payroll:'30.00',total:'50.00'},inventory:{items:9,lowStock:2},tasks:{completed:4,pending:2,overdue:2}});
  });
});
