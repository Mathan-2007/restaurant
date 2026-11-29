import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { apiClient, getApiUrl, post } from '../services/apiClient'
import { ErrorNotice, LoadState, PageHeader } from '../components/Operations'

type AuditEntry = {
  id: string; action: string; module: string; result: string; requestId?: string; createdAt: string
  resourceType: string; resourceId: string; reason?: string; beforeJson: unknown; afterJson: unknown
  actor?: { id: string; fullName: string }; shop?: { id: string; name: string }
}
type Page = { items: AuditEntry[]; pagination: { total: number; pages: number } }

function flatten(value: unknown, result = new Map<string, unknown>(), key = '') {
  if (value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length) {
    for (const [name, item] of Object.entries(value)) flatten(item, result, key ? `${key}.${name}` : name)
  } else if (key || value !== null && value !== undefined) result.set(key || 'Value', value)
  return result
}

function AuditRecord({ entry, openHistory }: { entry: AuditEntry; openHistory: (entry: AuditEntry) => void }) {
  const [open, setOpen] = useState(false)
  const client = useQueryClient()
  const notes = useQuery({
    queryKey: ['audit-notes', entry.id], enabled: open,
    queryFn: () => apiClient<AuditEntry[]>(`/api/admin/audit-logs/${entry.id}/notes?limit=100`),
  })
  const add = useMutation({
    mutationFn: (note: string) => post(`/api/admin/audit-logs/${entry.id}/notes`, { note }),
    onSuccess: () => Promise.all([client.invalidateQueries({ queryKey: ['audit-notes', entry.id] }), client.invalidateQueries({ queryKey: ['audit-events'] })]),
  })
  const before = flatten(entry.beforeJson)
  const after = flatten(entry.afterJson)
  const fields = [...new Set([...before.keys(), ...after.keys()])].filter((key) => JSON.stringify(before.get(key)) !== JSON.stringify(after.get(key)))
  const display = (value: unknown) => value === undefined ? '—' : typeof value === 'string' ? value : JSON.stringify(value)
  return <details className="journal-entry" open={open} onToggle={(event) => setOpen(event.currentTarget.open)}>
    <summary>{entry.action.replaceAll('_', ' ')} · {entry.actor?.fullName ?? 'System'} · {new Date(entry.createdAt).toLocaleString()}</summary>
    <p>{entry.module} · {entry.shop?.name ?? 'Organization'} · {entry.result}</p>
    <p>{entry.resourceType} · {entry.resourceId}{entry.requestId && ` · Request ${entry.requestId}`}</p>
    {entry.reason && <p>Reason: {entry.reason}</p>}
    {entry.resourceId !== '[redacted]' && <button className="secondary-button" onClick={() => openHistory(entry)}>Show record history</button>}
    {fields.length > 0 && <table><caption>Field changes</caption><thead><tr><th scope="col">Field</th><th scope="col">Before</th><th scope="col">After</th></tr></thead><tbody>
      {fields.map((field) => <tr key={field}><th scope="row">{field}</th><td>{display(before.get(field))}</td><td>{display(after.get(field))}</td></tr>)}
    </tbody></table>}
    <LoadState loading={notes.isLoading} error={notes.error} empty={false} emptyMessage="">
      {notes.data?.map((note) => <p key={note.id}>{note.actor?.fullName ?? 'System'} · {note.reason} · {new Date(note.createdAt).toLocaleString()}</p>)}
    </LoadState>
    <form className="form-body" key={add.data?.id} onSubmit={(event) => { event.preventDefault(); add.mutate(String(new FormData(event.currentTarget).get('note'))) }}>
      <ErrorNotice error={add.error} />
      <label>Administrative note<textarea name="note" required minLength={5} maxLength={500} /></label>
      <button className="secondary-button" disabled={add.isPending}>Append note</button>
    </form>
  </details>
}

const blank = { branchId: '', actorId: '', actorRole: '', module: '', action: '', start: '', end: '', resourceType: '', resourceId: '' }

export function AuditPage() {
  const [filters, setFilters] = useState(blank)
  const [page, setPage] = useState(1)
  const [actorSearch, setActorSearch] = useState('')
  const [resource, setResource] = useState<{ resourceType: string; resourceId: string } | null>(null)
  const branches = useQuery({ queryKey: ['admin-branch-options'], queryFn: () => apiClient<{ items: { id: string; name: string }[] }>('/api/admin/branches?limit=100') })
  const actors = useQuery({ queryKey: ['audit-actors', actorSearch], queryFn: () => apiClient<{ items: { id: string; fullName: string }[] }>(`/api/admin/users?search=${encodeURIComponent(actorSearch)}&limit=30`) })
  const valid = !filters.start || !filters.end || filters.start <= filters.end
  const params = new URLSearchParams()
  for (const [name, value] of Object.entries(filters)) {
    if (!value) continue
    if (name === 'start' || name === 'end') params.set(name, new Date(`${value}T${name === 'start' ? '00:00:00' : '23:59:59.999'}`).toISOString())
    else params.set(name, value)
  }
  const query = useQuery({ queryKey: ['audit-events', filters, page], enabled: valid, queryFn: () => apiClient<Page>(`/api/admin/audit-logs?${params}&page=${page}`) })
  return <>
    <PageHeader title="Audit Logs" subtitle="Filter records, compare field changes and append notes to original evidence." />
    <ErrorNotice error={branches.error || actors.error} />
    <form className="panel finance-note form-body" key={resource?.resourceId ?? 'filters'} onSubmit={(event) => {
      event.preventDefault()
      setFilters({ ...blank, ...Object.fromEntries(new FormData(event.currentTarget)) })
      setPage(1)
    }}>
      <div className="settings-grid">
        <label>Audit branch<select name="branchId"><option value="">All branches</option>{branches.data?.items.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}</select></label>
        <label>Find actor<input value={actorSearch} onChange={(event) => setActorSearch(event.target.value)} /></label>
        <label>Actor<select name="actorId"><option value="">All actors</option>{actors.data?.items.map(({ id, fullName }) => <option key={id} value={id}>{fullName}</option>)}</select></label>
        <label>Current actor role<select name="actorRole"><option value="">All roles</option>{['ADMIN', 'MANAGER', 'CASHIER', 'WAITER', 'KITCHEN_STAFF'].map((role) => <option key={role}>{role}</option>)}</select></label>
        <label>Module<input name="module" maxLength={80} defaultValue={filters.module} /></label>
        <label>Action<input name="action" maxLength={191} defaultValue={filters.action} /></label>
        <label>Start date<input type="date" name="start" defaultValue={filters.start} /></label>
        <label>End date<input type="date" name="end" defaultValue={filters.end} /></label>
        <label>Resource type<input name="resourceType" maxLength={80} defaultValue={resource?.resourceType ?? filters.resourceType} /></label>
        <label>Resource ID<input name="resourceId" maxLength={191} defaultValue={resource?.resourceId ?? filters.resourceId} /></label>
      </div>
      <div className="inline-actions"><button className="primary-button compact">Apply filters</button>
        {valid && <a className="secondary-button" href={`${getApiUrl()}/api/admin/audit-logs.csv?${params}`}>Export selected audit records</a>}</div>
    </form>
    {!valid && <p role="alert">Choose an end date on or after the start date.</p>}
    {valid && <section className="panel finance-note">
      <LoadState loading={query.isLoading} error={query.error} empty={!query.data?.items.length} emptyMessage="No audit records match the filters.">
        {query.data?.items.map((entry) => <AuditRecord key={entry.id} entry={entry} openHistory={({ resourceType, resourceId }) => {
          setResource({ resourceType, resourceId })
          setFilters({ ...blank, resourceType, resourceId })
          setPage(1)
        }} />)}
        {(query.data?.pagination.pages ?? 0) > 1 && <div className="inline-actions">
          <button className="secondary-button" disabled={page === 1} onClick={() => setPage(page - 1)}>Previous audit records</button>
          <span>Page {page} of {query.data?.pagination.pages}</span>
          <button className="secondary-button" disabled={page >= (query.data?.pagination.pages ?? 1)} onClick={() => setPage(page + 1)}>Next audit records</button>
        </div>}
      </LoadState>
    </section>}
  </>
}
