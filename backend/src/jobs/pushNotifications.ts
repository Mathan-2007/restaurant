import { createHash } from 'node:crypto';
import { prisma } from '../config/database.js';
import type { OutboxEvent, PushDelivery } from '@prisma/client';
const taskKind='push.task.assigned';
export function pushKind(type:string){return type===taskKind?'TASK':type==='order.revised'?'REVISION':null;}
const active={status:'ACTIVE' as const,archivedAt:null};
async function recipients(kind:string,shopId:string,resourceId:string){
  const shop={active:true,archivedAt:null};
  const users=await prisma.employeeShopAssignment.findMany({where:{shopId,shop,user:{...active,role:{name:kind==='REVISION'?'KITCHEN_STAFF':{in:['WAITER','CASHIER','KITCHEN_STAFF','OUTLET']}},...(kind==='TASK'?{taskAssignments:{some:{assignmentId:resourceId,assignment:{shopId,scheduledEnd:{gt:new Date()},status:{notIn:['CANCELLED','COMPLETED','REJECTED']}}}}}:{})}},select:{userId:true}});
  return prisma.session.findMany({where:{userId:{in:users.map(x=>x.userId)},revokedAt:null,mobileAccessHash:{not:null},pushToken:{not:null},user:active},select:{id:true,userId:true,pushToken:true}});
}
export async function enqueuePush(event:Pick<OutboxEvent,'id'|'type'|'payload'|'createdAt'>){
  const kind=pushKind(event.type);if(!kind)return;
  // No stale alerts from old deployments or delayed workers.
  if(Date.now()-event.createdAt.getTime()>24*3600_000)return;
  const data=event.payload as {shopId?:string,taskId?:string,orderId?:string};
  const resourceId=kind==='TASK'?data.taskId:data.orderId;
  if(!data.shopId||!resourceId)return;
  const targets=await recipients(kind,data.shopId,resourceId);
  if(targets.length)await prisma.pushDelivery.createMany({data:targets.map(s=>({eventId:event.id,sessionId:s.id,shopId:data.shopId!,resourceId,kind})),skipDuplicates:true});
}
const headers=()=>({'Content-Type':'application/json',Accept:'application/json',...(process.env.EXPO_PUSH_ACCESS_TOKEN?{Authorization:'Bearer '+process.env.EXPO_PUSH_ACCESS_TOKEN}:{})});
const endpoint='https://exp.host/--/api/v2/push/';
async function expo(path:string,body:unknown){
  const response=await fetch(endpoint+path,{method:'POST',headers:headers(),body:JSON.stringify(body),signal:AbortSignal.timeout(12000)});
  if(!response.ok)throw Object.assign(new Error('Push provider HTTP failure'),{status:response.status});
  return response.json() as Promise<any>;
}
export function pushMessage(row:Pick<PushDelivery,'kind'|'eventId'|'resourceId'|'shopId'>,to:string){
  const revised=row.kind==='REVISION';
  return {to,title:revised?'Kitchen order edited':'New task assigned',body:revised?'Open DinePilot to review the updated order.':'Open DinePilot to view your assigned task.',channelId:revised?'kitchen-revisions-v2':'task-assignments-v1',sound:revised?'dinepilot_revision.wav':'default',priority:'high',ttl:3600,data:{eventId:row.eventId,kind:row.kind,resourceId:row.resourceId,shopId:row.shopId}};
}
async function finalizeError(row:PushDelivery,token:string|undefined,code:string){
  if(code==='DeviceNotRegistered'&&token)await prisma.session.updateMany({where:{id:row.sessionId,pushToken:token},data:{pushToken:null}});
  const retry=code==='MessageRateExceeded'&&row.attempts<5;
  await prisma.pushDelivery.update({where:{id:row.id},data:{status:retry?'PENDING':'FAILED',errorCode:code,nextAttemptAt:new Date(Date.now()+Math.min(600000,15000*2**row.attempts))}});
}
export async function processPushQueue(){
  const now=new Date();
  // Ambiguous sends (crash or timeout) are not blindly retried; prevent duplicate alerts.
  await prisma.pushDelivery.updateMany({where:{status:'SENDING',updatedAt:{lt:new Date(Date.now()-120000)}},data:{status:'UNKNOWN',errorCode:'AMBIGUOUS_SEND'}});
  const rows=await prisma.pushDelivery.findMany({where:{status:'PENDING',nextAttemptAt:{lte:now}},take:20,orderBy:{createdAt:'asc'}});
  for(const row of rows){
    const claim=await prisma.pushDelivery.updateMany({where:{id:row.id,status:'PENDING'},data:{status:'SENDING',attempts:{increment:1}}});
    if(!claim.count)continue;
    let token:string|undefined;
    try{
      const targets=await recipients(row.kind,row.shopId,row.resourceId);
      token=targets.find(s=>s.id===row.sessionId)?.pushToken??undefined;
      if(!token || now.getTime()-row.createdAt.getTime()>3600000){await prisma.pushDelivery.update({where:{id:row.id},data:{status:'SKIPPED'}});continue;}
      const result=await expo('send',pushMessage(row,token));
      const ticket=Array.isArray(result.data)?result.data[0]:result.data;
      if(ticket?.status==='ok'&&typeof ticket.id==='string')await prisma.pushDelivery.update({where:{id:row.id},data:{status:'TICKET',ticketId:ticket.id,tokenHash:createHash('sha256').update(token).digest('hex'),nextAttemptAt:new Date(Date.now()+15*60000)}});
      else await finalizeError(row,token,String(ticket?.details?.error??'INVALID_TICKET').slice(0,191));
    }catch(e){
      const status=(e as {status?:number}).status;
      const retry=(status===429||(status!=null&&status>=500))&&row.attempts<5;
      await prisma.pushDelivery.update({where:{id:row.id},data:{status:retry?'PENDING':status?'FAILED':'UNKNOWN',errorCode:status?'HTTP_'+status:'AMBIGUOUS_SEND',nextAttemptAt:new Date(Date.now()+Math.min(600000,15000*2**row.attempts))}});
    }
  }
  const receipts=await prisma.pushDelivery.findMany({where:{status:'TICKET',nextAttemptAt:{lte:now},ticketId:{not:null}},take:50,include:{session:{select:{pushToken:true}}}});
  if(!receipts.length)return;
  const result=await expo('getReceipts',{ids:receipts.map(r=>r.ticketId)});
  for(const row of receipts){
    const receipt=result.data?.[row.ticketId!];
    if(receipt?.status==='ok')await prisma.pushDelivery.update({where:{id:row.id},data:{status:'PROVIDER_ACCEPTED'}});
    else if(receipt?.status==='error')await finalizeError(row,row.session.pushToken && createHash('sha256').update(row.session.pushToken).digest('hex')===row.tokenHash?row.session.pushToken:undefined,String(receipt.details?.error??'RECEIPT_ERROR').slice(0,191));
    else await prisma.pushDelivery.update({where:{id:row.id},data:{status:now.getTime()-row.createdAt.getTime()>23*3600000?'UNKNOWN':'TICKET',nextAttemptAt:new Date(Date.now()+10*60000)}});
  }
}
