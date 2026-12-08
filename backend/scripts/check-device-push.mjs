import 'dotenv/config';
import {PrismaClient} from '@prisma/client';
const prisma=new PrismaClient();
try{
 const owner=await prisma.user.findUnique({where:{email:'mathan007.2007@gmail.com'},select:{status:true,archivedAt:true,googleEmailVerified:true,googleSubject:true,role:{select:{name:true}}}});
 console.log('Super Admin ready:',!!owner&&owner.status==='ACTIVE'&&!owner.archivedAt&&owner.role.name==='ADMIN'&&!!owner.googleSubject&&owner.googleEmailVerified);
 console.log('Registered push devices:',await prisma.session.count({where:{revokedAt:null,pushToken:{not:null},user:{status:'ACTIVE',archivedAt:null}}}));
 console.table(await prisma.pushDelivery.findMany({take:20,orderBy:{createdAt:'desc'},select:{kind:true,status:true,errorCode:true,createdAt:true,updatedAt:true}}));
 const duplicates=await prisma.session.groupBy({by:['userId'],where:{revokedAt:null,mobileAccessHash:{not:null}},_count:{id:true},having:{id:{_count:{gt:1}}}});
 console.log('Accounts with multiple active mobile sessions:',duplicates.length);
}finally{await prisma.$disconnect();}
