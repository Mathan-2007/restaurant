import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ErrorNotice, LoadState } from '../components/Operations'
import { apiClient, post } from '../services/apiClient'
import { TeamAttendance } from './ShiftAttendance'

export { MyShiftAttendance } from './ShiftAttendance'

type Person = { id: string; fullName: string; email: string; phone?: string; status: string; role: { name: string } }
type Shift = { id: string; name: string; startsAt: string; endsAt: string; attendance: { checkedInAt: string | null } | null; user: { fullName: string } }
type TeamTab = 'people' | 'schedule' | 'attendance'
const roles = ['CASHIER', 'WAITER', 'KITCHEN_STAFF']

export function TeamPage({ shopId, initialTab = 'people' }: { shopId: string; initialTab?: TeamTab }) {
  return <TeamWorkspace key={`${shopId}:${initialTab}`} shopId={shopId} initialTab={initialTab} />
}

function TeamWorkspace({ shopId, initialTab }: { shopId: string; initialTab: TeamTab }) {
  const [tab, setTab] = useState<TeamTab>(initialTab)
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(1)
  const [editing, setEditing] = useState<Person | 'new' | null>(null)
  const [loadedAt] = useState(Date.now)
  const qc = useQueryClient()
  const root = `/api/employees/${shopId}`
  const directory = useQuery({
    queryKey: ['local-team', shopId, search, page],
    enabled: tab === 'people',
    queryFn: () => apiClient<{ items: Person[]; pagination: { pages: number } }>(`${root}?search=${encodeURIComponent(search)}&page=${page}`),
  })
  const shiftTeam = useQuery({ queryKey: ['shift-team', shopId], enabled: tab === 'schedule', queryFn: () => apiClient<{ items: Person[] }>(`${root}?limit=50`) })
  const shifts = useQuery({ queryKey: ['local-shifts', shopId], enabled: tab === 'schedule', queryFn: () => apiClient<Shift[]>(`${root}/shifts`) })
  const refresh = () => qc.invalidateQueries({ predicate: ({ queryKey }) => queryKey[1] === shopId && ['local-team', 'shift-team', 'local-shifts', 'team-attendance', 'staff-attendance'].includes(String(queryKey[0])) })
  const account = editing === 'new' ? null : editing
  const save = useMutation({
    mutationFn: (form: FormData) => {
      const { email, password, status, ...body } = Object.fromEntries(form)
      return account
        ? apiClient(`${root}/${account.id}`, { method: 'PATCH', body: JSON.stringify({ ...body, status }) })
        : post(root, { ...body, email, password, shopIds: [shopId] })
    },
    onSuccess: async () => { setEditing(null); await refresh() },
  })
  const schedule = useMutation({
    mutationFn: (data: FormData) => post(`${root}/shifts`, {
      userId: data.get('userId'), name: data.get('name'),
      startsAt: new Date(String(data.get('startsAt'))).toISOString(), endsAt: new Date(String(data.get('endsAt'))).toISOString(),
    }),
    onSuccess: refresh,
  })
  const remove = useMutation({
    mutationFn: (id: string) => apiClient(`${root}/shifts/${id}`, { method: 'DELETE' }),
    onSuccess: refresh,
  })
  return <section className="panel data-panel finance-note">
    <div className="inline-actions">
      <button className="secondary-button" aria-pressed={tab === 'people'} onClick={() => setTab('people')}>Directory</button>
      <button className="secondary-button" aria-pressed={tab === 'schedule'} onClick={() => setTab('schedule')}>Shifts</button>
      <button className="secondary-button" aria-pressed={tab === 'attendance'} onClick={() => setTab('attendance')}>Attendance</button>
    </div>
    {tab === 'people' ? <>
      <ErrorNotice error={save.error} />
      {save.isSuccess && <p role="status">Employee saved.</p>}
      <label>Search employees<input value={search} onChange={(event) => { setSearch(event.target.value); setPage(1) }} /></label>
      <button className="primary-button compact" onClick={() => setEditing('new')}>Add employee</button>
      {editing && <form className="form-body" key={account?.id ?? 'new'} onSubmit={(event) => { event.preventDefault(); save.mutate(new FormData(event.currentTarget)) }}>
        <label>Full name<input required name="fullName" minLength={2} maxLength={100} defaultValue={account?.fullName} /></label>
        {!account && <>
          <label>Email address<input name="email" required type="email" /></label>
          <label>Temporary password<input name="password" required type="password" minLength={12} maxLength={128} autoComplete="new-password" /></label>
        </>}
        <label>Phone<input name="phone" maxLength={20} defaultValue={account?.phone ?? ''} /></label>
        <label>Employee role<select name="role" defaultValue={account?.role.name ?? 'WAITER'}>{roles.map((role) => <option key={role}>{role}</option>)}</select></label>
        {account && <label>Status<select name="status" defaultValue={account.status}>{['ACTIVE', 'INACTIVE', 'LOCKED'].map((status) => <option key={status}>{status}</option>)}</select></label>}
        <div className="inline-actions"><button className="primary-button compact" disabled={save.isPending}>Save employee</button><button type="button" className="secondary-button" onClick={() => setEditing(null)}>Close</button></div>
      </form>}
      <LoadState loading={directory.isLoading} error={directory.error} empty={!directory.data?.items.length} emptyMessage="No employees match this search.">
        {directory.data?.items.map((person) => <article className="journal-entry" key={person.id}>
          <h3>{person.fullName}</h3><p>{person.email} · {person.role.name} · {person.status}</p>
          {roles.includes(person.role.name) && <button className="secondary-button" onClick={() => setEditing(person)}>Edit employee</button>}
        </article>)}
        {(directory.data?.pagination.pages ?? 0) > 1 && <div className="inline-actions">
          <button className="secondary-button" disabled={page === 1} onClick={() => setPage(page - 1)}>Previous employees</button>
          <button className="secondary-button" disabled={page >= (directory.data?.pagination.pages ?? 1)} onClick={() => setPage(page + 1)}>Next employees</button>
        </div>}
      </LoadState>
    </> : tab === 'attendance' ? <TeamAttendance shopId={shopId} /> : <>
      <h3>Shifts for the next seven days</h3>
      <ErrorNotice error={shiftTeam.error || schedule.error || remove.error} />
      <form className="form-body" onSubmit={(event) => { event.preventDefault(); schedule.mutate(new FormData(event.currentTarget)) }}>
        <label>Employee<select aria-label="Shift employee" name="userId" required><option value="">Choose employee</option>{shiftTeam.data?.items.filter(({ status }) => status === 'ACTIVE').map(({ id, fullName }) => <option key={id} value={id}>{fullName}</option>)}</select></label>
        <label>Shift name<input name="name" required minLength={2} maxLength={80} /></label>
        <label>Start date and time<input type="datetime-local" name="startsAt" required /></label>
        <label>End date and time<input type="datetime-local" name="endsAt" required /></label>
        <button className="primary-button compact" disabled={schedule.isPending}>Schedule shift</button>
        {schedule.isSuccess && <p role="status">Shift scheduled.</p>}
      </form>
      <LoadState loading={shifts.isLoading} error={shifts.error} empty={!shifts.data?.length} emptyMessage="No upcoming shifts.">
        {shifts.data?.map((shift) => <article className="journal-entry" key={shift.id}>
          <strong>{shift.name} · {shift.user.fullName}</strong>
          <p>{new Date(shift.startsAt).toLocaleString()} to {new Date(shift.endsAt).toLocaleString()}</p>
          {!shift.attendance && Date.parse(shift.startsAt) > loadedAt && <details><summary>Remove shift</summary><button className="secondary-button" disabled={remove.isPending} onClick={() => remove.mutate(shift.id)}>Confirm removal</button></details>}
        </article>)}
      </LoadState>
    </>}
  </section>
}
