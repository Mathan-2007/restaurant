import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { apiClient, post } from '../services/apiClient'
import { ErrorNotice, LoadState, PageHeader } from '../components/Operations'

const roles = ['ADMIN', 'MANAGER', 'CASHIER', 'WAITER', 'KITCHEN_STAFF'] as const
type Role = typeof roles[number]
type Branch = { id: string; name: string; active: boolean }
type Account = {
  id: string; email: string; fullName: string; phone: string | null; status: string; role: { name: Role }
  employeeAssignments: { shop: Branch }[]; managerAssignments: { shop: Branch }[]
  sessions: { expiresAt: string; createdAt: string; userAgent?: string }[]
}

function AccountEditor({ account, initialRole, branches, done }: { account?: Account; initialRole: Role; branches: Branch[]; done: () => void }) {
  const [role, setRole] = useState<Role>(account?.role.name ?? initialRole)
  const [shops, setShops] = useState<string[]>(() => (account?.role.name === 'MANAGER' ? account.managerAssignments : account?.employeeAssignments)?.map(({ shop }) => shop.id) ?? [])
  const mutation = useMutation({
    mutationFn: (data: FormData) => {
      const fields = { fullName: data.get('fullName'), phone: data.get('phone'), role, status: data.get('status'), shopIds: role === 'ADMIN' ? [] : shops, reason: data.get('reason') }
      if (account) return apiClient(`/api/admin/users/${account.id}`, { method: 'PATCH', body: JSON.stringify(fields) })
      return post('/api/admin/users', { ...fields, email: data.get('email'), password: data.get('password'), forcePasswordChange: true })
    },
    onSuccess: done,
  })
  const requiresOne = role !== 'ADMIN' && role !== 'MANAGER'
  return <form className="panel finance-note form-body" onSubmit={(event) => { event.preventDefault(); mutation.mutate(new FormData(event.currentTarget)) }}>
    <h3>{account ? `Edit ${account.fullName}` : 'Create account'}</h3>
    <ErrorNotice error={mutation.error} />
    <label>Full name<input required name="fullName" minLength={2} maxLength={100} defaultValue={account?.fullName} /></label>
    {!account && <>
      <label>Email address<input required name="email" type="email" autoComplete="off" /></label>
      <label>Temporary password<input required name="password" type="password" autoComplete="new-password" minLength={12} maxLength={128} /></label>
      <p>The user must change this password after signing in.</p>
    </>}
    <label>Phone<input name="phone" maxLength={30} defaultValue={account?.phone ?? ''} /></label>
    <label>Role<select aria-label="Account role" value={role} onChange={(event) => {
      const next = event.target.value as Role
      setRole(next)
      if (next === 'ADMIN') setShops([])
      else if (next !== 'MANAGER') setShops((current) => current.slice(0, 1))
    }}>{roles.map((name) => <option key={name} value={name}>{name.replaceAll('_', ' ')}</option>)}</select></label>
    <label>Status<select name="status" defaultValue={account?.status ?? 'ACTIVE'}>{['ACTIVE', 'INACTIVE', 'LOCKED'].map((status) => <option key={status}>{status}</option>)}</select></label>
    {role !== 'ADMIN' && <fieldset><legend>{requiresOne ? 'Assigned branch' : 'Assigned branches'}</legend>
      {branches.filter((branch) => branch.active || shops.includes(branch.id)).map((branch) => <label key={branch.id}>
        <input type={requiresOne ? 'radio' : 'checkbox'} name="branch-choice" checked={shops.includes(branch.id)} onChange={(event) => {
          if (requiresOne) setShops([branch.id])
          else setShops((current) => event.target.checked ? [...current, branch.id] : current.filter((id) => id !== branch.id))
        }} /> {branch.name}</label>)}
    </fieldset>}
    <label>Change reason<input required name="reason" minLength={3} maxLength={500} /></label>
    <div className="inline-actions">
      <button className="primary-button compact" disabled={mutation.isPending || (requiresOne && shops.length !== 1)}>Save account</button>
      <button type="button" className="secondary-button" onClick={done}>Close</button>
    </div>
  </form>
}

function SecurityAction({ account, mode, refresh }: { account: Account; mode: 'reset-password' | 'revoke-sessions'; refresh: () => Promise<void> }) {
  const reset = mode === 'reset-password'
  const mutation = useMutation({
    mutationFn: (data: FormData) => post(`/api/admin/users/${account.id}/${mode}`, {
      reason: data.get('reason'), ...(reset ? { password: data.get('password') } : {}),
    }),
    onSuccess: refresh,
  })
  return <details className="journal-entry"><summary>{reset ? 'Reset password' : 'Revoke all sessions'}</summary>
    <form className="form-body" onSubmit={(event) => { event.preventDefault(); mutation.mutate(new FormData(event.currentTarget)); event.currentTarget.reset() }}>
      <ErrorNotice error={mutation.error} />
      {reset && <label>New temporary password<input name="password" type="password" required minLength={12} maxLength={128} autoComplete="new-password" /></label>}
      <label>Security reason<input required name="reason" minLength={5} maxLength={500} /></label>
      <button className="secondary-button" disabled={mutation.isPending}>{reset ? 'Confirm password reset' : 'Confirm session revocation'}</button>
      {mutation.isSuccess && <p role="status">{reset ? 'Temporary password set and sessions revoked.' : 'Sessions revoked.'}</p>}
    </form>
  </details>
}

export function AccountsPage({ title }: { title: string }) {
  const [search, setSearch] = useState('')
  const [selected, setSelected] = useState<Account | 'new' | null>(null)
  const [role, setRole] = useState('')
  const [branch, setBranch] = useState('')
  const [page, setPage] = useState(1)
  const qc = useQueryClient()
  const managerOnly = title === 'Managers'
  const sessionsOnly = title === 'Active Sessions'
  const branchOptions = useQuery({ queryKey: ['admin-branch-options'], queryFn: () => apiClient<{ items: Branch[] }>('/api/admin/branches?limit=100') })
  const filter = new URLSearchParams({ search, page: String(page) })
  if (managerOnly) filter.set('role', 'MANAGER')
  else if (role) filter.set('role', role)
  if (branch) filter.set('branchId', branch)
  const query = useQuery({
    queryKey: ['account-directory', title, filter.toString()],
    queryFn: () => apiClient<{ items: Account[]; pagination: { pages: number } }>(`/api/admin/users?${filter}`),
  })
  const refresh = () => qc.invalidateQueries({ queryKey: ['account-directory'] })
  const rows = query.data?.items ?? []
  return <>
    <PageHeader title={title} subtitle={sessionsOnly ? 'Review active sessions and revoke access with an audit reason.' : 'Manage roles, employee assignments and account access.'} action={!sessionsOnly && <button className="primary-button compact" onClick={() => setSelected('new')}>Create user</button>} />
    <ErrorNotice error={branchOptions.error} />
    {selected && <AccountEditor key={selected === 'new' ? 'new' : selected.id} account={selected === 'new' ? undefined : selected} initialRole={managerOnly ? 'MANAGER' : 'WAITER'} branches={branchOptions.data?.items ?? []}
      done={() => { setSelected(null); void refresh() }} />}
    <section className="panel finance-note">
      <div className="settings-grid">
        <label>Search people<input value={search} onChange={(event) => { setSearch(event.target.value); setPage(1) }} /></label>
        {!managerOnly && <label>Filter role<select value={role} onChange={(event) => { setRole(event.target.value); setPage(1) }}><option value="">All roles</option>{roles.map((value) => <option key={value}>{value}</option>)}</select></label>}
        <label>Filter branch<select value={branch} onChange={(event) => { setBranch(event.target.value); setPage(1) }}><option value="">All branches</option>{branchOptions.data?.items.map((value) => <option key={value.id} value={value.id}>{value.name}</option>)}</select></label>
      </div>
      <LoadState loading={query.isLoading} error={query.error} empty={!rows.length} emptyMessage="No accounts match these filters.">
        {rows.map((account) => <details className="journal-entry" key={account.id}>
          <summary>{account.fullName} · {account.role.name.replaceAll('_', ' ')} · {sessionsOnly ? `${account.sessions.length} active sessions` : account.status}</summary>
          <p>{account.email} · {account.phone || 'No phone on record'}</p>
          <p>{account.role.name === 'ADMIN' ? 'All branches' : [...account.managerAssignments, ...account.employeeAssignments].map(({ shop }) => shop.name).join(', ') || 'No branches assigned'}</p>
          {account.sessions.map((session, index) => <p key={index}>Signed in {new Date(session.createdAt).toLocaleString()} · Expires {new Date(session.expiresAt).toLocaleString()} {session.userAgent}</p>)}
          {!sessionsOnly && <><button className="secondary-button" onClick={() => setSelected(account)}>Edit account</button><SecurityAction account={account} mode="reset-password" refresh={refresh} /></>}
          <SecurityAction account={account} mode="revoke-sessions" refresh={refresh} />
        </details>)}
        {(query.data?.pagination.pages ?? 0) > 1 && <div className="inline-actions">
          <button className="secondary-button" disabled={page === 1} onClick={() => setPage(page - 1)}>Previous accounts</button>
          <span>Page {page} of {query.data?.pagination.pages}</span>
          <button className="secondary-button" disabled={page >= (query.data?.pagination.pages ?? 1)} onClick={() => setPage(page + 1)}>Next accounts</button>
        </div>}
      </LoadState>
    </section>
  </>
}
