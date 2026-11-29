import { useEffect, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ErrorNotice, LoadState, PageHeader } from '../components/Operations'
import { apiClient } from '../services/apiClient'

const day = 24 * 60 * 60 * 1000
type Punches = { checkedInAt: string | null; checkedOutAt: string | null }
type AttendanceShift = { id: string; name: string; startsAt: string; endsAt: string; attendance: Punches | null }
type PersonalShift = AttendanceShift & { checkInOpensAt: string }
type TeamShift = AttendanceShift & { user: { id: string; fullName: string } }

const localTime = (value: string) => new Date(value).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
function dateInput(value: string | number, length: number) {
  const date = new Date(value)
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, length)
}

function useClock() {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 15000)
    return () => window.clearInterval(timer)
  }, [])
  return now
}

function ShiftTimes({ shift }: { shift: AttendanceShift }) {
  return <>
    <p>Scheduled {localTime(shift.startsAt)} to {localTime(shift.endsAt)}</p>
    <p>Check-in {shift.attendance?.checkedInAt ? localTime(shift.attendance.checkedInAt) : '—'} · Check-out {shift.attendance?.checkedOutAt ? localTime(shift.attendance.checkedOutAt) : '—'}</p>
  </>
}

function useAttendanceRefresh(shopId: string) {
  const qc = useQueryClient()
  return () => qc.invalidateQueries({ predicate: ({ queryKey }) => queryKey[1] === shopId && ['team-attendance', 'staff-attendance', 'local-shifts'].includes(String(queryKey[0])) })
}

export function MyShiftAttendance({ shopId }: { shopId: string }) {
  const url = `/api/employees/${shopId}/my-shifts`
  const refresh = useAttendanceRefresh(shopId)
  const now = useClock()
  const shifts = useQuery({ queryKey: ['staff-attendance', shopId], queryFn: () => apiClient<PersonalShift[]>(url) })
  const punch = useMutation({ mutationFn: ({ id, action }: { id: string; action: 'CHECK_IN' | 'CHECK_OUT' }) => apiClient(`${url}/${id}/attendance`, { method: 'PATCH', body: JSON.stringify({ action }) }), onSuccess: refresh })
  const openShift = shifts.data?.find((shift) => shift.attendance?.checkedInAt && !shift.attendance.checkedOutAt)
  const sorted = [...(shifts.data ?? [])].sort((left, right) => {
    const priority = (shift: PersonalShift) => shift.id === openShift?.id ? 0 : Date.parse(shift.endsAt) > now ? 1 : 2
    return priority(left) - priority(right) || Date.parse(left.startsAt) - Date.parse(right.startsAt)
  })
  return <><PageHeader title="My attendance" />
    <section className="panel data-panel finance-note">
      <ErrorNotice error={punch.error} />
      {punch.isSuccess && <p role="status">{punch.variables?.action === 'CHECK_IN' ? 'Checked in.' : 'Checked out.'}</p>}
      <LoadState loading={shifts.isLoading} error={shifts.error} empty={!shifts.data?.length} emptyMessage="No shifts assigned in the current week.">
        {sorted.map((shift) => {
          const checkedIn = !!shift.attendance?.checkedInAt
          const checkedOut = !!shift.attendance?.checkedOutAt
          const ended = now >= Date.parse(shift.endsAt)
          const opensLater = now < Date.parse(shift.checkInOpensAt)
          return <article className="journal-entry" key={shift.id}>
            <h3>{shift.name}</h3><ShiftTimes shift={shift} />
            {!checkedIn && opensLater && <p>Check-in opens {localTime(shift.checkInOpensAt)}.</p>}
            {!checkedIn && ended && <p>No attendance recorded.</p>}
            {checkedIn && !checkedOut && <button className="primary-button compact" disabled={punch.isPending} onClick={() => punch.mutate({ id: shift.id, action: 'CHECK_OUT' })}>Check out</button>}
            {!checkedIn && !ended && !opensLater && <button className="primary-button compact" disabled={punch.isPending || !!openShift} onClick={() => punch.mutate({ id: shift.id, action: 'CHECK_IN' })}>Check in</button>}
          </article>
        })}
      </LoadState>
    </section>
  </>
}

export function TeamAttendance({ shopId }: { shopId: string }) {
  const url = `/api/employees/${shopId}/shifts`
  const refresh = useAttendanceRefresh(shopId)
  const now = useClock()
  const [filters, setFilters] = useState(() => ({ from: dateInput(Date.now() - 7 * day, 10), to: dateInput(Date.now(), 10) }))
  const [editing, setEditing] = useState<TeamShift | null>(null)
  const [filterError, setFilterError] = useState<Error>()
  const formHeading = useRef<HTMLHeadingElement>(null)
  const start = new Date(`${filters.from}T00:00`)
  const end = new Date(`${filters.to}T00:00`)
  end.setDate(end.getDate() + 1)
  const dateRange = new URLSearchParams({ start: start.toISOString(), end: end.toISOString() })
  const shifts = useQuery({ queryKey: ['team-attendance', shopId, filters], queryFn: () => apiClient<TeamShift[]>(`${url}?${dateRange}`) })
  const correction = useMutation({ mutationFn: ({ id, body }: { id: string; body: Punches & { reason: string } }) => apiClient(`${url}/${id}/attendance`, { method: 'PATCH', body: JSON.stringify(body) }), onSuccess: async () => { setEditing(null); await refresh() } })
  useEffect(() => { if (editing) formHeading.current?.focus() }, [editing])
  return <>
    <h3>Attendance records</h3>
    <form className="form-body" onSubmit={(event) => {
      event.preventDefault()
      const fields = new FormData(event.currentTarget)
      const from = String(fields.get('from'))
      const to = String(fields.get('to'))
      if (!Number.isFinite(Date.parse(from)) || !Number.isFinite(Date.parse(to)) || Date.parse(from) > Date.parse(to)) {
        setFilterError(new Error('Choose a valid attendance date range.'))
        return
      }
      setFilterError(undefined)
      setFilters({ from, to })
      setEditing(null)
    }}>
      <div className="settings-grid"><label>From date<input type="date" required name="from" defaultValue={filters.from} /></label><label>Through date<input type="date" required name="to" defaultValue={filters.to} /></label></div>
      <button className="secondary-button">Apply attendance dates</button>
    </form>
    <ErrorNotice error={filterError || correction.error} />
    {correction.isSuccess && <p role="status">Attendance corrected. The original times remain in the audit log.</p>}
    {editing && <form className="form-body" key={editing.id} onSubmit={(event) => {
      event.preventDefault()
      const fields = new FormData(event.currentTarget)
      const optionalTime = (name: string) => fields.get(name) ? new Date(String(fields.get(name))).toISOString() : null
      correction.mutate({ id: editing.id, body: { checkedInAt: optionalTime('checkedInAt'), checkedOutAt: optionalTime('checkedOutAt'), reason: String(fields.get('reason')) } })
    }}>
      <h4 ref={formHeading} tabIndex={-1}>Correct attendance for {editing.user.fullName}</h4>
      <p>Leave both times blank to clear the recorded punches. A correction always needs a reason.</p>
      <div className="settings-grid">
        <label>Actual check-in (local time)<input type="datetime-local" name="checkedInAt" step="0.001" defaultValue={editing.attendance?.checkedInAt ? dateInput(editing.attendance.checkedInAt, 23) : ''} /></label>
        <label>Actual check-out (local time)<input type="datetime-local" name="checkedOutAt" step="0.001" defaultValue={editing.attendance?.checkedOutAt ? dateInput(editing.attendance.checkedOutAt, 23) : ''} /></label>
      </div>
      <label>Correction reason<textarea name="reason" required minLength={3} maxLength={180} /></label>
      <div className="inline-actions"><button className="primary-button compact" disabled={correction.isPending}>Save correction</button><button type="button" className="secondary-button" disabled={correction.isPending} onClick={() => { setEditing(null); correction.reset() }}>Cancel correction</button></div>
    </form>}
    <LoadState loading={shifts.isLoading} error={shifts.error} empty={!shifts.data?.length} emptyMessage="No shifts match these dates.">
      {shifts.data?.map((shift) => <article className="journal-entry" key={shift.id}>
        <h4>{shift.user.fullName} · {shift.name}</h4><ShiftTimes shift={shift} />
        {(Date.parse(shift.startsAt) <= now || shift.attendance) && <button className="secondary-button" disabled={correction.isPending} onClick={() => { correction.reset(); setEditing(shift) }}>Correct attendance</button>}
      </article>)}
    </LoadState>
  </>
}
