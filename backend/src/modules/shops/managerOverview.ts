import { Prisma, type PrismaClient } from '@prisma/client';

type ShopRow = { id: string; name: string; code: string; address: string | null; isOpen: boolean; timezone: string; settings: { timezone: string; currency: string } | null };
type OverviewDb = Pick<PrismaClient, 'order' | 'taskAssignment' | 'employeeShopAssignment' | 'shift' | 'remainingFoodRecord' | 'notification'>;
const activeStatuses = new Set(['DRAFT', 'SUBMITTED', 'ACCEPTED', 'PREPARING', 'PARTIALLY_READY', 'READY', 'SERVED', 'AWAITING_PAYMENT']);
const completeStatuses = new Set(['PAID', 'COMPLETED']);
const liveTaskStatuses = new Set(['SCHEDULED', 'AVAILABLE', 'IN_PROGRESS', 'AWAITING_EVIDENCE']);

export function branchDayBounds(now: Date, timezone: string) {
  const date = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' });
  const parts = Object.fromEntries(date.formatToParts(now).map(p => [p.type, p.value]));
  const y = Number(parts.year), m = Number(parts.month), d = Number(parts.day);
  const clock = new Intl.DateTimeFormat('en-GB', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const utcForLocal = (wallTime: number) => {
    let guess = wallTime;
    for (let i = 0; i < 3; i++) {
      const p = Object.fromEntries(clock.formatToParts(new Date(guess)).map(part => [part.type, part.value]));
      const represented = Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour), Number(p.minute));
      guess += wallTime - represented;
    }
    return new Date(guess);
  };
  return { start: utcForLocal(Date.UTC(y, m - 1, d)), end: utcForLocal(Date.UTC(y, m - 1, d + 1)), yesterdayStart: utcForLocal(Date.UTC(y, m - 1, d - 1)) };
}

function countMap(rows: {shopId: string; _count: {_all:number}}[]) {
  return new Map(rows.map(row => [row.shopId, row._count._all]));
}

/** Group only authorized shops with matching local-day boundaries. Bound each IN list to 100 shops. */
export async function summarizeManagerShops(db: OverviewDb, shops: ShopRow[], now = new Date()) {
  const groups = new Map<string, ShopRow[]>();
  for (const shop of shops) {
    const timezone = shop.settings?.timezone ?? shop.timezone ?? 'Asia/Kolkata';
    const group = groups.get(timezone) ?? [];
    group.push(shop); groups.set(timezone, group);
  }
  const summaries = new Map<string, {
    shop: { id: string; name: string; code: string; address: string|null; isOpen: boolean; timezone: string; currency: string };
    today: { sales: number; orders: number; activeOrders: number; completedOrders: number };
    employees: {total:number;working:number}; tasks: { assigned:number;completed:number;ongoing:number;overdue:number };
    missingYesterdayRemainingFood: boolean; operationalAlertCount: number;
  }>();
  for (const [timezone, group] of groups) {
    const { start, end, yesterdayStart } = branchDayBounds(now, timezone);
    for (let offset = 0; offset < group.length; offset += 100) {
      const batch = group.slice(offset, offset + 100);
      const shopId = { in: batch.map(shop => shop.id) };
      const [orders, tasks, employees, working, remaining, notifications] = await Promise.all([
        db.order.groupBy({ by: ['shopId','status'], where: { shopId, createdAt: { gte: start, lt: end } }, _count: { _all: true }, _sum: { confirmedTotal: true } }),
        db.taskAssignment.findMany({ where: { shopId, scheduledStart: { lt: end }, scheduledEnd: { gt: start } }, select: { shopId: true, status: true, scheduledStart: true, scheduledEnd: true, operationalType: true } }),
        db.employeeShopAssignment.groupBy({ by: ['shopId'], where: { shopId, user: { status: 'ACTIVE', archivedAt: null } }, _count: { _all: true } }),
        db.shift.groupBy({ by: ['shopId'], where: { shopId, startsAt: { lte: now }, endsAt: { gt: now }, attendance: { checkedInAt: { not: null }, checkedOutAt: null } }, _count: { _all: true } }),
        db.remainingFoodRecord.groupBy({ by: ['shopId'], where: { shopId, createdAt: { gte: yesterdayStart, lt: start } }, _count: { _all: true } }),
        db.notification.groupBy({ by: ['shopId'], where: { shopId, type: { in: ['FOOD_QUANTITY_DISCREPANCY', 'OPERATION_ALERT'] } }, _count: { _all: true } }),
      ]);
      const employeeCounts = countMap(employees), workingCounts = countMap(working), remainingCounts = countMap(remaining), alertCounts = countMap(notifications);
      const sales = new Map<string, Prisma.Decimal>();
      for (const shop of batch) {
        summaries.set(shop.id, {
          shop: { id: shop.id, name: shop.name, code: shop.code, address: shop.address, isOpen: shop.isOpen, timezone, currency: shop.settings?.currency ?? 'INR' },
          today: { sales: 0, orders: 0, activeOrders: 0, completedOrders: 0 },
          employees: { total: employeeCounts.get(shop.id) ?? 0, working: workingCounts.get(shop.id) ?? 0 },
          tasks: { assigned: 0, completed: 0, ongoing: 0, overdue: 0 },
          missingYesterdayRemainingFood: !remainingCounts.get(shop.id), operationalAlertCount: alertCounts.get(shop.id) ?? 0,
        });
      }
      for (const order of orders) {
        const today = summaries.get(order.shopId)!.today;
        today.orders += order._count._all;
        if (activeStatuses.has(order.status)) today.activeOrders += order._count._all;
        if (completeStatuses.has(order.status)) today.completedOrders += order._count._all;
        sales.set(order.shopId, (sales.get(order.shopId) ?? new Prisma.Decimal(0)).plus(order._sum.confirmedTotal ?? 0));
      }
      for (const [id, value] of sales) summaries.get(id)!.today.sales = value.toNumber();
      for (const task of tasks) {
        const counts = summaries.get(task.shopId)!.tasks;
        const live = liveTaskStatuses.has(task.status);
        const ended = task.scheduledEnd <= now;
        counts.assigned++;
        if (task.status === 'COMPLETED' || (live && task.operationalType === 'SERVICE_SHIFT' && ended)) counts.completed++;
        if (task.status === 'OVERDUE' || (live && task.operationalType !== 'SERVICE_SHIFT' && ended)) counts.overdue++;
        if (live && task.scheduledStart <= now && !ended) counts.ongoing++;
      }
    }
  }
  return shops.map(shop => summaries.get(shop.id)!);
}
