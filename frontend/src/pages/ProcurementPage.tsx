import { useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ErrorNotice, LoadState, PageHeader } from '../components/Operations'
import { apiClient, post } from '../services/apiClient'

type Branch = { id: string; name: string; active: boolean }
type Supplier = { id: string; code: string; name: string; active: boolean; contactName?: string; email?: string; phone?: string; address?: string }
type PurchaseLine = { inventoryItemId: string; name: string; quantity: string; unit: string; unitPrice: string }
type RecordRow = {
  id: string; shopId?: string; purchaseNumber?: string; expenseNumber?: string; supplier?: Supplier; category?: string;
  status: string; paymentStatus: string; total?: string; amount?: string; purchaseDate?: string; expenseDate?: string
  items?: (PurchaseLine & { id: string; lineTotal: string })[]
  settlements?: { id: string; amount: string; recordedAt: string; method: string }[]
}
type Ingredient = { id: string; name: string; unit: string }
type List<T> = { items: T[]; pagination: { pages: number } }

const stringValue = (form: FormData, name: string) => String(form.get(name) ?? '').trim()
const localToday = () => {
  const now = new Date()
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
}
const blankLine: PurchaseLine = { inventoryItemId: '', name: '', quantity: '', unit: '', unitPrice: '' }

function SettlementForm({ kind, row, onSaved }: { kind: 'Purchases' | 'Expenses'; row: RecordRow; onSaved: () => Promise<void> }) {
  const key = useRef<{ serialized: string; key: string } | null>(null)
  const mutation = useMutation({
    mutationFn: (form: FormData) => {
      const method = stringValue(form, 'method')
      const fields = { method, reference: stringValue(form, 'reference') || undefined, reason: stringValue(form, 'reason') }
      if (kind === 'Expenses') return post(`/api/admin/expenses/${row.id}/settle`, fields)
      const body = { ...fields, amount: stringValue(form, 'amount') }
      const serialized = JSON.stringify(body)
      if (key.current?.serialized !== serialized) key.current = { serialized, key: crypto.randomUUID() }
      return post(`/api/admin/purchases/${row.id}/settlements`, body, key.current.key)
    },
    onSuccess: async () => { key.current = null; await onSaved() },
  })
  return <form className="form-body" onSubmit={(event) => { event.preventDefault(); mutation.mutate(new FormData(event.currentTarget)) }}>
    <ErrorNotice error={mutation.error} />
    {kind === 'Purchases' && <label>Payment amount<input required name="amount" inputMode="decimal" /></label>}
    <label>Method<select name="method">{['CASH', 'UPI', 'CARD', 'OTHER'].map((value) => <option key={value}>{value}</option>)}</select></label>
    <label>Payment reference<input name="reference" maxLength={191} /></label>
    <label>Payment reason<input required name="reason" minLength={5} maxLength={500} /></label>
    <button className="primary-button compact" disabled={mutation.isPending}>Record manual payment</button>
    {mutation.isSuccess && <p role="status">Payment recorded.</p>}
  </form>
}

function SuppliersPage() {
  const qc = useQueryClient()
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(1)
  const [edit, setEdit] = useState<Supplier | 'new' | null>(null)
  const query = useQuery({ queryKey: ['suppliers', page, search], queryFn: () => apiClient<List<Supplier>>(`/api/admin/suppliers?page=${page}&search=${encodeURIComponent(search)}`) })
  const refresh = () => qc.invalidateQueries({ queryKey: ['suppliers'] })
  const save = useMutation({ mutationFn: (form: FormData) => {
    const body = Object.fromEntries(form)
    return edit && edit !== 'new'
      ? apiClient(`/api/admin/suppliers/${edit.id}`, { method: 'PATCH', body: JSON.stringify(body) })
      : post('/api/admin/suppliers', body)
  }, onSuccess: async () => { setEdit(null); await refresh() } })
  const archive = useMutation({
    mutationFn: ({ supplier, reason }: { supplier: Supplier; reason: string }) => post(`/api/admin/suppliers/${supplier.id}/archive`, { active: !supplier.active, reason }),
    onSuccess: refresh,
  })
  const supplier = edit === 'new' ? null : edit
  return <>
    <PageHeader title="Suppliers" subtitle="Vendor details, access and purchase history" action={<button className="primary-button compact" onClick={() => setEdit('new')}>Add supplier</button>} />
    <ErrorNotice error={save.error || archive.error} />
    {edit && <form className="panel finance-note form-body" key={supplier?.id ?? 'new'} onSubmit={(event) => { event.preventDefault(); save.mutate(new FormData(event.currentTarget)) }}>
      {([['code', 'Supplier code', 30], ['name', 'Supplier name', 160], ['contactName', 'Contact name', 100], ['email', 'Email', 160], ['phone', 'Phone', 30], ['address', 'Address', 300]] as const).map(([name, label, maxLength]) =>
        <label key={name}>{label}<input name={name} type={name === 'email' ? 'email' : 'text'} maxLength={maxLength} required={name === 'code' || name === 'name'} defaultValue={supplier?.[name] ?? ''} /></label>)}
      <label>Reason<input name="reason" maxLength={500} required={Boolean(supplier)} /></label>
      <div className="inline-actions"><button className="primary-button compact" disabled={save.isPending}>Save supplier</button><button type="button" className="secondary-button" onClick={() => setEdit(null)}>Cancel</button></div>
    </form>}
    <section className="panel finance-note">
      <label>Search suppliers<input value={search} onChange={(event) => { setSearch(event.target.value); setPage(1) }} /></label>
      <LoadState loading={query.isLoading} error={query.error} empty={!query.data?.items.length} emptyMessage="No suppliers found.">
        {query.data?.items.map((row) => <article className="journal-entry" key={row.id}>
          <h3>{row.name}</h3><p>{row.code} · {row.active ? 'Active' : 'Archived'}{row.phone ? ` · ${row.phone}` : ''}</p>
          <button className="secondary-button" onClick={() => setEdit(row)}>Edit supplier</button>
          <details><summary>{row.active ? 'Archive supplier' : 'Restore supplier'}</summary>
            <form className="form-body" onSubmit={(event) => { event.preventDefault(); archive.mutate({ supplier: row, reason: stringValue(new FormData(event.currentTarget), 'reason') }) }}>
              <label>Reason<input required name="reason" minLength={3} maxLength={500} /></label>
              <button className="secondary-button" disabled={archive.isPending}>{row.active ? 'Confirm archive' : 'Confirm restore'}</button>
            </form>
          </details>
        </article>)}
        <PageButtons page={page} pages={query.data?.pagination.pages ?? 1} onChange={setPage} />
      </LoadState>
    </section>
  </>
}

function PageButtons({ page, pages, onChange }: { page: number; pages: number; onChange: (page: number) => void }) {
  return pages > 1 && <div className="inline-actions">
    <button className="secondary-button" disabled={page === 1} onClick={() => onChange(page - 1)}>Previous</button>
    <span>Page {page} of {pages}</span>
    <button className="secondary-button" disabled={page >= pages} onClick={() => onChange(page + 1)}>Next</button>
  </div>
}

function PurchaseLines({ lines, setLines, ingredients }: { lines: (PurchaseLine & { key: string })[]; setLines: (items: (PurchaseLine & { key: string })[]) => void; ingredients: Ingredient[] }) {
  function update(index: number, value: Partial<PurchaseLine>) {
    setLines(lines.map((line, i) => i === index ? { ...line, ...value } : line))
  }
  return <>
    {lines.map((row, index) => <fieldset className="settings-grid" key={row.key}><legend>Purchase line {index + 1}</legend>
      <label>Linked ingredient<select aria-label="Linked ingredient" value={row.inventoryItemId} onChange={(event) => {
        const item = ingredients.find((ingredient) => ingredient.id === event.target.value)
        update(index, { inventoryItemId: item?.id ?? '', name: item?.name ?? row.name, unit: item?.unit ?? row.unit })
      }}><option value="">Unallocated purchase item</option>{ingredients.map(({ id, name, unit }) => <option key={id} value={id}>{name} ({unit})</option>)}</select></label>
      {(['name', 'quantity', 'unit', 'unitPrice'] as const).map((field) => <label key={field}>{field === 'unitPrice' ? 'Unit price' : field[0].toUpperCase() + field.slice(1)}
        <input required maxLength={160} inputMode={field === 'unitPrice' || field === 'quantity' ? 'decimal' : 'text'} value={row[field]} onChange={(event) => update(index, { [field]: event.target.value })} /></label>)}
      <button type="button" className="secondary-button" disabled={lines.length === 1} onClick={() => setLines(lines.filter((_, i) => i !== index))}>Remove line {index + 1}</button>
    </fieldset>)}
    <button type="button" className="secondary-button" disabled={lines.length >= 500} onClick={() => setLines([...lines, { ...blankLine, key: crypto.randomUUID() }])}>Add purchase line</button>
  </>
}

function RecordsPage({ kind }: { kind: 'Purchases' | 'Expenses' }) {
  const isPurchase = kind === 'Purchases'
  const endpoint = isPurchase ? 'purchases' : 'expenses'
  const qc = useQueryClient()
  const [formBranch, setFormBranch] = useState('')
  const [filter, setFilter] = useState('')
  const [page, setPage] = useState(1)
  const [lines, setLines] = useState<(PurchaseLine & { key: string })[]>([{ ...blankLine, key: crypto.randomUUID() }])
  const [formKey, setFormKey] = useState(0)
  const purchaseRequestKey = useRef<{ serialized: string; key: string } | null>(null)
  const [balancePage, setBalancePage] = useState(1)
  const branches = useQuery({ queryKey: ['admin-branch-options'], queryFn: () => apiClient<List<Branch>>('/api/admin/branches?limit=100') })
  const suppliers = useQuery({ queryKey: ['suppliers', 'purchase-options'], enabled: isPurchase, queryFn: () => apiClient<List<Supplier>>('/api/admin/suppliers?limit=100') })
  const ingredients = useQuery({ queryKey: ['inventory-accounting', formBranch], enabled: Boolean(isPurchase && formBranch), queryFn: () => apiClient<Ingredient[]>(`/api/inventory/${formBranch}`) })
  const listing = useQuery({ queryKey: ['procurement-records', endpoint, filter, page], queryFn: () => apiClient<List<RecordRow>>(`/api/admin/${endpoint}?page=${page}&branchId=${encodeURIComponent(filter)}`) })
  const balances = useQuery({
    queryKey: ['supplier-balances', filter, balancePage], enabled: isPurchase,
    queryFn: () => apiClient<{ items: { id: string; name: string; shopId: string; outstanding: string; unknown: number }[]; limit: number }>(`/api/admin/finance/supplier-balances?branchIds=${encodeURIComponent(filter)}&page=${balancePage}`),
  })
  const refresh = () => qc.invalidateQueries({ predicate: ({ queryKey }) => ['supplier-balances', 'procurement-records', 'admin-dashboard'].includes(String(queryKey[0])) || String(queryKey[0]).startsWith('accounting-') })
  const create = useMutation({ mutationFn: (form: FormData) => {
    const data = { shopId: formBranch || undefined, paymentStatus: stringValue(form, 'paymentStatus') }
    const date = new Date(`${stringValue(form, 'date')}T00:00:00`).toISOString()
    const payload = isPurchase ? {
      ...data, supplierId: stringValue(form, 'supplierId'), purchaseDate: date, supplierInvoice: stringValue(form, 'supplierInvoice') || undefined,
      discount: stringValue(form, 'discount'), tax: stringValue(form, 'tax'), transportCost: stringValue(form, 'transportCost'),
      items: lines.map(({ key: _key, inventoryItemId, ...line }) => ({ ...line, inventoryItemId: inventoryItemId || undefined })),
    } : { ...data, expenseDate: date, category: stringValue(form, 'category'), amount: stringValue(form, 'amount'), vendorName: stringValue(form, 'vendorName') || undefined }
    if (!isPurchase) return post(`/api/admin/${endpoint}`, payload)
    const serialized = JSON.stringify(payload)
    if (purchaseRequestKey.current?.serialized !== serialized) purchaseRequestKey.current = { serialized, key: crypto.randomUUID() }
    return post(`/api/admin/${endpoint}`, payload, purchaseRequestKey.current.key)
  }, onSuccess: async () => { purchaseRequestKey.current = null; setLines([{ ...blankLine, key: crypto.randomUUID() }]); setFormKey((value) => value + 1); await refresh() } })
  const review = useMutation({
    mutationFn: ({ id, action, reason }: { id: string; action: string; reason: string }) => post(`/api/admin/${endpoint}/${id}/${action}`, { reason }),
    onSuccess: refresh,
  })
  const branchName = (id?: string) => branches.data?.items.find((item) => item.id === id)?.name ?? 'Organization'
  return <>
    <PageHeader title={kind} subtitle={isPurchase ? 'Record supplier deliveries and trace inventory value and balances.' : 'Record and approve operating expenses.'} />
    <ErrorNotice error={branches.error || suppliers.error || ingredients.error || create.error || review.error} />
    {create.isSuccess && <p role="status">{isPurchase ? 'Purchase created for review.' : 'Expense created for review.'}</p>}
    <details className="panel finance-note"><summary>{isPurchase ? 'Create purchase' : 'Create expense'}</summary>
      <form key={formKey} className="form-body" onSubmit={(event) => { event.preventDefault(); create.mutate(new FormData(event.currentTarget)) }}>
        <label>Branch<select aria-label="Record branch" required={isPurchase} value={formBranch} onChange={(event) => { setFormBranch(event.target.value); setLines([{ ...blankLine, key: crypto.randomUUID() }]) }}>
          <option value="">{isPurchase ? 'Choose branch' : 'Organization'}</option>{branches.data?.items.filter((shop) => shop.active).map((shop) => <option value={shop.id} key={shop.id}>{shop.name}</option>)}</select></label>
        <label>Record date<input type="date" name="date" required defaultValue={localToday()} /></label>
        <label>Payment status<select name="paymentStatus"><option value="UNPAID">Unpaid</option><option value="PAID">Already paid on record date</option></select></label>
        {isPurchase ? <>
          <label>Supplier<select aria-label="Supplier" required name="supplierId"><option value="">Choose supplier</option>{suppliers.data?.items.filter(({ active }) => active).map((supplier) => <option key={supplier.id} value={supplier.id}>{supplier.name}</option>)}</select></label>
          <label>Supplier invoice<input name="supplierInvoice" maxLength={100} /></label>
          <div className="settings-grid">{([['discount', 'Discount'], ['tax', 'Nonrecoverable tax'], ['transportCost', 'Transport']] as const).map(([field, label]) => <label key={field}>{label}<input required name={field} defaultValue="0" inputMode="decimal" /></label>)}</div>
          <PurchaseLines lines={lines} setLines={setLines} ingredients={ingredients.data ?? []} />
        </> : <>
          <label>Expense category<input required name="category" minLength={2} maxLength={80} /></label>
          <label>Amount<input required name="amount" inputMode="decimal" /></label>
          <label>Payee<input name="vendorName" maxLength={160} /></label>
        </>}
        <button className="primary-button compact" disabled={create.isPending}>{isPurchase ? 'Save purchase' : 'Save expense'}</button>
      </form>
    </details>
    <section className="panel finance-note">
      <label>Filter by branch<select value={filter} onChange={(event) => { setFilter(event.target.value); setPage(1); setBalancePage(1) }}><option value="">All branches</option>
        {branches.data?.items.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}</select></label>
      {isPurchase && <details className="journal-entry"><summary>Supplier balances</summary>
        <LoadState loading={balances.isLoading} error={balances.error} empty={!balances.data?.items.length} emptyMessage="No outstanding supplier balances.">
          {balances.data?.items.map((row) => <p key={`${row.id}:${row.shopId}`}>{row.name} · {branchName(row.shopId)} · Outstanding {row.outstanding}{row.unknown > 0 && ` · ${row.unknown} unknown historical balances`}</p>)}
          <div className="inline-actions">{balancePage > 1 && <button className="secondary-button" onClick={() => setBalancePage(balancePage - 1)}>Previous balances</button>}{balances.data?.items.length === balances.data?.limit && <button className="secondary-button" onClick={() => setBalancePage(balancePage + 1)}>Next balances</button>}</div>
        </LoadState>
      </details>}
      <LoadState loading={listing.isLoading} error={listing.error} empty={!listing.data?.items.length} emptyMessage="No records match the filter.">
        {listing.data?.items.map((row) => <details className="journal-entry" key={row.id}>
          <summary>{row.supplier?.name || row.category} · {row.total ?? row.amount} · {row.status} · {row.paymentStatus}</summary>
          <p>{row.purchaseNumber ?? row.expenseNumber} · {branchName(row.shopId)} · {new Date(row.purchaseDate ?? row.expenseDate ?? '').toLocaleDateString()}</p>
          {row.items?.map((item) => <p key={item.id}>{item.name} · {item.quantity} {item.unit} × {item.unitPrice} = {item.lineTotal}</p>)}
          {row.settlements?.map((item) => <p key={item.id}>Paid {item.amount} by {item.method} on {new Date(item.recordedAt).toLocaleDateString()}</p>)}
          {row.status === 'PENDING' && <form className="form-body" onSubmit={(event) => {
            event.preventDefault()
            const form = new FormData(event.currentTarget, (event.nativeEvent as SubmitEvent).submitter)
            review.mutate({ id: row.id, action: stringValue(form, 'action') || 'approve', reason: stringValue(form, 'reason') })
          }}>
            <label>Review reason<input required name="reason" minLength={3} maxLength={500} /></label>
            <div className="inline-actions"><button className="primary-button compact" name="action" value="approve" disabled={review.isPending}>{isPurchase ? 'Approve and receive' : 'Approve expense'}</button>
              {isPurchase && <button className="secondary-button" name="action" value="reject" disabled={review.isPending}>Reject purchase</button>}</div>
          </form>}
          {row.status === 'APPROVED' && (row.paymentStatus === 'UNPAID' || (isPurchase && row.paymentStatus === 'PARTIAL')) && <SettlementForm row={row} kind={kind} onSaved={refresh}/>}
        </details>)}
        <PageButtons page={page} pages={listing.data?.pagination.pages ?? 1} onChange={setPage} />
      </LoadState>
    </section>
  </>
}

export function ProcurementPage({ page }: { page: string }) {
  return page === 'Suppliers' ? <SuppliersPage /> : <RecordsPage key={page} kind={page === 'Purchases' ? 'Purchases' : 'Expenses'} />
}
