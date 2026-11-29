import { useEffect, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { ErrorNotice, LoadState, PageHeader } from '../components/Operations'
import { apiClient, getApiUrl } from '../services/apiClient'

type Entity = { id: string; title: string; columns: string[]; dated: boolean; branchScoped: boolean; statuses: string[] }
type RecordRow = Record<string, string | boolean | number | null> & { id: string }
type Audit = { id: string; createdAt: string; action: string; reason: string | null }
type RecordDetail = { record: RecordRow; audit: Audit[]; journal: { id: string; kind: string; date: string }[] }
type Option = { id: string; name: string }

const screens: Record<string, string> = {
  branches: '/branches', users: '/users', categories: '/menus', menu: '/menus', tables: '/tables', reservations: '/reservations',
  orders: '/orders', tickets: '/kitchen', invoices: '/invoices', payments: '/payments', refunds: '/refunds', tasks: '/tasks',
  shifts: '/employees', payroll: '/payroll', ingredients: '/inventory', movements: '/inventory',
  suppliers: '/suppliers', purchases: '/purchases', expenses: '/expenses', journals: '/financial-overview',
}
const primaryFields: Record<string, string[]> = {
  branches: ['name', 'code', 'active'], users: ['fullName', 'email', 'status'], categories: ['name', 'active'], menu: ['name', 'price', 'soldOut'],
  tables: ['number', 'name', 'status'], reservations: ['customerName', 'reservedAt', 'status'], orders: ['orderNumber', 'total', 'status'],
  tickets: ['orderId', 'revisionNumber', 'status'], invoices: ['invoiceNumber', 'total', 'createdAt'], payments: ['methodCode', 'amount', 'status'],
  refunds: ['paymentId', 'amount', 'status'], tasks: ['title', 'scheduledStart', 'status'], shifts: ['name', 'startsAt', 'endsAt'],
  payroll: ['periodEnd', 'netPay', 'status'], ingredients: ['name', 'quantity', 'stockValue'], movements: ['type', 'quantity', 'balanceAfter'],
  suppliers: ['name', 'code', 'active'], purchases: ['purchaseNumber', 'total', 'status'], expenses: ['category', 'amount', 'status'],
  preparation: ['menuItemId', 'planned', 'actual'], remaining: ['menuItemId', 'actual', 'discrepancy'], journals: ['kind', 'sourceId', 'date'],
}

const titleOf = (field: string) => field.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^./, (letter) => letter.toUpperCase())
function display(value: RecordRow[string]) {
  if (value === null || value === undefined) return '—'
  if (typeof value === 'boolean') return value ? 'Yes' : 'No'
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(value)) return new Date(value).toLocaleString()
  return String(value)
}

function Detail({ entity, id, onOpenBranch }: { entity: Entity; id: string; onOpenBranch: (shopId: string, url: string) => void }) {
  const query = useQuery({ queryKey: ['explorer-detail', entity.id, id], queryFn: () => apiClient<RecordDetail>(`/api/admin/explorer/${entity.id}/${id}`) })
  const record = query.data?.record
  const screen = screens[entity.id]
  const shopId = entity.id === 'branches' ? id : typeof record?.shopId === 'string' ? record.shopId : ''
  return <LoadState loading={query.isLoading} error={query.error} empty={!record} emptyMessage="Record not available.">
    {record && <>
      {screen && (shopId
        ? <button className="secondary-button" onClick={() => onOpenBranch(shopId, screen)}>Open management workspace</button>
        : <Link className="secondary-button" to={screen}>Open management workspace</Link>)}
      <dl className="explorer-fields">{entity.columns.map((column) => <div key={column}><dt>{titleOf(column)}</dt><dd>{display(record[column])}</dd></div>)}</dl>
      {query.data?.journal.map((journal) => <p key={journal.id}>Journal · {journal.kind.replaceAll('_', ' ')} · {new Date(journal.date).toLocaleString()}</p>)}
      {query.data?.audit.map((row) => <p key={row.id}>History · {row.action.replaceAll('_', ' ')} · {new Date(row.createdAt).toLocaleString()} {row.reason}</p>)}
    </>}
  </LoadState>
}

const blank = { q: '', branchId: '', status: '', start: '', end: '', sort: '', order: 'desc' }
export function ExplorerPage({ onOpenBranch }: { onOpenBranch: (shopId: string, url: string) => void }) {
  const [entity, setEntity] = useState('orders')
  const [filter, setFilter] = useState(blank)
  const [page, setPage] = useState(1)
  const [open, setOpen] = useState('')
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => { input.current?.focus() }, [])
  const types = useQuery({ queryKey: ['explorer-types'], queryFn: () => apiClient<Entity[]>('/api/admin/explorer') })
  const branches = useQuery({ queryKey: ['admin-branch-options'], queryFn: () => apiClient<{ items: Option[] }>('/api/admin/branches?limit=100') })
  const config = types.data?.find((row) => row.id === entity)
  const valid = !filter.start || !filter.end || filter.start <= filter.end
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(filter)) {
    if (!value) continue
    if (key === 'start' || key === 'end') params.set(key, new Date(`${value}T${key === 'start' ? '00:00:00' : '23:59:59.999'}`).toISOString())
    else params.set(key, value)
  }
  const query = useQuery({
    queryKey: ['explorer-results', entity, filter, page], enabled: valid,
    queryFn: () => apiClient<{ items: RecordRow[]; total: number; limit: number }>(`/api/admin/explorer/${entity}?${params}&page=${page}`),
  })
  return <>
    <PageHeader title="Data Explorer" subtitle="Search restaurant records and inspect their linked activity." />
    <ErrorNotice error={types.error || branches.error} />
    <section className="panel finance-note">
      <label>Record type<select aria-label="Record type" value={entity} onChange={(event) => {
        setEntity(event.target.value); setFilter(blank); setPage(1); setOpen('')
      }}>{(types.data ?? [{ id: 'orders', title: 'Orders' }]).map((type) => <option key={type.id} value={type.id}>{type.title}</option>)}</select></label>
      <form className="form-body" key={entity} onSubmit={(event) => {
        event.preventDefault(); setFilter({ ...blank, ...Object.fromEntries(new FormData(event.currentTarget)) }); setPage(1); setOpen('')
      }}>
        <div className="settings-grid"><label>Search records<input name="q" ref={input} id="restaurant-global-search" maxLength={191} /></label>
          {config?.branchScoped && <label>Branch<select name="branchId"><option value="">All branches</option>{branches.data?.items.map((shop) => <option key={shop.id} value={shop.id}>{shop.name}</option>)}</select></label>}
          {!!config?.statuses.length && <label>Status<select name="status"><option value="">Any status</option>{config.statuses.map((status) => <option key={status}>{status}</option>)}</select></label>}
          {config?.dated && <><label>Start date<input type="date" name="start" /></label><label>End date<input type="date" name="end" /></label></>}
          <label>Sort by<select name="sort"><option value="">Default</option>{config?.columns.map((column) => <option key={column} value={column}>{titleOf(column)}</option>)}</select></label>
          <label>Sort direction<select name="order"><option value="desc">Descending</option><option value="asc">Ascending</option></select></label>
        </div>
        <div className="inline-actions"><button className="primary-button compact">Apply filters</button>
          {valid && <a className="secondary-button" href={`${getApiUrl()}/api/admin/explorer/${entity}/export.csv?${params}`}>Export records CSV</a>}</div>
      </form>
      {!valid && <p role="alert">Choose an end date on or after the start date.</p>}
      {valid && <LoadState loading={query.isLoading || types.isLoading} error={query.error} empty={!query.data?.items.length} emptyMessage="No records match the filters.">
        <p>{query.data?.total} matching records</p>
        {query.data?.items.map((item) => <details className="journal-entry" key={item.id} open={open === item.id} onToggle={(event) => {
          if (event.currentTarget.open) setOpen(item.id)
          else setOpen((current) => current === item.id ? '' : current)
        }}>
          <summary>{(primaryFields[entity] ?? ['id']).map((key) => display(item[key])).join(' · ')}</summary>
          {open === item.id && config && <Detail entity={config} id={item.id} onOpenBranch={onOpenBranch} />}
        </details>)}
        {!!query.data && query.data.total > query.data.limit && <div className="inline-actions"><button className="secondary-button" disabled={page === 1} onClick={() => { setPage(page - 1); setOpen('') }}>Previous records</button><span>Page {page}</span><button className="secondary-button" disabled={page * query.data.limit >= query.data.total} onClick={() => { setPage(page + 1); setOpen('') }}>Next records</button></div>}
      </LoadState>}
    </section>
  </>
}
