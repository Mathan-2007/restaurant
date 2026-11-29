import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Camera, Plus } from 'lucide-react'
import { ErrorNotice, LoadState, PageHeader } from '../components/Operations'
import { apiClient, getApiUrl, post } from '../services/apiClient'
import { readableStatus } from '../services/display'
import './taskManagement.css'

type StaffRole = 'CASHIER' | 'WAITER' | 'KITCHEN_STAFF'
const staffRoles: StaffRole[] = ['CASHIER', 'WAITER', 'KITCHEN_STAFF']
const statuses = ['SCHEDULED', 'AVAILABLE', 'IN_PROGRESS', 'AWAITING_EVIDENCE', 'AWAITING_APPROVAL', 'COMPLETED', 'OVERDUE', 'REJECTED', 'CANCELLED']
type Person = { id: string; fullName: string; role?: { name: StaffRole } }
type Check = { id: string; label: string; isRequired: boolean; responses?: { userId: string; completed: boolean }[] }
type TaskDetails = { id: string; title: string; description: string | null; photoRequired: boolean; requiredPhotoCount: number; approvalRequired: boolean; checklists: Check[] }
type Assignment = TaskDetails & {
  scheduledStart: string; scheduledEnd: string; actualStart: string | null; priority: number; status: string; completionMode: string
  members: { user: Person; userId: string; status: string }[]; photoEvidence: { id: string; userId: string; createdAt: string }[]
}
type Schedule = { id: string; startsAt: string; endsAt: string; active: boolean; nextOccurrenceAt: string | null; memberIds: string[] | null }
type Template = TaskDetails & { recurrence: 'NONE' | 'DAILY' | 'WEEKLY' | 'CUSTOM'; active: boolean; schedules: Schedule[] }
type Page<T> = { items: T[]; total: number; page: number; pages: number }
type Target = { mode: 'people'; people: Person[] } | { mode: 'roles'; roles: StaffRole[] } | { mode: 'all' }
type Editor = { type: 'assignment'; item?: Assignment } | { type: 'template'; item?: Template } | { type: 'schedule'; item: Template } | { type: 'duplicate' | 'cancel' | 'approve'; item: Assignment } | { type: 'archive'; item: Template } | { type: 'stop'; item: Template; schedule: Schedule }
type SaveRequest = { path: string; body?: object; patch?: boolean; message: string }

const localDateTime = (value: string | Date) => {
  const date = new Date(value)
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
}
const formatTime = (value: string) => new Date(value).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
const selectedTarget = (value: Target) => {
  if (value.mode === 'all') return { allEmployees: true }
  if (value.mode === 'roles') return { memberRoles: value.roles }
  return { memberIds: value.people.map(({ id }) => id) }
}
const hasSelection = (value: Target) => value.mode === 'all' || (value.mode === 'roles' ? value.roles.length > 0 : value.people.length > 0)

function Pagination({ page, pages, onPage }: { page: number; pages: number; onPage: (page: number) => void }) {
  if (pages <= 1 && page <= 1) return null
  return <div className="inline-actions task-pagination">
    <button type="button" className="secondary-button" disabled={page === 1} onClick={() => onPage(page - 1)}>Previous</button>
    <span>Page {page} of {Math.max(1, pages)}</span>
    <button type="button" className="secondary-button" disabled={page >= pages} onClick={() => onPage(page + 1)}>Next</button>
  </div>
}

function AssigneePicker({ shopId, target, setTarget, single }: { shopId: string; target: Target; setTarget: (target: Target) => void; single: boolean }) {
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(1)
  const query = useQuery({ queryKey: ['task-assignees', shopId, page, search], queryFn: () => apiClient<Page<Person>>(`/api/tasks/${shopId}/assignees?${new URLSearchParams({ page: String(page), search })}`), enabled: target.mode === 'people' })
  return <fieldset className="task-input-group"><legend>Assign to</legend>
    {!single && <label>Assignment target<select value={target.mode} onChange={(event) => {
      const mode = event.currentTarget.value
      setTarget(mode === 'roles' ? { mode, roles: [] } : mode === 'all' ? { mode } : { mode: 'people', people: [] })
    }}><option value="people">Selected employees</option><option value="roles">Selected roles</option><option value="all">All branch employees</option></select></label>}
    {target.mode === 'people' && <>
      <label>Find employees<input type="search" value={search} maxLength={100} onChange={(event) => { setSearch(event.currentTarget.value); setPage(1) }} /></label>
      <LoadState loading={query.isLoading} error={query.error} empty={!query.data?.items.length} emptyMessage="No active employees found.">
        <div className="task-option-list">{query.data?.items.map((person) => <label key={person.id}>
          <input type="checkbox" checked={target.people.some(({ id }) => id === person.id)} onChange={(event) => setTarget({ mode: 'people', people: event.currentTarget.checked ? (single ? [person] : [...target.people, person]) : target.people.filter(({ id }) => id !== person.id) })} />
          {person.fullName}{person.role && <small>{readableStatus(person.role.name)}</small>}
        </label>)}</div>
        <Pagination page={page} pages={query.data?.pages ?? 0} onPage={setPage} />
      </LoadState>
      {!!target.people.length && <div className="inline-actions" aria-label="Selected employees">{target.people.map((person) => <button type="button" className="secondary-button" key={person.id} onClick={() => setTarget({ mode: 'people', people: target.people.filter(({ id }) => id !== person.id) })} aria-label={`Remove ${person.fullName}`}>{person.fullName} ×</button>)}</div>}
    </>}
    {target.mode === 'roles' && <div className="task-option-list">{staffRoles.map((role) => <label key={role}><input type="checkbox" checked={target.roles.includes(role)} onChange={(event) => setTarget({ mode: 'roles', roles: event.currentTarget.checked ? [...target.roles, role] : target.roles.filter((item) => item !== role) })} />{readableStatus(role)}</label>)}</div>}
    {target.mode === 'all' && <p>Assign to everyone currently active in this branch.</p>}
  </fieldset>
}

function TaskEditor({ editor, shopId, submit, close, pending }: { editor: Editor; shopId: string; submit: (request: SaveRequest) => void; close: () => void; pending: boolean }) {
  const { item } = editor
  const heading = useRef<HTMLHeadingElement>(null)
  const assignment = editor.type === 'assignment' ? editor.item : undefined
  const template = editor.type === 'template' ? editor.item : undefined
  const [target, setTarget] = useState<Target>({ mode: 'people', people: editor.type === 'assignment' || editor.type === 'duplicate' ? editor.item?.members.map(({ user }) => user) ?? [] : [] })
  const [checks, setChecks] = useState(() => (item?.checklists ?? []).map((row) => ({ ...row })))
  const [photoRequired, setPhotoRequired] = useState(item?.photoRequired ?? false)
  const [completionMode, setCompletionMode] = useState(assignment?.completionMode ?? 'AUTO')
  const [error, setError] = useState<string>()
  const [defaultWindow] = useState(() => {
    const startsAt = new Date()
    return { start: localDateTime(startsAt), end: localDateTime(new Date(startsAt.getTime() + 3600000)) }
  })
  const nextChecklistId = useRef(0)
  const direct = editor.type === 'assignment'
  const library = editor.type === 'template'
  const schedule = editor.type === 'schedule'
  const duplicate = editor.type === 'duplicate'
  const labels = { assignment: item ? 'Edit assignment' : 'Create assignment', template: item ? 'Edit template' : 'Create template', schedule: 'Schedule template', duplicate: 'Duplicate assignment', cancel: 'Cancel assignment', approve: 'Review assignment', archive: 'Archive template', stop: 'Stop schedule' }
  const needsTarget = direct || schedule || duplicate
  const customInterval = schedule && editor.item.recurrence === 'CUSTOM'
  const single = direct && (completionMode === 'INDIVIDUAL' || (completionMode === 'INDIVIDUAL_COPIES' && !!assignment))
  useEffect(() => { heading.current?.focus() }, [])

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError(undefined)
    const form = new FormData(event.currentTarget)
    const value = (name: string) => String(form.get(name) ?? '').trim()
    const fields = { title: value('title'), description: value('description'), photoRequired, requiredPhotoCount: photoRequired ? Number(value('photoCount')) : undefined, approvalRequired: form.has('approval'), checklist: checks.map(({ label, isRequired }) => ({ label, isRequired })) }
    const confirmButton = (event.nativeEvent as SubmitEvent).submitter
    if (needsTarget && !hasSelection(target)) { setError('Choose at least one employee or role.'); return }
    const start = value('start')
    const end = value('end')
    if (start && end && new Date(end) <= new Date(start)) { setError('End time must be after start time.'); return }
    const scheduledStart = start ? new Date(start).toISOString() : ''
    const scheduledEnd = end ? new Date(end).toISOString() : ''
    if (direct) {
      submit({ path: assignment ? `/${assignment.id}` : '', patch: !!assignment, body: { ...fields, ...selectedTarget(target), scheduledStart, scheduledEnd, completionMode: completionMode === 'AUTO' ? undefined : completionMode, priority: Number(value('priority')) }, message: assignment ? 'Assignment updated.' : 'Assignment created.' })
    } else if (library) {
      submit({ path: `/templates${template ? `/${template.id}` : ''}`, patch: !!template, body: { ...fields, recurrence: value('recurrence') }, message: 'Template saved.' })
    } else if (schedule) {
      submit({ path: `/templates/${editor.item.id}/schedule`, body: { ...selectedTarget(target), startsAt: scheduledStart, endsAt: scheduledEnd, recurrenceRule: customInterval ? `EVERY_DAYS:${value('days')}` : undefined }, message: 'Schedule created.' })
    } else if (duplicate) {
      submit({ path: `/${editor.item.id}/duplicate`, body: { ...selectedTarget(target), scheduledStart, scheduledEnd }, message: 'Assignment duplicated.' })
    } else if (editor.type === 'cancel') {
      if (value('reason').length < 3) { setError('Enter a cancellation reason.'); return }
      submit({ path: `/${editor.item.id}/cancel`, body: { reason: value('reason') }, message: 'Assignment cancelled.' })
    } else if (editor.type === 'approve') {
      const decision = confirmButton instanceof HTMLButtonElement ? confirmButton.value : ''
      if (decision !== 'APPROVE' && decision !== 'REJECT') return
      if (decision === 'REJECT' && value('reason').length < 3) { setError('Enter a reason to reject this assignment.'); return }
      submit({ path: `/${editor.item.id}/approve`, body: { decision, reason: value('reason') || undefined }, message: decision === 'APPROVE' ? 'Assignment approved.' : 'Assignment rejected.' })
    } else if (editor.type === 'archive') {
      submit({ path: `/templates/${editor.item.id}/archive`, message: 'Template archived.' })
    } else if (editor.type === 'stop') {
      submit({ path: `/templates/${editor.item.id}/schedules/${editor.schedule.id}/cancel`, message: 'Schedule stopped.' })
    }
  }

  return <article className="panel data-panel task-editor"><div className="panel-heading"><h3 ref={heading} tabIndex={-1}>{labels[editor.type]}</h3></div>
    <form className="form-body" onSubmit={save}>
      {!(direct || library) && <p><strong>{item?.title}</strong></p>}
      {(direct || library) && <>
        <label>Title<input name="title" defaultValue={item?.title} minLength={2} maxLength={160} required /></label>
        <label>Instructions<textarea name="description" defaultValue={item?.description ?? ''} maxLength={1000} rows={3} /></label>
      </>}
      {needsTarget && <div className="settings-grid">
        <label>Start (local time)<input name="start" type="datetime-local" defaultValue={assignment ? localDateTime(assignment.scheduledStart) : defaultWindow.start} required /></label>
        <label>Deadline (local time)<input name="end" type="datetime-local" defaultValue={assignment ? localDateTime(assignment.scheduledEnd) : defaultWindow.end} required /></label>
      </div>}
      {customInterval && <label>Repeat every (days)<input name="days" type="number" min={1} max={365} required defaultValue={2} /></label>}
      {direct && <div className="settings-grid">
        <label>Completion mode<select value={completionMode} onChange={(event) => { const mode = event.currentTarget.value; setCompletionMode(mode); if (mode === 'INDIVIDUAL' || (mode === 'INDIVIDUAL_COPIES' && assignment)) setTarget({ mode: 'people', people: target.mode === 'people' ? target.people.slice(0, 1) : [] }) }}>
          {!assignment && <option value="AUTO">Based on the number assigned</option>}
          <option value="INDIVIDUAL">One employee</option><option value="COLLABORATIVE">Shared task, everyone completes</option><option value="INDIVIDUAL_COPIES">Separate copy for each employee</option>
        </select></label>
        <label>Priority<select name="priority" defaultValue={assignment?.priority ?? 2}>{[1, 2, 3, 4, 5].map((number) => <option key={number} value={number}>{number}{number === 1 ? ' (lowest)' : number === 5 ? ' (highest)' : ''}</option>)}</select></label>
      </div>}
      {library && <label>Repeat<select name="recurrence" defaultValue={template?.recurrence ?? 'NONE'} aria-describedby={template?.schedules.some((row) => row.active) ? 'recurrence-locked' : undefined}>
        <option value="NONE">Once</option><option value="DAILY">Daily</option><option value="WEEKLY">Weekly</option><option value="CUSTOM">Custom day interval</option>
      </select>{template?.schedules.some((row) => row.active) && <small id="recurrence-locked">Stop active schedules before changing recurrence.</small>}</label>}
      {needsTarget && <AssigneePicker shopId={shopId} target={target} setTarget={setTarget} single={single} />}
      {(direct || library) && <>
        <fieldset className="task-input-group"><legend>Completion requirements</legend>
          <label><input type="checkbox" name="approval" defaultChecked={item?.approvalRequired ?? false} /> Manager approval</label>
          <label><input type="checkbox" checked={photoRequired} onChange={(event) => setPhotoRequired(event.currentTarget.checked)} /> Require photo evidence</label>
          {photoRequired && <label>Required photos per employee<input type="number" name="photoCount" min={1} max={10} defaultValue={Math.max(1, item?.requiredPhotoCount ?? 1)} required /></label>}
        </fieldset>
        <fieldset className="task-input-group"><legend>Checklist</legend>
          {checks.map((row, index) => <div className="task-check-row" key={row.id}>
            <label>Item {index + 1}<input required maxLength={200} value={row.label} onChange={(event) => { const label = event.currentTarget.value; setChecks((old) => old.map((check) => check.id === row.id ? { ...check, label } : check)) }} /></label>
            <label><input type="checkbox" checked={row.isRequired} onChange={(event) => { const isRequired = event.currentTarget.checked; setChecks((old) => old.map((check) => check.id === row.id ? { ...check, isRequired } : check)) }} /> Required</label>
            <button type="button" className="secondary-button" onClick={() => setChecks((old) => old.filter(({ id }) => id !== row.id))} aria-label={`Remove checklist item ${index + 1}`}>Remove</button>
          </div>)}
          <button type="button" className="secondary-button" disabled={checks.length >= 50} onClick={() => {
            const id = `draft-${++nextChecklistId.current}`
            setChecks((old) => [...old, { id, label: '', isRequired: true }])
          }}>Add checklist item</button>
        </fieldset>
      </>}
      {(editor.type === 'cancel' || editor.type === 'approve') && <label>{editor.type === 'cancel' ? 'Cancellation reason' : 'Review note (required for rejection)'}<textarea name="reason" maxLength={300} required={editor.type === 'cancel'} /></label>}
      {editor.type === 'approve' && <TaskEvidence task={editor.item} shopId={shopId} />}
      {editor.type === 'archive' && <p>Archiving stops future occurrences. Existing assignments stay in the timeline.</p>}
      {editor.type === 'stop' && <p>Stop generating occurrences for the schedule beginning {formatTime(editor.schedule.startsAt)}.</p>}
      <ErrorNotice error={error && new Error(error)} />
      <div className="inline-actions">
        {editor.type === 'approve' ? <>
          <button className="primary-button compact" value="APPROVE" disabled={pending}>Approve assignment</button>
          <button className="secondary-button" value="REJECT" disabled={pending}>Reject assignment</button>
        </> : <button className="primary-button compact" disabled={pending}>{pending ? 'Saving…' : assignment || template ? 'Save changes' : labels[editor.type]}</button>}
        <button type="button" className="secondary-button" onClick={close} disabled={pending}>Close form</button>
      </div>
    </form>
  </article>
}

function TaskEvidence({ task, shopId }: { task: Assignment; shopId: string }) {
  const name = (id: string) => task.members.find(({ userId }) => userId === id)?.user.fullName ?? 'Former assignee'
  return <div className="task-evidence">
    {!!task.members.length && <ul>{task.members.map(({ user, status }) => <li key={user.id}>{user.fullName} · {readableStatus(status)}</li>)}</ul>}
    {!!task.checklists.length && <ul>{task.checklists.map((row) => <li key={row.id}>{row.label}{row.isRequired ? ' (required)' : ''}{row.responses?.length ? ` · Checked by ${row.responses.filter(({ completed }) => completed).map(({ userId }) => name(userId)).join(', ')}` : ''}</li>)}</ul>}
    {!!task.photoEvidence.length && <ul>{task.photoEvidence.map((photo) => <li key={photo.id}><a href={`${getApiUrl()}/api/operations/${shopId}/tasks/${task.id}/photos/${photo.id}`} target="_blank" rel="noreferrer"><Camera size={16} aria-hidden /> {name(photo.userId)} · {formatTime(photo.createdAt)}</a></li>)}</ul>}
  </div>
}

export function TaskManagementPage({ shopId }: { shopId: string }) {
  return <TaskWorkspace key={shopId} shopId={shopId} />
}

function TaskWorkspace({ shopId }: { shopId: string }) {
  const base = `/api/tasks/${shopId}`
  const client = useQueryClient()
  const [tab, setTab] = useState<'assignments' | 'templates'>('assignments')
  const [editor, setEditor] = useState<Editor>()
  const [message, setMessage] = useState('')
  const [status, setStatus] = useState('')
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(1)
  const [archived, setArchived] = useState(false)
  const assignments = useQuery({ queryKey: ['task-assignments', shopId, page, status, search], queryFn: () => apiClient<Page<Assignment>>(`${base}/assignments?${new URLSearchParams({ page: String(page), search, ...(status ? { status } : {}) })}`), enabled: tab === 'assignments' })
  const templates = useQuery({ queryKey: ['task-templates', shopId, archived], queryFn: () => apiClient<Template[]>(`${base}/templates${archived ? '?archived=true' : ''}`), enabled: tab === 'templates' })
  const save = useMutation({ mutationFn: (request: SaveRequest) => request.patch ? apiClient(`${base}${request.path}`, { method: 'PATCH', body: JSON.stringify(request.body) }) : post(`${base}${request.path}`, request.body), onSuccess: async (result: { createdCount?: number }, request) => {
    setEditor(undefined)
    setMessage((result?.createdCount ?? 0) > 1 ? `${result.createdCount} separate assignments created.` : request.message)
    if (!request.path) { setStatus(''); setSearch(''); setPage(1) }
    await client.invalidateQueries({ predicate: ({ queryKey }) => queryKey[1] === shopId && ['task-assignments', 'task-templates', 'employee-tasks'].includes(String(queryKey[0])) })
  } })

  function open(next?: Editor) { save.reset(); setMessage(''); setEditor(next) }

  return <div className="task-workspace">
    <PageHeader title="Tasks and schedules" action={<button className="primary-button compact" disabled={save.isPending} onClick={() => { if (tab === 'templates') setArchived(false); open({ type: tab === 'assignments' ? 'assignment' : 'template' }) }}><Plus size={18} aria-hidden />{tab === 'assignments' ? 'New assignment' : 'New template'}</button>} />
    <div className="inline-actions" aria-label="Task views">
      <button className="secondary-button" aria-pressed={tab === 'assignments'} disabled={save.isPending} onClick={() => { setTab('assignments'); open() }}>Assignments</button>
      <button className="secondary-button" aria-pressed={tab === 'templates'} disabled={save.isPending} onClick={() => { setTab('templates'); open() }}>Templates and schedules</button>
    </div>
    <ErrorNotice error={save.error} />
    {message && <p role="status">{message}</p>}
    {editor && <TaskEditor key={`${editor.type}:${editor.item?.id ?? ''}`} editor={editor} shopId={shopId} pending={save.isPending} close={() => open()} submit={save.mutate} />}
    {tab === 'assignments' ? <article className="panel data-panel">
      <div className="form-body"><div className="settings-grid">
        <label>Search assignments<input type="search" value={search} maxLength={160} onChange={(event) => { setSearch(event.currentTarget.value); setPage(1) }} /></label>
        <label>Status<select value={status} onChange={(event) => { setStatus(event.currentTarget.value); setPage(1) }}><option value="">All statuses</option>{statuses.map((value) => <option value={value} key={value}>{readableStatus(value)}</option>)}</select></label>
      </div>{status !== 'AWAITING_APPROVAL' && <button className="secondary-button" onClick={() => { setStatus('AWAITING_APPROVAL'); setSearch(''); setPage(1) }}>Awaiting approval</button>}</div>
      <LoadState loading={assignments.isLoading} error={assignments.error} empty={!assignments.data?.items.length} emptyMessage="No assignments match these filters.">
        <div className="task-records">{assignments.data?.items.map((task) => <details key={task.id} className="task-record">
          <summary><strong>{task.title}</strong> <span className="status-chip">{readableStatus(task.status)}</span><small>Due {formatTime(task.scheduledEnd)} · {task.members.filter(({ status }) => status === 'COMPLETED').length}/{task.members.length} finished{task.photoRequired && <Camera size={16} aria-label="Photo evidence required" />}</small></summary>
          <div className="task-record-body"><p>Starts {formatTime(task.scheduledStart)} · Priority {task.priority} · {readableStatus(task.completionMode)}</p>{task.description && <p>{task.description}</p>}
            <TaskEvidence task={task} shopId={shopId} />
            <div className="inline-actions">
              {task.status === 'AWAITING_APPROVAL' && <button className="primary-button compact" onClick={() => open({ type: 'approve', item: task })}>Review</button>}
              {['SCHEDULED', 'AVAILABLE', 'OVERDUE'].includes(task.status) && !task.actualStart && !task.photoEvidence.length && <button className="secondary-button" onClick={() => open({ type: 'assignment', item: task })}>Edit</button>}
              <button className="secondary-button" onClick={() => open({ type: 'duplicate', item: task })}>Duplicate</button>
              {!['COMPLETED', 'REJECTED', 'CANCELLED'].includes(task.status) && <button className="secondary-button" onClick={() => open({ type: 'cancel', item: task })}>Cancel assignment</button>}
            </div>
          </div>
        </details>)}</div>
      </LoadState>
      <Pagination page={page} pages={assignments.data?.pages ?? 0} onPage={setPage} />
    </article> : <article className="panel data-panel">
      <label><input type="checkbox" checked={archived} onChange={(event) => { setArchived(event.currentTarget.checked); open() }} /> Show archived templates</label>
      <LoadState loading={templates.isLoading} error={templates.error} empty={!templates.data?.length} emptyMessage={archived ? 'No archived templates.' : 'No task templates yet.'}>
        <div className="task-records">{templates.data?.map((template) => <details className="task-record" key={template.id}>
          <summary><strong>{template.title}</strong> <span className="status-chip">{template.recurrence === 'NONE' ? 'Once' : readableStatus(template.recurrence)}</span><small>{template.schedules.filter(({ active }) => active).length} active schedules</small></summary>
          <div className="task-record-body">{template.description && <p>{template.description}</p>}
            {!!template.checklists.length && <ul>{template.checklists.map((item) => <li key={item.id}>{item.label}{item.isRequired ? ' (required)' : ''}</li>)}</ul>}
            {template.schedules.map((schedule) => <div className="task-schedule" key={schedule.id}>
              <div><strong>First occurrence {formatTime(schedule.startsAt)}</strong><span>{schedule.active && schedule.nextOccurrenceAt ? `Next ${formatTime(schedule.nextOccurrenceAt)}` : 'Inactive'} · {schedule.memberIds?.length ?? 0} assigned</span></div>
              {template.active && schedule.active && <button className="secondary-button" onClick={() => open({ type: 'stop', item: template, schedule })}>Stop</button>}
            </div>)}
            <div className="inline-actions">{template.active ? <>
              <button className="primary-button compact" onClick={() => open({ type: 'schedule', item: template })}>Schedule</button>
              <button className="secondary-button" onClick={() => open({ type: 'template', item: template })}>Edit template</button>
              <button className="secondary-button" onClick={() => open({ type: 'archive', item: template })}>Archive</button>
            </> : <button className="secondary-button" disabled={save.isPending} onClick={() => save.mutate({ path: `/templates/${template.id}/restore`, message: 'Template restored.' })}>Restore template</button>}</div>
          </div>
        </details>)}</div>
      </LoadState>
    </article>}
  </div>
}
