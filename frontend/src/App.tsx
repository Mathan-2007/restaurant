import { lazy, Suspense, useEffect, useState } from 'react'
import { NavLink, useLocation, useNavigate } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Activity, BarChart3, Bell, ChefHat, ClipboardCheck, IndianRupee, LayoutDashboard, LogOut, ReceiptText, Search, ShieldCheck, ShoppingCart, Store, UserCog, Users, UtensilsCrossed, Warehouse } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { ManagerPages, NotificationsPage, ReservationsPage, WaitingQueuePage, InventoryChecksPage } from './pages/RolePages'

import { CashierPage, CashSessionPage, RefundPage } from './pages/CashierPages'
import { WaiterPage } from './pages/OrderPages'
import { KitchenPage } from './pages/KitchenPage'
import { EmployeeTasks } from './pages/TaskPages'
import { MyShiftAttendance, TeamAttendance } from './pages/ShiftAttendance'
import { ErrorNotice, LoadState, PageHeader } from './components/Operations'
import { ApiError, apiClient, post, setCsrfToken } from './services/apiClient'
import { useShopRealtime } from './services/realtime'

const AdminExecutiveDashboard = lazy(() => import('./pages/AdminPages').then((module) => ({ default: module.AdminExecutiveDashboard })))
const AdminBranches = lazy(() => import('./pages/AdminPages').then((module) => ({ default: module.AdminBranches })))
const AdminProcurement = lazy(() => import('./pages/ProcurementPage').then((module) => ({ default: module.ProcurementPage })))
const AdminAnalytics = lazy(() => import('./pages/AdminPages').then((module) => ({ default: module.AdminAnalytics })))
const AdminAdministration = lazy(() => import('./pages/AdminPages').then((module) => ({ default: module.AdminAdministration })))
const AdminLiveOperations = lazy(() => import('./pages/AdminPages').then((module) => ({ default: module.AdminLiveOperations })))

const AccountingPage = lazy(() => import('./pages/AccountingPage').then((module) => ({ default: module.AccountingPage })))

const AuditPage = lazy(() => import('./pages/AuditPage').then((module) => ({ default: module.AuditPage })))

const AccountsPage = lazy(() => import('./pages/AccountsPage').then((module) => ({ default: module.AccountsPage })))

const PayrollPage = lazy(() => import('./pages/PayrollPage').then((module) => ({ default: module.PayrollPage })))

const ExplorerPage = lazy(() => import('./pages/ExplorerPage').then((module) => ({ default: module.ExplorerPage })))

type Role = 'ADMIN' | 'MANAGER' | 'CASHIER' | 'WAITER' | 'KITCHEN_STAFF'
type Shop = { id: string; code: string; name: string; active?: boolean; timezone?: string; settings?: { currency?: string } | null }
type User = {
  id: string
  name: string
  email: string
  role: Role
  forcePasswordChange: boolean
  employeeShops: Shop[]
  managerShops: Shop[]
}
type Navigation = [string, LucideIcon]
type Dashboard = {
  shop: Shop
  orders: { status: string; _count: { _all: number } }[]
  tasks: { status: string; _count: { _all: number } }[]
  inventoryAlerts: unknown[]
}

const roleLabels: Record<Role, string> = {
  ADMIN: 'Administrator', MANAGER: 'Manager', CASHIER: 'Cashier', WAITER: 'Waiter', KITCHEN_STAFF: 'Kitchen staff',
}
const navigation: Record<Role, Navigation[]> = {
  ADMIN: [
    ['Executive Dashboard', LayoutDashboard], ['Live Operations', Activity], ['Business Intelligence', BarChart3],
    ['Branches', Store], ['Managers', UserCog], ['Employees', ClipboardCheck], ['Users', Users],
    ['Roles and Permissions', ShieldCheck], ['Menus', UtensilsCrossed], ['Tables', Store], ['Reservations', Store],
    ['Orders', ShoppingCart], ['Kitchen', ChefHat], ['Tasks', ClipboardCheck], ['Inventory', Warehouse],
    ['Suppliers', Store], ['Purchases', ReceiptText], ['Expenses', IndianRupee], ['Financial Overview', IndianRupee],
    ['Profit & Loss', BarChart3], ['Payroll', Users], ['Attendance', ClipboardCheck], ['Sales Analytics', BarChart3], ['Payments', ReceiptText],
    ['Invoices', ReceiptText], ['Refunds', ReceiptText], ['Cash Sessions', ReceiptText], ['Reports', BarChart3],
    ['Audit Logs', ShieldCheck], ['Notifications', Bell], ['Active Sessions', Users], ['System Health', Activity],
    ['Data Explorer', Search], ['Settings', Store], ['Global Settings', LayoutDashboard],
  ],
  MANAGER: [
    ['Overview', LayoutDashboard], ['Shops', Store], ['Employees', ClipboardCheck], ['Tasks', ClipboardCheck],
    ['Menu', UtensilsCrossed], ['Orders', ShoppingCart], ['Kitchen', ChefHat], ['Inventory', Warehouse],
    ['Reports', ReceiptText], ['Refunds', ReceiptText], ['Settings', LayoutDashboard], ['Notifications', Bell],
  ],
  KITCHEN_STAFF: [
    ['Live Orders', ChefHat], ['Preparing', ChefHat], ['Ready', ReceiptText], ['Tasks', ClipboardCheck],
    ['Inventory Checks', Warehouse], ['Attendance', ClipboardCheck], ['Notifications', Bell],
  ],
  CASHIER: [
    ['Home', LayoutDashboard], ['Takeaway', ShoppingCart], ['Payments', ReceiptText], ['Invoices', ReceiptText],
    ['Refunds', ReceiptText], ['Cash Session', ReceiptText], ['Tasks', ClipboardCheck], ['Attendance', ClipboardCheck], ['Notifications', Bell],
  ],
  WAITER: [
    ['Home', LayoutDashboard], ['Tables', Store], ['New Order', ShoppingCart], ['My Orders', ReceiptText],
    ['Reservations', Store], ['Waiting Queue', Store], ['Tasks', ClipboardCheck], ['Attendance', ClipboardCheck], ['Notifications', Bell],
  ],
}
const slug = (label: string) => label.toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '')
const route = (label: string) => '/' + slug(label)

function Login({ error, pending, onLogin }: {
  error: unknown
  pending: boolean
  onLogin: (email: string, password: string) => void
}) {
  return <main className="login-shell">
    <section className="login-brand">
      <div className="brand-mark"><UtensilsCrossed size={28} /></div>
      <p>RestaurantOS</p><h1>Run every shift with clarity.</h1>
      <span>Multi-branch restaurant operations.</span>
    </section>
    <form className="login-card" onSubmit={(event) => {
      event.preventDefault()
      const form = new FormData(event.currentTarget)
      onLogin(String(form.get('email')).trim(), String(form.get('password')))
    }}>
      <h2>Sign in</h2>
      <label>Email address<input type="email" name="email" autoComplete="username" required /></label>
      <label>Password<input type="password" name="password" autoComplete="current-password" required /></label>
      <ErrorNotice error={error} />
      <button className="primary-button" type="submit" disabled={pending}>{pending ? 'Signing in…' : 'Sign in'}</button>
    </form>
  </main>
}

function PasswordChange({ onChanged, onLogout }: { onChanged: () => void; onLogout: () => void }) {
  const [validation, setValidation] = useState('')
  const mutation = useMutation({
    mutationFn: (body: { currentPassword: string; newPassword: string }) => post('/api/auth/password', body),
    onSuccess: onChanged,
  })
  return <main className="password-shell">
    <form className="login-card" onSubmit={(event) => {
      event.preventDefault()
      const form = new FormData(event.currentTarget)
      const newPassword = String(form.get('newPassword'))
      if (newPassword !== form.get('confirmation')) { setValidation('The new passwords must match.'); return }
      setValidation('')
      mutation.mutate({ currentPassword: String(form.get('currentPassword')), newPassword })
    }}>
      <h2>Change your temporary password</h2>
      <label>Current password<input type="password" name="currentPassword" autoComplete="current-password" required /></label>
      <label>New password<input type="password" name="newPassword" autoComplete="new-password" minLength={12} maxLength={128} required /></label>
      <label>Confirm new password<input type="password" name="confirmation" autoComplete="new-password" minLength={12} maxLength={128} required /></label>
      {validation && <p role="alert" className="error-banner">{validation}</p>}
      <ErrorNotice error={mutation.error} />
      <button type="submit" className="primary-button" disabled={mutation.isPending}>Change password</button>
      <button type="button" className="secondary-button" onClick={onLogout}>Sign out</button>
    </form>
  </main>
}

function App() {
  const [selectedShop, setSelectedShop] = useState('')
  const [notice, setNotice] = useState('')
  const queryClient = useQueryClient()
  const location = useLocation()
  const navigate = useNavigate()

  async function loadUser() {
    try {
      const { csrfToken, ...user } = await apiClient<User & { csrfToken: string }>('/api/auth/me')
      setCsrfToken(csrfToken)
      return user
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        setCsrfToken('')
        return null
      }
      throw error
    }
  }

  const me = useQuery({ queryKey: ['me'], queryFn: loadUser, retry: false })
  const role = me.data?.role
  const allowed = !!me.data && !me.data.forcePasswordChange

  function clearWorkspace() {
    setCsrfToken('')
    setSelectedShop('')
    void queryClient.cancelQueries()
    queryClient.removeQueries({ predicate: ({ queryKey }) => queryKey[0] !== 'me' })
    queryClient.setQueryData(['me'], null)
  }

  useEffect(() => {
    function unauthorized() {
      setCsrfToken('')
      setSelectedShop('')
      void queryClient.cancelQueries()
      queryClient.removeQueries({ predicate: ({ queryKey }) => queryKey[0] !== 'me' })
      queryClient.setQueryData(['me'], null)
      setNotice('Your session ended. Sign in again to continue.')
    }
    window.addEventListener('restaurant:unauthorized', unauthorized)
    return () => window.removeEventListener('restaurant:unauthorized', unauthorized)
  }, [queryClient])

  const login = useMutation({
    mutationFn: async (input: { email: string; password: string }) => {
      const result = await post<{ csrfToken: string }>('/api/auth/login', input)
      setCsrfToken(result.csrfToken)
      return loadUser()
    },
    onSuccess: (user) => {
      setNotice('')
      queryClient.setQueryData(['me'], user)
    },
  })
  const logout = useMutation({ mutationFn: () => post('/api/auth/logout'), onSuccess: clearWorkspace })

  const branchOptions = useQuery({
    queryKey: ['admin-branch-options'],
    enabled: allowed && role === 'ADMIN',
    queryFn: () => apiClient<{items: Shop[]}>('/api/admin/branches?limit=100'),
  })
  const shops = role === 'ADMIN' ? (branchOptions.data?.items ?? []).filter((shop) => shop.active !== false)
    : role === 'MANAGER' ? me.data?.managerShops ?? [] : me.data?.employeeShops ?? []
  const shopId = shops.some((shop) => shop.id === selectedShop) ? selectedShop : shops[0]?.id ?? ''
  const live = useShopRealtime(allowed ? me.data?.id ?? '' : '', shopId, queryClient)
  const dashboard = useQuery({
    queryKey: ['dashboard', shopId],
    enabled: allowed && !!shopId && role === 'MANAGER',
    queryFn: () => apiClient<Dashboard>(`/api/shops/${shopId}/dashboard`),
  })
  const notifications = useQuery({
    queryKey: ['notifications', shopId],
    enabled: allowed && !!shopId,
    queryFn: () => apiClient<{ unread: number }>(`/api/notifications/${shopId}?limit=1`),
  })

  useEffect(() => {
    if (!allowed || role !== 'ADMIN') return
    function search(event: KeyboardEvent) {
      if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 'k') return
      event.preventDefault()
      if (location.pathname === '/data-explorer') document.getElementById('restaurant-global-search')?.focus()
      else navigate('/data-explorer')
    }
    window.addEventListener('keydown', search)
    return () => window.removeEventListener('keydown', search)
  }, [allowed, role, location.pathname, navigate])

  if (me.isLoading) return <div className="loading-screen"><p role="status">Loading workspace…</p></div>
  if (!me.data) return <>{notice && <p className="login-notice" role="status">{notice}</p>}
    <Login error={login.error ?? me.error} pending={login.isPending} onLogin={(email, password) => login.mutate({ email, password })} />
  </>
  if (me.data.forcePasswordChange) return <><ErrorNotice error={logout.error} /><PasswordChange onLogout={() => logout.mutate()} onChanged={() => {
    clearWorkspace()
    setNotice('Password changed. Sign in with your new password.')
  }} /></>

  const user = me.data
  const nav = navigation[user.role]
  const activeNav = nav.find(([label]) => route(label) === location.pathname)?.[0] ?? nav[0][0]
  const link = (label: string) => <NavLink to={route(label)}>{label}</NavLink>
  const signOut = <button className="logout-button" onClick={() => logout.mutate()} disabled={logout.isPending}><LogOut size={18} /> Sign out</button>
  const shopPages = ['Menus', 'Tables', 'Reservations', 'Orders', 'Kitchen', 'Tasks', 'Inventory', 'Payments', 'Invoices', 'Refunds', 'Cash Sessions', 'Reports', 'Notifications', 'Settings', 'Attendance']
  const needsShop = user.role !== 'ADMIN' || shopPages.includes(activeNav)

  function page() {
    if (needsShop && !shopId) {
      return <LoadState loading={branchOptions.isLoading} error={branchOptions.error} empty emptyMessage="No active branch is available for this workspace.">{null}</LoadState>
    }
    if (activeNav === 'Notifications') return <NotificationsPage shopId={shopId} />
    if (activeNav === 'Reservations') return <ReservationsPage shopId={shopId} />
    if (activeNav === 'Waiting Queue') return <WaitingQueuePage shopId={shopId} />
    if (activeNav === 'Cash Session' || activeNav === 'Cash Sessions') return <CashSessionPage shopId={shopId} userId={user.id} />
    if (activeNav === 'Refunds') return <RefundPage shopId={shopId} canDecide={['ADMIN', 'MANAGER'].includes(user.role)} />
    if (activeNav === 'Inventory Checks') return <InventoryChecksPage shopId={shopId} />
    if (activeNav === 'Attendance') return user.role === 'ADMIN'
      ? <><PageHeader title="Branch attendance" /><TeamAttendance key={shopId} shopId={shopId} /></>
      : <MyShiftAttendance key={shopId} shopId={shopId} />
    if (['Kitchen', 'Live Orders', 'Preparing', 'Ready'].includes(activeNav)) return <KitchenPage shopId={shopId} page={activeNav} liveEvent={live.event} />
    if (activeNav === 'Tasks' && !['ADMIN', 'MANAGER'].includes(user.role)) return <EmployeeTasks shopId={shopId} userId={user.id} />

    if (user.role === 'ADMIN') {
      if (activeNav === 'Executive Dashboard') return <AdminExecutiveDashboard />
      if (activeNav === 'Live Operations') return <AdminLiveOperations />
      if (activeNav === 'Branches') return <AdminBranches onOpenBranch={(id) => { setSelectedShop(id); navigate('/orders') }} />
      if (['Users', 'Managers', 'Employees', 'Active Sessions'].includes(activeNav)) return <AccountsPage title={activeNav} />
      if (activeNav === 'Audit Logs') return <AuditPage />
      if (activeNav === 'Data Explorer') return <ExplorerPage onOpenBranch={(id, url) => { setSelectedShop(id); navigate(url) }} />
      if (['Roles and Permissions', 'System Health', 'Global Settings'].includes(activeNav)) return <AdminAdministration page={activeNav} />
      if (['Suppliers', 'Purchases', 'Expenses'].includes(activeNav)) return <AdminProcurement page={activeNav} />
      if (['Financial Overview', 'Profit & Loss'].includes(activeNav)) return <AccountingPage title={activeNav} />
      if (activeNav === 'Payroll') return <PayrollPage />
      if (['Business Intelligence', 'Sales Analytics'].includes(activeNav)) return <AdminAnalytics page={activeNav} />
      if (['Payments', 'Invoices'].includes(activeNav)) return <CashierPage shopId={shopId} page={activeNav} />
      if (activeNav === 'Tables') return <WaiterPage shopId={shopId} userId={user.id} page={activeNav} allowOrdering={false} />
      return <ManagerPages shopId={shopId} page={activeNav === 'Menus' ? 'Menu' : activeNav} onSelectShop={setSelectedShop} branch={shops.find((shop) => shop.id === shopId)} isAdmin />
    }

    if (activeNav === 'Overview' || activeNav === 'Home') {
      const data = dashboard.data
      const actions = user.role === 'MANAGER' ? ['Menu', 'Tasks', 'Orders', 'Inventory']
        : user.role === 'CASHIER' ? ['Takeaway', 'Payments', 'Invoices', 'Cash Session']
          : ['Tables', 'New Order', 'My Orders', 'Tasks']
      const metrics = data ? [
        ['Today’s orders', data.orders.reduce((sum, row) => sum + row._count._all, 0)],
        ['Open kitchen orders', data.orders.filter((row) => ['SUBMITTED', 'ACCEPTED', 'PREPARING', 'PARTIALLY_READY'].includes(row.status)).reduce((sum, row) => sum + row._count._all, 0)],
        ['Completed tasks', data.tasks.find((row) => row.status === 'COMPLETED')?._count._all ?? 0],
        ['Inventory alerts', data.inventoryAlerts.length],
      ] as const : []
      return <>
        <div className="welcome-card"><div><h2>{shops.find((shop) => shop.id === shopId)?.name}</h2><p>{roleLabels[user.role]} workspace</p></div></div>
        <ErrorNotice error={dashboard.error} />
        {dashboard.isLoading && <p className="loading-card" role="status">Loading branch totals…</p>}
        {metrics.length > 0 && <div className="metric-grid">{metrics.map(([title, value]) => <article className="metric-card" key={title}><p>{title}</p><strong>{value}</strong></article>)}</div>}
        <article className="panel"><div className="panel-heading"><h2>Quick actions</h2></div><div className="quick-actions">{actions.map((action) => <span key={action}>{link(action)}</span>)}</div></article>
      </>
    }
    if (user.role === 'MANAGER') return <ManagerPages shopId={shopId} page={activeNav} onSelectShop={setSelectedShop} branch={dashboard.data?.shop} />
    if (user.role === 'CASHIER') return <CashierPage shopId={shopId} page={activeNav} />
    return <WaiterPage shopId={shopId} userId={user.id} page={activeNav} />
  }

  return <div className="app-shell">
    <aside className="sidebar">
      <div className="brand"><div className="brand-mark"><UtensilsCrossed size={22} /></div><span>RestaurantOS</span></div>
      <nav aria-label="Workspace">{nav.map(([label, Icon]) => <NavLink key={label} to={route(label)} className={label === activeNav ? 'active' : ''} aria-current={label === activeNav ? 'page' : undefined}><Icon size={19} aria-hidden /><span>{label}</span></NavLink>)}</nav>
      {signOut}
    </aside>
    <main className="workspace">
      <header className="topbar">
        <div><p className="eyebrow">{roleLabels[user.role]}</p><h1>{user.name}</h1></div>
        <div className="topbar-actions">
          {shopId && <span className={`live-indicator ${live.status}`} role="status">
            {live.status === 'connected' ? 'Live' : live.status === 'connecting' ? 'Connecting' : 'Live offline'}
          </span>}
          <button className="icon-button" aria-label="Notifications" onClick={() => navigate('/notifications')}><Bell size={20} />{(notifications.data?.unread ?? 0) > 0 && <span className="notification-dot" />}</button>
          {shops.length > 0 && <select value={shopId} onChange={(event) => setSelectedShop(event.target.value)} aria-label="Workspace branch">
            {shops.map((shop) => <option key={shop.id} value={shop.id}>{shop.code} · {shop.name}</option>)}
          </select>}
        </div>
      </header>
      <section className="dashboard" key={`${user.id}:${shopId}`}><ErrorNotice error={logout.error} /><Suspense fallback={<p className="loading-card" role="status">Loading page…</p>}>{page()}</Suspense></section>
    </main>
    <nav className="bottom-nav" aria-label="Mobile workspace">
      <select value={activeNav} onChange={(event) => navigate(route(event.target.value))} aria-label="Go to page">
        {nav.map(([label]) => <option key={label}>{label}</option>)}
      </select>
      {signOut}
    </nav>
  </div>
}

export default App
