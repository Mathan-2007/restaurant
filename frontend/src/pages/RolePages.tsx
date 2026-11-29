import { TaskManagementPage } from './TaskManagementPage'
import { TeamPage } from './TeamPage'
import { InventoryAccounting } from './InventoryAccounting'
import { RemainingFoodPage } from './RemainingFoodPage'
import { useState } from 'react'
import { reportDates, reportRanges } from '../services/reportDates'
import { ErrorNotice, LoadState } from '../components/Operations'
import { post, apiClient, getApiUrl } from '../services/apiClient'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Bell, Coins, ReceiptText, Search, Store, UtensilsCrossed, Warehouse } from 'lucide-react'

const api = apiClient

function PageHeader({ title, subtitle, action }: { title: string; subtitle: string; action?: string }) {
  return <div className="operation-page-heading"><div><p className="eyebrow">Operations</p><h2>{title}</h2><span>{subtitle}</span></div>{action && <button className="primary-button compact">{action}</button>}</div>
}

type ReportBranch = { timezone?: string; settings?: { currency?: string } | null }

function ManagerSalesReport({ shopId, branch }: { shopId: string; branch?: ReportBranch }) {
  const [range, setRange] = useState('today')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [asOf, setAsOf] = useState(() => new Date())
  const timezone = branch?.timezone ?? 'Asia/Kolkata'
  const currency = branch?.settings?.currency ?? 'INR'
  const valid = range !== 'custom' || Boolean(from && to && from <= to)
  const dates = valid ? reportDates(range, from, to, asOf, timezone) : null
  const filters = dates && new URLSearchParams({ start: dates.start.toISOString(), end: dates.end.toISOString() })
  const query = useQuery({
    queryKey: ['manager-page', shopId, 'Reports', filters?.toString()], enabled: valid,
    queryFn: () => api<{
      revenue: string; orderCount: number; averageOrderValue: string; legacyOrders: number;
      paymentMethods: { methodCode: string; _count: { _all: number }; _sum: { amount: string | null } }[];
    }>(`/api/reports/${shopId}/sales?${filters}`),
  })
  const money = new Intl.NumberFormat(undefined, { style: 'currency', currency })
  return <>
    <PageHeader title="Reports & analytics" subtitle="Recognized gross sales and payment collections for this branch" />
    <div className="admin-toolbar">
      <label>Date range<select value={range} onChange={(event) => { setRange(event.target.value); setAsOf(new Date()) }}>
        {reportRanges.map(([value, label]) => <option value={value} key={value}>{label}</option>)}
      </select></label>
      {range === 'custom' && <>
        <label>Start date<input type="date" value={from} onChange={(event) => setFrom(event.target.value)} /></label>
        <label>End date<input type="date" value={to} min={from || undefined} onChange={(event) => setTo(event.target.value)} /></label>
      </>}
      <span>Reporting timezone {timezone}</span>
      <button className="secondary-button" onClick={() => setAsOf(new Date())} disabled={!valid}>Refresh totals</button>
    </div>
    {!valid && <p role="status">Choose a valid start and end date.</p>}
    {valid && <LoadState loading={query.isLoading} error={query.error} empty={!query.data} emptyMessage="No sales report for this period.">
      {query.data && <>
        {query.data.legacyOrders > 0 && <p role="status">{query.data.legacyOrders} older paid or completed orders lack a recognition record. Their sales are excluded.</p>}
        <section className="metric-grid">
          <article className="metric-card"><p>Recognized gross sales</p><strong>{money.format(Number(query.data.revenue))}</strong></article>
          <article className="metric-card"><p>Recognized orders</p><strong>{query.data.orderCount}</strong></article>
          <article className="metric-card"><p>Average order</p><strong>{money.format(Number(query.data.averageOrderValue))}</strong></article>
        </section>
        <article className="panel data-panel">
          <div className="panel-heading"><h2>Payment collections</h2><a href={`${getApiUrl()}/api/operations/${shopId}/reports/sales.csv?${filters}`}>Download sales CSV</a></div>
          <div className="directory-list">{query.data.paymentMethods.length ? query.data.paymentMethods.map((row) =>
            <div className="directory-row" key={row.methodCode}><Coins size={18} /><div><strong>{row.methodCode}</strong><small>{row._count._all} payments</small></div><b>{money.format(Number(row._sum.amount ?? 0))}</b></div>
          ) : <div className="empty-state">No collections in this period.</div>}</div>
        </article>
      </>}
    </LoadState>}
    {query.isError && <button className="secondary-button" onClick={() => void query.refetch()}>Retry report</button>}
  </>
}

export function ManagerPages({ shopId, page, onSelectShop, isAdmin = false, branch }: { shopId: string; page: string; onSelectShop: (id: string) => void; isAdmin?: boolean; branch?: ReportBranch }) {
  const query = useQuery({ queryKey: ['manager-page', shopId, page], enabled: page === 'Shops', queryFn: () => api('/api/shops') })

  if (page === 'Reports') return <ManagerSalesReport key={shopId} shopId={shopId} branch={branch} />

  if (page === 'Shops') return <><PageHeader title="Assigned shops" subtitle="Switch to an authorized branch" /><div className="shop-grid">{query.data?.map((shop: any) => <article className="shop-card" key={shop.id}><div className="shop-icon"><Store /></div><h3>{shop.name}</h3><p>{shop.code}</p><button onClick={() => onSelectShop(shop.id)}>Select branch</button><span className={shop.isOpen ? 'status-chip' : 'status-chip danger'}>{shop.isOpen ? 'Open' : 'Closed'}</span></article>)}</div></>

  if (page === 'Employees') return <><PageHeader title="Employees" subtitle="Employee accounts and shift schedules" /><TeamPage shopId={shopId} /></>
  if (page === 'Menu') return <><PageHeader title="Menu management" subtitle="Prices, availability, variants and add-ons"  /><MenuManager shopId={shopId} /></>
  if (page === 'Tasks') return <TaskManagementPage shopId={shopId} />
  if (page === 'Inventory') return <><PageHeader title="Inventory" subtitle="Ingredient movements, valuation and recipes" /><InventoryAccounting shopId={shopId} isAdmin={isAdmin} /></>
  if (page === 'Orders') return <><PageHeader title="Orders" subtitle="Monitor every branch order and revision" /><OrderMonitor shopId={shopId} /></>
  return <><PageHeader title="Shop settings" subtitle="Hours, tax, availability and operational policies"  /><ShopSettings shopId={shopId} /></>
}

export function EmployeeDirectory({ shopId }: { shopId: string }) {
  const query = useQuery({ queryKey: ['employees-full', shopId], queryFn: () => api(`/api/employees/${shopId}?limit=50`) })
  return <article className="panel data-panel"><div className="panel-heading"><h2>Team</h2><label className="search-field"><Search size={16}/><input placeholder="Search employee" /></label></div><div className="directory-list">{query.data?.items?.map((employee: any) => <div className="directory-row" key={employee.id}><div className="avatar">{employee.fullName[0]}</div><div><strong>{employee.fullName}</strong><small>{employee.email} · {employee.role.name.replace('_', ' ')}</small></div><span className={employee.status === 'ACTIVE' ? 'status-chip' : 'status-chip danger'}>{employee.status}</span></div>) || <div className="empty-state">No employees found.</div>}</div></article>
}

type ManagedItem = { id: string; name: string; description?: string; price: string; soldOut: boolean }
type ManagedCategory = { id: string; name: string; items: ManagedItem[] }

export function MenuManager({ shopId }: { shopId: string }) {
  const base = `/api/menu/${shopId}`
  const client = useQueryClient()
  const query = useQuery({ queryKey: ['menu-manager', shopId], queryFn: () => api<ManagedCategory[]>(base) })
  const [editing, setEditing] = useState<ManagedItem | null>(null)
  const [category, setCategory] = useState<ManagedCategory | null>(null)
  const refresh = () => client.invalidateQueries({ predicate: ({ queryKey }) => queryKey[1] === shopId })
  const save = useMutation({ mutationFn: ({ url, method, body }: { url: string; method: string; body: unknown }) => api(url, { method, body: JSON.stringify(body) }), onSuccess: async () => {
    setEditing(null)
    setCategory(null)
    await refresh()
  } })
  return <article className="panel data-panel"><div className="panel-heading"><h2>Categories & items</h2></div><ErrorNotice error={save.error} />
    <form className="form-body" key={category?.id ?? 'new-category'} onSubmit={(event) => {
      event.preventDefault()
      const form = new FormData(event.currentTarget)
      save.mutate({ url: category ? `${base}/categories/${category.id}` : `${base}/categories`, method: category ? 'PATCH' : 'POST', body: { name: form.get('name') } })
      if (!category) event.currentTarget.reset()
    }}>
      <label>{category ? 'Rename category' : 'New category name'}<input name="name" defaultValue={category?.name} required minLength={2} maxLength={80} /></label>
      <div className="inline-actions"><button className="secondary-button" disabled={save.isPending}>{category ? 'Save category' : 'Add category'}</button>{category && <button type="button" className="secondary-button" onClick={() => setCategory(null)}>Cancel</button>}</div>
    </form>
    <LoadState loading={query.isLoading} error={query.error} empty={!query.data?.length} emptyMessage="Create a category before adding items.">
      <form className="form-body" key={editing?.id ?? 'new-item'} onSubmit={(event) => {
        event.preventDefault()
        const form = new FormData(event.currentTarget)
        const body = { name: form.get('name'), price: form.get('price'), description: form.get('description') }
        save.mutate({ url: editing ? `${base}/items/${editing.id}` : `${base}/items`, method: editing ? 'PATCH' : 'POST', body: editing ? body : { ...body, categoryId: form.get('category') } })
        if (!editing) event.currentTarget.reset()
      }}>
        {!editing && <label>Category<select name="category" required><option value="">Select category</option>{query.data?.map((row) => <option key={row.id} value={row.id}>{row.name}</option>)}</select></label>}
        <label>Item name<input name="name" defaultValue={editing?.name} required minLength={2} maxLength={120} /></label>
        <label>Price<input name="price" defaultValue={editing?.price} inputMode="decimal" required /></label>
        <label>Description<textarea name="description" defaultValue={editing?.description} maxLength={500} /></label>
        <div className="inline-actions"><button className="primary-button compact" disabled={save.isPending}>{editing ? 'Save item' : 'Add item'}</button>{editing && <button type="button" className="secondary-button" onClick={() => setEditing(null)}>Cancel</button>}</div>
      </form>
      <div className="menu-grid">{query.data?.map((row) => <section className="menu-category" key={row.id}><h3>{row.name}</h3>
        <button className="secondary-button" onClick={() => setCategory(row)}>Rename category</button>
        {row.items.map((item) => <div className="menu-row" key={item.id}><div><strong>{item.name}</strong><small>{item.description}</small></div><b>₹{item.price}</b><div className="inline-actions">
          <button className="secondary-button" onClick={() => setEditing(item)}>Edit</button>
          <button className="secondary-button" disabled={save.isPending} onClick={() => save.mutate({ url: `${base}/items/${item.id}`, method: 'PATCH', body: { soldOut: !item.soldOut } })}>{item.soldOut ? 'Mark available' : 'Mark sold out'}</button>
        </div></div>)}
      </section>)}</div>
    </LoadState>
  </article>
}

export function TaskManager({ shopId }: { shopId: string }) {
  const query = useQuery({ queryKey: ['task-manager', shopId], queryFn: () => api(`/api/tasks/${shopId}`) })
  return <article className="panel data-panel"><div className="panel-heading"><h2>Timeline</h2></div><div className="timeline-list">{query.data?.map((task: any) => <div className="timeline-row" key={task.id}><time>{new Date(task.scheduledStart).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</time><div><strong>{task.title}</strong><small>{task.status} · {task.completionMode}</small></div><span className="status-chip">{task.members?.length || 0} assigned</span></div>) || <div className="empty-state">No tasks scheduled.</div>}</div></article>
}

export function InventoryManager({ shopId }: { shopId: string }) {
  const query = useQuery({ queryKey: ['inventory-manager', shopId], queryFn: () => api(`/api/inventory/${shopId}`) })
  return <article className="panel data-panel"><div className="panel-heading"><h2>Stock levels</h2></div><div className="directory-list">{query.data?.map((item: any) => { const low = Number(item.quantity) < Number(item.minimum); return <div className="directory-row" key={item.id}><Warehouse size={18}/><div><strong>{item.name}</strong><small>{item.unit}</small></div><b>{item.quantity}</b><span className={low ? 'status-chip danger' : 'status-chip'}>{low ? 'Low stock' : 'Healthy'}</span></div> })}</div></article>
}

export function OrderMonitor({ shopId }: { shopId: string }) {
  const query = useQuery({ queryKey: ['order-monitor', shopId], queryFn: () => api(`/api/orders/${shopId}?limit=50`) })
  return <article className="panel data-panel"><div className="panel-heading"><h2>Live orders</h2></div><div className="directory-list">{query.data?.items?.map((order: any) => <div className="directory-row" key={order.id}><UtensilsCrossed size={18}/><div><strong>{order.orderNumber}</strong><small>{order.type.replace('_', ' ')} · {order.items?.length || 0} items</small></div><b>₹{Number(order.total).toFixed(2)}</b><span className="status-chip">{order.status}</span></div>)}</div></article>
}

export function ShopSettings({ shopId }: { shopId: string }) {
  const client = useQueryClient()
  const url = `/api/shops/${shopId}/settings`
  const query = useQuery({ queryKey: ['shop-settings', shopId], queryFn: () => api(url) })
  const save = useMutation({ mutationFn: (body: unknown) => api(url, { method: 'PATCH', body: JSON.stringify(body) }), onSuccess: () => client.invalidateQueries({ queryKey: ['shop-settings', shopId] }) })
  const change = useMutation({ mutationFn: (open: boolean) => post(`/api/inventory/${shopId}/${open ? 'open' : 'close'}`), onSuccess: () => client.invalidateQueries({ predicate: ({ queryKey }) => queryKey[1] === shopId }) })
  const settings = query.data?.settings
  return <article className="panel data-panel">
    <ErrorNotice error={save.error || change.error} />
    <LoadState loading={query.isLoading} error={query.error} empty={!query.data?.shop} emptyMessage="Branch settings are unavailable.">
      <form className="form-body" onSubmit={(event) => {
        event.preventDefault()
        const form = new FormData(event.currentTarget)
        save.mutate({
          name: form.get('name'), address: form.get('address') || null, timezone: form.get('timezone'),
          upiId: String(form.get('upiId') ?? '').trim() || null,
          upiMerchantName: String(form.get('upiMerchantName') ?? '').trim() || null,
          paymentConfigReason: String(form.get('paymentConfigReason') ?? '').trim() || undefined,
          openingTime: form.get('openingTime') || null, closingTime: form.get('closingTime') || null,
          orderStartTime: form.get('orderStartTime') || null, orderEndTime: form.get('orderEndTime') || null,
          taxPercent: form.get('taxPercent'), currency: form.get('currency'), dineInAvailable: form.has('dineInAvailable'),
          takeawayAvailable: form.has('takeawayAvailable'), takeawayStartsBeforePayment: form.has('takeawayStartsBeforePayment'),
        })
      }}>
        <label>Shop name<input name="name" required defaultValue={query.data?.shop?.name} /></label>
        <label>Address<input name="address" defaultValue={query.data?.shop?.address ?? ''} /></label>
        <label>Timezone<input name="timezone" required defaultValue={query.data?.shop?.timezone} /></label>
        <div className="settings-grid">{([['openingTime', 'Opening time'], ['closingTime', 'Closing time'], ['orderStartTime', 'First order'], ['orderEndTime', 'Last order']] as const).map(([name, label]) =>
          <label key={name}>{label}<input type="time" name={name} defaultValue={settings?.[name] ?? ''} /></label>)}</div>
        <label>Tax rate (%)<input name="taxPercent" inputMode="decimal" required defaultValue={settings?.taxPercent ?? '0'} /></label>
        <label>Currency<select name="currency" defaultValue={settings?.currency ?? 'INR'}>{['INR', 'USD', 'EUR', 'GBP'].map((currency) => <option key={currency}>{currency}</option>)}</select></label>
        <fieldset>
          <legend>Manual UPI payment</legend>
          <p>Use the branch’s business payment address. RestaurantOS generates the QR but the cashier confirms that the payment arrived.</p>
          <label>Business UPI ID<input name="upiId" defaultValue={settings?.upiId ?? ''} maxLength={120} autoComplete="off" placeholder="branch@bank" /></label>
          <label>Merchant name<input name="upiMerchantName" defaultValue={settings?.upiMerchantName ?? ''} maxLength={80} /></label>
          <label>Reason for changing payment settings<input name="paymentConfigReason" minLength={5} maxLength={500} /></label>
        </fieldset>
        <label><input type="checkbox" name="dineInAvailable" defaultChecked={settings?.dineInAvailable ?? true} /> Accept dine-in orders</label>
        <label><input type="checkbox" name="takeawayAvailable" defaultChecked={settings?.takeawayAvailable ?? true} /> Accept takeaway orders</label>
        <label><input type="checkbox" name="takeawayStartsBeforePayment" defaultChecked={settings?.takeawayStartsBeforePayment ?? false} /> Release takeaway to the kitchen before collecting payment</label>
        <div className="inline-actions"><button className="primary-button compact" disabled={save.isPending}>Save settings</button>
          <button type="button" className="secondary-button" disabled={change.isPending} onClick={() => change.mutate(!query.data?.shop?.isOpen)}>{query.data?.shop?.isOpen ? 'Close branch' : 'Open branch'}</button></div>
        {save.isSuccess && <p role="status">Branch settings saved.</p>}
      </form>
    </LoadState>
  </article>
}

export function KitchenPage({ shopId, page }: { shopId: string; page: string }) {
  const query = useQuery({ queryKey: ['kitchen-page', shopId, page], queryFn: () => api(`/api/kitchen/${shopId}/tickets`) })
  return <><PageHeader title={page === 'Tasks' ? 'Kitchen tasks' : 'Live kitchen'} subtitle="Real-time production and order tracking" /><section className="kitchen-grid">{query.data?.map((ticket: any) => <article className="kitchen-card" key={ticket.id}><header><div><strong>{ticket.order?.orderNumber}</strong><small>{ticket.order?.type}</small></div><span className="status-chip">{ticket.status}</span></header><div className="kitchen-items">{ticket.items.map((item: any) => <div key={item.id}><b>{item.quantity}×</b><span>{item.name}</span><span className="status-chip">{item.status}</span></div>)}</div><footer><button>Accept</button><button className="primary-button compact">Mark ready</button></footer></article>) || <div className="empty-state">No live kitchen orders.</div>}</section></>
}

export function WaiterPage({ shopId, page }: { shopId: string; page: string }) {
  const tables = useQuery({ queryKey: ['waiter-tables', shopId], queryFn: () => api(`/api/shops/${shopId}/tables`) })
  const orders = useQuery({ queryKey: ['waiter-orders', shopId], queryFn: () => api(`/api/orders/${shopId}?limit=50`) })
  if (page === 'Tables') return <><PageHeader title="Table floor" subtitle="Availability, reservations and active sessions" action="Add reservation" /><section className="table-grid">{tables.data?.map((table: any) => <article className={`table-card ${table.status.toLowerCase()}`} key={table.id}><Store/><strong>{table.name || table.number}</strong><span>{table.capacity} seats</span><small>{table.status.replace('_', ' ')}</small></article>)}</section></>
  return <><PageHeader title={page === 'New Order' ? 'Create order' : 'My orders'} subtitle="Dine-in and takeaway service tracking" /><article className="panel data-panel"><div className="directory-list">{orders.data?.items?.map((order: any) => <div className="directory-row" key={order.id}><div className="avatar"><ReceiptText size={18}/></div><div><strong>{order.orderNumber}</strong><small>{order.type.replace('_', ' ')}</small></div><b>₹{Number(order.total).toFixed(2)}</b><span className="status-chip">{order.status}</span></div>)}</div></article></>
}

export function CashierPage({ shopId, page }: { shopId: string; page: string }) {
  const orders = useQuery({ queryKey: ['cashier-orders', shopId], queryFn: () => api(`/api/orders/${shopId}?limit=50`) })
  const invoices = useQuery({ queryKey: ['cashier-invoices', shopId], enabled: page === 'Invoices', queryFn: () => api(`/api/payments/${shopId}/invoices`) })
  return <><PageHeader title={page === 'Cash Session' ? 'Cash session' : page} subtitle="Billing, payments, refunds and settlement" action={page === 'Takeaway' ? 'New takeaway' : page === 'Cash Session' ? 'Open drawer' : undefined} /><section className="cashier-grid"><article className="panel data-panel"><div className="panel-heading"><h2>{page === 'Invoices' ? 'Invoices' : 'Payment queue'}</h2></div><div className="directory-list">{(page === 'Invoices' ? invoices.data?.items : orders.data?.items)?.map((item: any) => <div className="directory-row" key={item.id}><div className="avatar"><ReceiptText size={18}/></div><div><strong>{item.orderNumber || item.invoiceNumber}</strong><small>{item.status || item.createdAt}</small></div><b>₹{Number(item.total || item.amount || 0).toFixed(2)}</b><span className="status-chip">{item.status || 'Invoice'}</span></div>)}</div></article><article className="panel"><div className="panel-heading"><h2>Settlement summary</h2></div><div className="settings-grid"><label>Opening balance<input defaultValue="0.00" /></label><label>Cash collected<input disabled value="0.00" /></label><label>Expected closing<input disabled value="0.00" /></label><label>Actual closing<input /></label></div></article></section></>
}

export function NotificationsPage({ shopId }: { shopId: string }) {
  const query = useQuery({ queryKey: ['notifications-full', shopId], queryFn: () => api(`/api/notifications/${shopId}?limit=50`) })
  const qc = useQueryClient()
  const readAll = useMutation({ mutationFn: () => api(`/api/notifications/${shopId}/read-all`, { method: 'POST' }), onSuccess: () => qc.invalidateQueries({ queryKey: ['notifications-full', shopId] }) })
  return <><PageHeader title="Notification center" subtitle="Unread shop and role notifications" action="Mark all read" /><article className="panel data-panel"><div className="directory-list">{query.data?.items?.map((item: any) => <div className="directory-row" key={item.id}><div className={item.read ? 'avatar' : 'avatar unread'}><Bell /></div><div><strong>{item.title}</strong><small>{item.body}</small></div><span className={item.read ? 'status-chip' : 'status-chip danger'}>{item.read ? 'Read' : 'Unread'}</span></div>) || <div className="empty-state">No notifications.</div>}</div><button className="primary-button compact page-action" onClick={() => readAll.mutate()} disabled={readAll.isPending}>Mark all read</button></article></>
}

export function ReservationsPage({ shopId }: { shopId: string }) {
  const reservations = useQuery({ queryKey: ['reservations', shopId], queryFn: () => api(`/api/operations/${shopId}/reservations`) })
  const tables = useQuery({ queryKey: ['reservation-tables', shopId], queryFn: () => api(`/api/shops/${shopId}/tables`) })
  return <><PageHeader title="Table reservations" subtitle="Schedule seated guests and manage reservation status" action="New reservation" /><section className="table-grid">{tables.data?.map((table: any) => <article className="table-card" key={table.id}><Store/><strong>{table.name || table.number}</strong><span>{table.capacity} seats</span><small>{table.status}</small></article>)}</section><article className="panel data-panel"><div className="panel-heading"><h2>Reservations</h2></div><div className="directory-list">{reservations.data?.map((item: any) => <div className="directory-row" key={item.id}><div className="avatar"><Store /></div><div><strong>{item.customerName}</strong><small>{new Date(item.reservedAt).toLocaleString()} · Party of {item.partySize}</small></div><span className="status-chip">{item.status}</span></div>) || <div className="empty-state">No reservations.</div>}</div></article></>
}

export function WaitingQueuePage({ shopId }: { shopId: string }) {
  const query = useQuery({ queryKey: ['waiting', shopId], queryFn: () => api(`/api/operations/${shopId}/waiting`) })
  return <><PageHeader title="Customer waiting queue" subtitle="Call, seat or cancel waiting parties" action="Add guest" /><article className="panel data-panel"><div className="directory-list">{query.data?.map((entry: any, index: number) => <div className="directory-row" key={entry.id}><div className="queue-number">#{index + 1}</div><div><strong>{entry.customerName || 'Walk-in guest'}</strong><small>Party of {entry.partySize}</small></div><button className="secondary-button">Call</button><button className="primary-button compact">Seat</button></div>) || <div className="empty-state">The waiting queue is empty.</div>}</div></article></>
}

export function CashSessionPage({ shopId }: { shopId: string }) {
  const query = useQuery({ queryKey: ['cash-sessions', shopId], queryFn: () => api(`/api/operations/${shopId}/cashier-sessions`) })
  return <><PageHeader title="Cashier sessions" subtitle="Opening balance, collection and closing difference" action="Open drawer" /><section className="cashier-grid"><article className="panel data-panel"><div className="settings-grid"><label>Opening balance<input defaultValue="0.00" /></label><label>Actual closing balance<input /></label><label>Closing notes<textarea /></label></div></article><article className="panel"><div className="panel-heading"><h2>Session history</h2></div><div className="directory-list">{query.data?.map((session: any) => <div className="directory-row" key={session.id}><div><strong>{session.status}</strong><small>{new Date(session.openedAt).toLocaleString()}</small></div><b>₹{Number(session.openingBalance).toFixed(2)}</b><span className="status-chip">{session.difference ? `Δ ₹${session.difference}` : 'Open'}</span></div>)}</div></article></section></>
}

export function RefundPage() {
  return <><PageHeader title="Refund requests" subtitle="Approved refunds only affect financial records through audit history" /><article className="panel data-panel"><div className="empty-state">Refund requests appear here after cashier submission.</div></article></>
}

export function InventoryChecksPage({ shopId }: { shopId: string }) {
  const query = useQuery({ queryKey: ['inventory-checks', shopId], queryFn: () => api(`/api/inventory/${shopId}`) })
  return <>
    <PageHeader title="Inventory checks" subtitle="Report prepared food counts and inspect ingredient stock." />
    <RemainingFoodPage key={shopId} shopId={shopId} canReview={false} />
    <article className="panel data-panel"><h3>Ingredient stock</h3>
      <LoadState loading={query.isLoading} error={query.error} empty={!query.data?.length} emptyMessage="No ingredients recorded.">
        <div className="directory-list">{query.data?.map((item: any) => <div className="directory-row" key={item.id}>
          <Warehouse /><div><strong>{item.name}</strong><small>Minimum {item.minimum} {item.unit}</small></div><b>{item.quantity} {item.unit}</b>
          {Number(item.quantity) < Number(item.minimum) && <span className="status-chip danger">Low stock</span>}
        </div>)}</div>
      </LoadState>
    </article>
  </>
}
