import { reportDates, reportRanges } from '../services/reportDates'
import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { Building2, Store } from 'lucide-react'
import { ErrorNotice, LoadState } from '../components/Operations'
import { apiClient, post } from '../services/apiClient'

async function adminApi(path: string, options: RequestInit = {}) {
  return apiClient(`/api/admin${path}`, options)
}

function Header({ title, subtitle }: { title: string; subtitle: string }) {
  return <div className="operation-page-heading admin-heading"><div><p className="eyebrow">Super Admin</p><h2>{title}</h2><span>{subtitle}</span></div></div>
}

export function AdminExecutiveDashboard() {
  const [branchIds, setBranchIds] = useState<string[]>([])
  const [range, setRange] = useState('month')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const valid = range !== 'custom' || Boolean(from && to && from <= to)
  const branches = useQuery({ queryKey: ['admin-branch-options'], queryFn: () => adminApi('/branches?limit=100') })
  const timezone = (branchIds.length === 1 ? (branches.data?.items as Branch[] | undefined)?.find(({ id }) => id === branchIds[0])?.timezone : undefined) ?? Intl.DateTimeFormat().resolvedOptions().timeZone
  const query = useQuery({ queryKey: ['admin-dashboard', branchIds, range, from, to, timezone], enabled: valid, queryFn: () => {
    const { start, end } = reportDates(range, from, to, new Date(), timezone)
    const search = new URLSearchParams({ start: start.toISOString(), end: end.toISOString(), timezone })
    if (branchIds.length) search.set('branchIds', branchIds.join(','))
    return adminApi(`/dashboard?${search}`)
  } })
  const chartData = (query.data?.series ?? []).map((point: { date: string; sales: string; expenses: string }) => ({
    name: point.date, sales: Number(point.sales), expenses: Number(point.expenses),
  }))
  const format = (value: string) => new Intl.NumberFormat(undefined, { style: 'currency', currency: query.data?.currency ?? 'INR' }).format(Number(value))
  const metrics = query.data ? [
    ['Gross sales', format(query.data.sales.grossSales), 'Recognized sales before tax'], ['Collections', format(query.data.sales.collections), 'Payments received including tax'],
    ['Net profit', query.data.sales.netProfit === null ? 'Unavailable' : format(query.data.sales.netProfit), 'Requires historical cost of goods sold'], ['Total expenses', format(query.data.expenses.total), 'Payroll and operating expenses'],
    ['Total orders', query.data.orders.total, `${query.data.orders.completed} completed`], ['Pending orders', query.data.orders.pending, 'Operational queue'],
    ['Refunds', format(query.data.sales.refunds), 'Approved refunds'], ['Inventory alerts', query.data.inventory.lowStock, 'Below minimum stock'],
  ] : []
  return <><Header title="Executive Dashboard" subtitle="Real-time organization-wide business overview"  /><div className="admin-toolbar">
    <label>Date range<select value={range} onChange={(event) => setRange(event.target.value)}>{reportRanges.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
    {range === 'custom' && <><label>Start date<input type="date" value={from} onChange={(event) => setFrom(event.target.value)} /></label><label>End date<input type="date" min={from || undefined} value={to} onChange={(event) => setTo(event.target.value)} /></label></>}
    <details><summary>{branchIds.length ? `${branchIds.length} branches` : 'All branches'}</summary>
      <ErrorNotice error={branches.error} />
      {(branches.data?.items as Branch[] | undefined)?.map((branch) => <label key={branch.id}>
        <input type="checkbox" checked={branchIds.includes(branch.id)} onChange={(event) => setBranchIds((old) => event.target.checked ? [...old, branch.id] : old.filter((id) => id !== branch.id))} /> {branch.name}
      </label>)}
      {branchIds.length > 0 && <button className="secondary-button" onClick={() => setBranchIds([])}>Include all branches</button>}
    </details>
    <span>Reporting timezone {timezone}</span>
  </div>{!valid && <p role="status">Choose a start and end date.</p>}
  {valid && <LoadState loading={query.isLoading} error={query.error} empty={!query.data} emptyMessage="No dashboard was returned.">
    {query.data?.accounting.coverage.legacyOrders > 0 && <p role="status">{query.data.accounting.coverage.legacyOrders} historic orders lack sales recognition records.</p>}
    <section className="admin-metric-grid">{metrics.map(([title, value, detail]) => <article className="metric-card admin-metric" key={title}><p>{title}</p><strong>{value}</strong><small>{detail}</small></article>)}</section><section className="admin-chart-grid"><article className="panel"><div className="panel-heading"><h2>Revenue and expenses</h2></div>{chartData.length === 0 && <p className="empty-state">No financial activity for this range.</p>}<div className="chart-wrap"><ResponsiveContainer width="100%" height={260}><AreaChart data={chartData}><CartesianGrid strokeDasharray="3 3"/><XAxis dataKey="name"/><YAxis/><Tooltip/><Legend/><Area type="monotone" dataKey="sales" stroke="#ea580c" fill="#fed7aa"/><Area type="monotone" dataKey="expenses" stroke="#64748b" fill="#e2e8f0"/></AreaChart></ResponsiveContainer></div></article><article className="panel"><div className="panel-heading"><h2>Operational summary</h2></div><div className="chart-wrap"><ResponsiveContainer width="100%" height={260}><BarChart data={[{ name:'Orders', completed:query.data?.orders.completed||0, pending:query.data?.orders.pending||0, cancelled:query.data?.orders.cancelled||0 }]}><CartesianGrid strokeDasharray="3 3"/><XAxis dataKey="name"/><YAxis/><Tooltip/><Legend/><Bar dataKey="completed" fill="#22c55e"/><Bar dataKey="pending" fill="#f59e0b"/><Bar dataKey="cancelled" fill="#ef4444"/></BarChart></ResponsiveContainer></div></article></section></LoadState>}</>
}

type Branch = { id: string; code: string; name: string; timezone: string; active: boolean; isOpen: boolean; managerAssignments?: unknown[] }

export function AdminBranches({ onOpenBranch }: { onOpenBranch: (id: string) => void }) {
  const [search, setSearch] = useState('')
  const [editing, setEditing] = useState<Branch | 'new' | null>(null)
  const qc = useQueryClient()
  const query = useQuery({ queryKey: ['admin-branches', search], queryFn: () => adminApi(`/branches?limit=100&search=${encodeURIComponent(search)}`) })
  async function refresh() {
    await Promise.all([qc.invalidateQueries({ queryKey: ['admin-branches'] }), qc.invalidateQueries({ queryKey: ['admin-branch-options'] })])
  }
  const save = useMutation({
    mutationFn: (body: { code: string; name: string; timezone: string }) => editing && editing !== 'new'
      ? adminApi(`/branches/${editing.id}`, { method: 'PATCH', body: JSON.stringify(body) })
      : post('/api/admin/branches', body),
    onSuccess: async () => { setEditing(null); await refresh() },
  })
  const [review, setReview] = useState<Branch | null>(null)
  const archive = useMutation({
    mutationFn: ({ branch, reason }: { branch: Branch; reason: string }) =>
      post(`/api/admin/branches/${branch.id}/archive`, { reason, active: !branch.active }),
    onSuccess: async () => { setReview(null); await refresh() },
  })
  return <><Header title="Branches" subtitle="Create and manage branches across the organization" />
    <ErrorNotice error={save.error || archive.error} />
    <article className="panel data-panel">
      <div className="panel-heading"><h2>Organization branches</h2><button className="primary-button compact" onClick={() => setEditing('new')}>Create branch</button></div>
      {editing && <form className="form-body" key={editing === 'new' ? 'new' : editing.id} onSubmit={(event) => {
        event.preventDefault()
        const form = new FormData(event.currentTarget)
        save.mutate({ code: String(form.get('code')), name: String(form.get('name')), timezone: String(form.get('timezone')) })
      }}>
        <label>Branch code<input name="code" defaultValue={editing === 'new' ? '' : editing.code} required minLength={2} maxLength={20} /></label>
        <label>Branch name<input name="name" defaultValue={editing === 'new' ? '' : editing.name} required minLength={2} maxLength={120} /></label>
        <label>Timezone<input name="timezone" defaultValue={editing === 'new' ? 'Asia/Kolkata' : editing.timezone} required /></label>
        <div className="inline-actions"><button className="primary-button compact" disabled={save.isPending}>Save branch</button><button type="button" className="secondary-button" onClick={() => setEditing(null)}>Cancel</button></div>
      </form>}
      {review && <form className="form-body" key={review.id} onSubmit={(event) => {
        event.preventDefault()
        archive.mutate({ branch: review, reason: String(new FormData(event.currentTarget).get('reason')) })
      }}>
        <label>Reason to {review.active ? 'archive' : 'restore'} {review.name}<input name="reason" required minLength={3} maxLength={500} /></label>
        <div className="inline-actions"><button className="primary-button compact" disabled={archive.isPending}>{review.active ? 'Archive branch' : 'Restore branch'}</button><button type="button" className="secondary-button" onClick={() => setReview(null)}>Cancel</button></div>
      </form>}
      <label>Search branches<input value={search} onChange={(event) => setSearch(event.target.value)} /></label>
      <LoadState loading={query.isLoading} error={query.error} empty={!query.data?.items?.length} emptyMessage="No branches found.">
        <div className="directory-list">{query.data?.items?.map((branch: Branch) => <div className="directory-row branch-row" key={branch.id}>
          <div className="avatar"><Building2 size={18}/></div><div><strong>{branch.name}</strong><small>{branch.code} · {branch.timezone} · {branch.managerAssignments?.length ?? 0} managers</small></div>
          <span className={branch.active ? 'status-chip' : 'status-chip danger'}>{branch.active ? (branch.isOpen ? 'Open' : 'Closed') : 'Archived'}</span>
          <div className="inline-actions">
            {branch.active && <button className="secondary-button" onClick={() => onOpenBranch(branch.id)}>Open workspace</button>}
            <button className="secondary-button" onClick={() => setEditing(branch)}>Edit</button>
            <button className="secondary-button" onClick={() => setReview(branch)}>{branch.active ? 'Archive' : 'Restore'}</button>
          </div>
        </div>)}</div>
      </LoadState>
    </article>
  </>
}

export function AdminAnalytics({ page }: { page: string }) {
  const dashboard = useQuery({ queryKey: ['admin-analytics'], queryFn: () => adminApi('/dashboard') })
  const data = (dashboard.data?.series ?? []).map((point: { date: string; sales: string; expenses: string }) => ({
    name: point.date, sales: Number(point.sales), expenses: Number(point.expenses),
  }))
  return <>
    <Header title={page} subtitle="Recognized sales and organization indicators" />
    <LoadState loading={dashboard.isLoading} error={dashboard.error} empty={!dashboard.data} emptyMessage="No analytics were returned.">
      <section className="admin-chart-grid">
        <article className="panel">
          <div className="panel-heading"><h2>Recognized sales and expenses</h2></div>
          {data.length ? <div className="chart-wrap"><ResponsiveContainer width="100%" height={300}>
            <LineChart data={data}><CartesianGrid strokeDasharray="3 3"/><XAxis dataKey="name"/><YAxis/><Tooltip/><Legend/>
              <Line type="linear" dataKey="sales" stroke="#168069" strokeWidth={3} />
              <Line type="linear" dataKey="expenses" stroke="#b14743" strokeWidth={2} />
            </LineChart>
          </ResponsiveContainer></div> : <p className="empty-state">No recognized sales or expenses in the selected period.</p>}
        </article>
        {dashboard.data && <article className="panel">
          <div className="panel-heading"><h2>Organization indicators</h2></div>
          <dl className="settings-grid">
            <div><dt>Branches</dt><dd>{dashboard.data.branches.total}</dd></div>
            <div><dt>Employees</dt><dd>{dashboard.data.employees.total}</dd></div>
            <div><dt>Profit margin</dt><dd>{dashboard.data.sales.profitMargin === null ? 'Unavailable' : `${dashboard.data.sales.profitMargin}%`}</dd></div>
            <div><dt>Low stock</dt><dd>{dashboard.data.inventory.lowStock}</dd></div>
          </dl>
        </article>}
      </section>
    </LoadState>
    {dashboard.isError && <button className="secondary-button" onClick={() => void dashboard.refetch()}>Retry analytics</button>}
  </>
}

const modules = ['ORDERS', 'TASKS', 'MENU', 'INVENTORY', 'PAYMENTS', 'KITCHEN', 'USERS', 'REPORTS', 'SHOPS', 'OPERATIONS', 'NOTIFICATIONS']
const actions = ['VIEW', 'CREATE', 'UPDATE', 'DELETE', 'APPROVE', 'EXPORT']
type Permission = { id: string; roleName: string; module: string; action: string; allowed: boolean; enforced: boolean }
type Setting = { id: string; key: string; value: unknown }
type WorkerHealth = { lastStartedAt: string | null; lastSucceededAt: string | null; lastFailedAt: string | null; consecutiveFailures: number }

export function AdminAdministration({ page }: { page: string }) {
  const qc = useQueryClient()
  const [selectedSetting, setSelectedSetting] = useState<Setting | null>(null)
  const [selectedPermission, setSelectedPermission] = useState<Permission | null>(null)
  const permissions = useQuery({ queryKey: ['admin-permissions'], enabled: page === 'Roles and Permissions', queryFn: () => apiClient<Permission[]>('/api/admin/permissions') })
  const health = useQuery({ queryKey: ['admin-health'], enabled: page === 'System Health', queryFn: () => adminApi('/system-health') })
  const settings = useQuery({ queryKey: ['admin-settings'], enabled: page === 'Global Settings', queryFn: () => apiClient<Setting[]>('/api/admin/settings') })
  const updatePermission = useMutation({
    mutationFn: (form: FormData) => {
      const data = Object.fromEntries(form)
      return adminApi('/permissions', { method: 'PUT', body: JSON.stringify({ ...data, allowed: data.allowed === 'true' }) })
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['admin-permissions'] }),
  })
  const updateSetting = useMutation({
    mutationFn: (form: FormData) => {
      const value: unknown = JSON.parse(String(form.get('value')))
      return adminApi(`/settings/${encodeURIComponent(String(form.get('key')))}`, { method: 'PUT', body: JSON.stringify({ value, reason: form.get('reason') }) })
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['admin-settings'] }),
  })
  if (page === 'Roles and Permissions') return <>
    <Header title="Roles and Permissions" subtitle="Set branch route restrictions within each role's built-in permissions" />
    <form className="panel finance-note form-body" key={selectedPermission?.id ?? 'new-rule'} onSubmit={(event) => { event.preventDefault(); updatePermission.mutate(new FormData(event.currentTarget)) }}>
      <ErrorNotice error={updatePermission.error} />
      <label>Role<select name="roleName" defaultValue={selectedPermission?.roleName ?? 'MANAGER'}>{['MANAGER', 'CASHIER', 'WAITER', 'KITCHEN_STAFF'].map((role) => <option key={role}>{role}</option>)}</select></label>
      <label>Module<select name="module" defaultValue={selectedPermission?.module ?? 'ORDERS'}>{modules.map((module) => <option key={module}>{module}</option>)}</select></label>
      <label>Action<select name="action" defaultValue={selectedPermission?.action ?? 'VIEW'}>{actions.map((action) => <option key={action}>{action}</option>)}</select></label>
      <label>Policy<select name="allowed" defaultValue={String(selectedPermission?.allowed ?? true)}><option value="true">Keep built-in access</option><option value="false">Restrict access</option></select></label>
      <label>Reason<input required name="reason" minLength={3} maxLength={500} /></label>
      <button className="primary-button compact" disabled={updatePermission.isPending}>Save permission</button>
      {updatePermission.isSuccess && <p role="status">Permission updated.</p>}
    </form>
    <section className="panel finance-note"><LoadState loading={permissions.isLoading} error={permissions.error} empty={!permissions.data?.length} emptyMessage="No explicit rules have been saved. Built-in role access applies.">
      {permissions.data?.map((rule) => <div className="journal-entry inline-actions" key={rule.id}>
        <strong>{rule.roleName}</strong><span>{rule.module} · {rule.action}</span><span className="status-chip">{!rule.enforced || rule.allowed ? 'Built-in access' : 'Restricted'}</span>
        <button className="secondary-button" onClick={() => { setSelectedPermission(rule); window.scrollTo(0, 0) }}>Edit rule</button>
      </div>)}
    </LoadState></section>
  </>
  if (page === 'Global Settings') return <>
    <Header title="Global Settings" subtitle="Organization business settings stored with their change history" />
    <form className="panel finance-note form-body" key={selectedSetting?.id ?? 'new-setting'} onSubmit={(event) => { event.preventDefault(); updateSetting.mutate(new FormData(event.currentTarget)) }}>
      <ErrorNotice error={updateSetting.error} />
      <label>Business setting key<input name="key" required maxLength={80} defaultValue={selectedSetting?.key} /></label>
      <label>JSON value<textarea required name="value" defaultValue={selectedSetting ? JSON.stringify(selectedSetting.value, null, 2) : ''} /></label>
      <label>Reason<input name="reason" required minLength={3} maxLength={500} /></label>
      <button className="primary-button compact" disabled={updateSetting.isPending}>Save business setting</button>
      {updateSetting.isSuccess && <p role="status">Setting saved.</p>}
    </form>
    <section className="panel finance-note"><LoadState loading={settings.isLoading} error={settings.error} empty={!settings.data?.length} emptyMessage="No business settings have been saved.">
      {settings.data?.map((setting) => <div className="journal-entry" key={setting.id}>
        <strong>{setting.key}</strong><p>{JSON.stringify(setting.value)}</p><button className="secondary-button" onClick={() => setSelectedSetting(setting)}>Edit setting</button>
      </div>)}
    </LoadState></section>
  </>
  return <><Header title="System Health" subtitle="Database readiness, sessions and worker queues" />
    <LoadState loading={health.isLoading} error={health.error} empty={!health.data} emptyMessage="System metrics are unavailable.">
      <section className="admin-metric-grid">{[
        ['Backend', health.data?.backend], ['Database', health.data?.database], ['Database ping', `${health.data?.databaseLatencyMs} ms`], ['Active sessions', health.data?.activeSessions],
        ['Failed prints', health.data?.failedPrintJobs], ['Pending live events', health.data?.pendingOutboxEvents], ['Stalled live events', health.data?.stalledOutboxEvents], ['Uptime', `${health.data?.uptimeSeconds}s`],
      ].map(([label, value]) => <article className="metric-card" key={label}><p>{label}</p><strong>{value}</strong></article>)}</section>
      <section className="panel finance-note"><h3>Background workers</h3>
        {Object.entries((health.data?.workers ?? {}) as Record<string, WorkerHealth>).map(([worker, status]) => <div className="journal-entry" key={worker}>
          <strong>{{ recurringTasks: 'Recurring tasks', printQueue: 'Print queue', liveEvents: 'Live events' }[worker] ?? worker}</strong>
          <p>Last success {status.lastSucceededAt ? new Date(status.lastSucceededAt).toLocaleString() : 'Waiting for first successful run'}</p>
          {status.consecutiveFailures > 0 && <p role="status">{status.consecutiveFailures} consecutive failures. Last failure {status.lastFailedAt && new Date(status.lastFailedAt).toLocaleString()}.</p>}
        </div>)}
        {health.data?.oldestPendingEvent && <p>Oldest pending event {new Date(health.data.oldestPendingEvent).toLocaleString()}</p>}
      </section>
    </LoadState>
  </>
}

export function AdminLiveOperations() {
  const branches=useQuery({queryKey:['admin-live-branches'],queryFn:()=>adminApi('/branches?limit=100')})
  const health=useQuery({queryKey:['admin-live-health'],queryFn:()=>adminApi('/system-health')})
  return <><Header title="Live Operations" subtitle="All branches and real-time infrastructure status"/><section className="admin-metric-grid"><article className="metric-card"><p>Active sessions</p><strong>{health.data?.activeSessions||0}</strong></article><article className="metric-card"><p>Pending jobs</p><strong>{health.data?.pendingOutboxEvents||0}</strong></article><article className="metric-card"><p>Failed printers</p><strong>{health.data?.failedPrintJobs||0}</strong></article></section><article className="panel data-panel"><div className="panel-heading"><h2>Branch operations</h2></div><div className="directory-list">{branches.data?.items?.map((branch:any)=><div className="directory-row" key={branch.id}><div className="avatar"><Store size={18}/></div><div><strong>{branch.name}</strong><small>{branch.code} · {branch.tables?.length||0} tables</small></div><span className={branch.isOpen?'status-chip':'status-chip danger'}>{branch.isOpen?'Open':'Closed'}</span></div>)}</div></article></>
}
