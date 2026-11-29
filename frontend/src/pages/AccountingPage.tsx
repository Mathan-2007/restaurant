import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { apiClient, getApiUrl, post } from '../services/apiClient'
import { ErrorNotice, LoadState, PageHeader } from '../components/Operations'
import { reportDates, reportRanges } from '../services/reportDates'

type Finance = {
  currency: string
  sales: { grossSales: string; returns: string; netSales: string; tax: string; knownCogs: string; cogs: string | null; grossProfit: string | null; netProfit: string | null; netLoss: string | null; margin: string | null }
  expenses: { operating: string; payroll: string; waste: string; otherUsage: string }
  cash: { receipts: string; disbursements: string; net: string }
  stock: { currentKnownValue: string; unknownItems: number }
  reconciliation: { journalDebits: string; journalCredits: string; balanced: boolean }
  coverage: { unresolvedCosts: number; legacyOrders: number; unpricedWaste: number; legacyCollections: number; legacyPayroll: number; legacyExpenses: number; legacyPurchases: number; unknownRefunds: number }
}
type Posting = { id: string; account: string; debit: string; credit: string }
type Journal = { id: string; date: string; kind: string; shopId: string | null; sourceId: string; currency: string; lines: Posting[] }
type Cost = { id: string; order: { orderNumber: string }; name: string; quantity: number; ingredientsCost: string | null; missingReason: string | null }
type BranchOption = { id: string; name: string; code: string; timezone: string }
type Contribution = { menuItemId: string; name: string; shopId: string; currency: string; units: string; grossSales: string; knownCost: string; unknown: number; grossContributionBeforeReturns: string | null }
type Page<T> = { items: T[]; total: number; page: number; limit: number }

function percentChange(current: string | null, previous: string | null) {
  if (current === null || previous === null || Number(previous) === 0) return null
  return new Intl.NumberFormat(undefined, { style: 'percent', maximumFractionDigits: 1, signDisplay: 'exceptZero' })
    .format((Number(current) - Number(previous)) / Math.abs(Number(previous)))
}

function JournalSource({ id }: { id: string }) {
  const [open, setOpen] = useState(false)
  const query = useQuery({
    queryKey: ['accounting-journal-source', id], enabled: open,
    queryFn: () => apiClient<{ record: unknown }>(`/api/admin/finance/journals/${id}/source`),
  })
  return <details onToggle={(event) => setOpen(event.currentTarget.open)}><summary>Original business record</summary>
    <LoadState loading={query.isLoading} error={query.error} empty={!query.data} emptyMessage="No source record found.">
      <pre className="journal-source">{JSON.stringify(query.data?.record, null, 2)}</pre>
    </LoadState>
  </details>
}

function CostForm({ cost, onSaved }: { cost: Cost; onSaved: () => void }) {
  const client = useQueryClient()
  const mutation = useMutation({
    mutationFn: (input: { additionalCost: string; reason: string; evidence: string }) => post(`/api/admin/finance/sale-costs/${cost.id}/correct`, input),
    onSuccess: async () => {
      onSaved()
      await client.invalidateQueries({ predicate: (query) => String(query.queryKey[0]).startsWith('accounting-') || query.queryKey[0] === 'admin-dashboard' })
    },
  })
  return <form className="form-body" onSubmit={(event) => {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    mutation.mutate({ additionalCost: String(form.get('cost')), reason: String(form.get('reason')), evidence: String(form.get('evidence')) })
  }}>
    <ErrorNotice error={mutation.error} />
    <label>Additional evidenced cost<input required name="cost" inputMode="decimal" pattern="[0-9]+(\.[0-9]{1,2})?" /></label>
    <label>Reason<input required name="reason" minLength={5} maxLength={500} /></label>
    <label>Evidence reference<input required name="evidence" minLength={3} maxLength={500} /></label>
    <button className="primary-button compact" disabled={mutation.isPending}>Record correction</button>
  </form>
}

export function AccountingPage({ title }: { title: string }) {
  const [period, setPeriod] = useState('month')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [selected, setSelected] = useState<string[]>([])
  const [comparison, setComparison] = useState(false)
  const [account, setAccount] = useState('')
  const [view, setView] = useState<'journal' | 'missing' | 'items'>('journal')
  const [page, setPage] = useState(1)
  const [editing, setEditing] = useState('')
  const valid = period !== 'custom' || Boolean(from && to && from <= to)
  const branches = useQuery({ queryKey: ['admin-branch-options'], queryFn: () => apiClient<{ items: BranchOption[] }>('/api/admin/branches?limit=100') })
  const timezone = (selected.length === 1 ? branches.data?.items.find((branch) => branch.id === selected[0])?.timezone : undefined) ?? Intl.DateTimeFormat().resolvedOptions().timeZone
  const filters = [period, from, to, selected, timezone]
  function queryString(previous = false) {
    const { start, end } = reportDates(period, from, to, new Date(), timezone)
    const previousEnd = start.getTime() - 1
    const first = previous ? new Date(previousEnd - (end.getTime() - start.getTime())) : start
    const last = previous ? new Date(previousEnd) : end
    return new URLSearchParams({ start: first.toISOString(), end: last.toISOString(), branchIds: selected.join(',') })
  }
  const summary = useQuery({ queryKey: ['accounting-summary', ...filters], enabled: valid, queryFn: () => apiClient<Finance>(`/api/admin/finance/summary?${queryString()}`) })
  const prior = useQuery({
    queryKey: ['accounting-prior', ...filters], enabled: valid && comparison && period !== 'all',
    queryFn: () => apiClient<Finance>(`/api/admin/finance/summary?${queryString(true)}`),
  })
  const journals = useQuery({
    queryKey: ['accounting-journals', ...filters, account, page],
    enabled: valid && view === 'journal',
    queryFn: () => apiClient<Page<Journal>>(`/api/admin/finance/journals?${queryString()}&page=${page}&account=${encodeURIComponent(account)}`),
  })
  const missing = useQuery({
    queryKey: ['accounting-missing', ...filters, page], enabled: valid && view === 'missing',
    queryFn: () => apiClient<Page<Cost>>(`/api/admin/finance/sale-costs?${queryString()}&unresolved=true&page=${page}`),
  })
  const items = useQuery({
    queryKey: ['accounting-item-costs', ...filters, page], enabled: valid && view === 'items',
    queryFn: () => apiClient<{ items: Contribution[]; hasMore: boolean }>(`/api/admin/finance/items?${queryString()}&page=${page}`),
  })
  const data = summary.data
  const priorData = prior.data
  const comparisonReliable = data && priorData && data.currency === priorData.currency && ![...Object.values(data.coverage), ...Object.values(priorData.coverage)].some(Boolean)
  const format = (value: string | null, currency = data?.currency ?? 'INR') => value === null ? 'Unavailable' : new Intl.NumberFormat(undefined, { style: 'currency', currency }).format(Number(value))
  const metrics = data ? [
    ['Gross sales', data.sales.grossSales, 'SALES'],
    ['Sales returns before tax', data.sales.returns, 'SALES_RETURNS'],
    ['Net sales', data.sales.netSales, ''],
    ['Net sales tax', data.sales.tax, 'SALES_TAX_PAYABLE'],
    ['Cost of goods sold', data.sales.cogs, 'COST_OF_GOODS_SOLD'],
    ['Gross profit', data.sales.grossProfit, ''],
    ['Operating expenses', data.expenses.operating, 'OPERATING_EXPENSE'],
    ['Payroll expense', data.expenses.payroll, 'PAYROLL_EXPENSE'],
    ['Waste and spoilage', data.expenses.waste, 'STOCK_WASTE'],
    ['Other ingredient use', data.expenses.otherUsage, 'STOCK_USAGE'],
    ['Net profit', data.sales.netProfit, ''],
    ['Net loss', data.sales.netLoss, ''],
    ['Cash cleared in', data.cash.receipts, 'CASH_CLEARING'],
    ['Cash cleared out', data.cash.disbursements, 'CASH_CLEARING'],
    ['Net recorded cash flow', data.cash.net, 'CASH_CLEARING'],
  ] as const : []
  const pageData = view === 'journal' ? journals.data : view === 'missing' ? missing.data : undefined
  const drill = (selectedAccount: string) => { setAccount(selectedAccount); setPage(1); setView('journal'); document.getElementById('ledger-detail')?.scrollIntoView() }
  const chart = metrics.filter(([label]) => ['Gross sales', 'Cost of goods sold', 'Gross profit', 'Operating expenses', 'Net profit', 'Net loss'].includes(label))
  const chartMax = Math.max(1, ...chart.map(([, amount]) => Math.abs(Number(amount))))
  return <>
    <PageHeader title={title} subtitle="Recognized sales, linked journal entries and inventory costs" />
    <div className="admin-toolbar">
      <label>Date range<select value={period} onChange={(event) => { setPeriod(event.target.value); setPage(1) }}>{reportRanges.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
      {period === 'custom' && <>
        <label>Start date<input type="date" value={from} onChange={(event) => { setFrom(event.target.value); setPage(1) }} /></label>
        <label>End date<input type="date" min={from || undefined} value={to} onChange={(event) => { setTo(event.target.value); setPage(1) }} /></label>
      </>}
      <details><summary>{selected.length ? `${selected.length} branches selected` : 'All branches'}</summary>
        <ErrorNotice error={branches.error} />
        {branches.data?.items.map((branch) => <label key={branch.id}><input type="checkbox" checked={selected.includes(branch.id)} onChange={(event) => {
          setSelected((current) => event.target.checked ? [...current, branch.id] : current.filter((id) => id !== branch.id)); setPage(1)
        }} /> {branch.code} · {branch.name}</label>)}
      </details>
      {valid && <a className="secondary-button" href={`${getApiUrl()}/api/admin/finance/journals.csv?${queryString()}`}>Export journal CSV</a>}
      {period !== 'all' && <label><input type="checkbox" checked={comparison} onChange={(event) => setComparison(event.target.checked)} /> Compare prior equal interval</label>}
      <span>Reporting timezone: {timezone}</span>
    </div>
    {!valid && <p role="status">Choose a start and end date.</p>}
    {valid && <LoadState loading={summary.isLoading} error={summary.error} empty={!data} emptyMessage="No financial summary is available.">
      {data && <>
        {Object.values(data.coverage).some(Boolean) && <aside className="panel finance-note" role="status">
          <strong>Incomplete accounting coverage</strong>
          <p>{data.coverage.unresolvedCosts} sale lines with missing costs · {data.coverage.legacyOrders} older sales · {data.coverage.unpricedWaste} unpriced stock movements</p>
          <p>{data.coverage.legacyCollections} older collections · {data.coverage.legacyPayroll} older payroll records · {data.coverage.legacyExpenses} older expenses · {data.coverage.legacyPurchases} older purchases · {data.coverage.unknownRefunds} unallocated refunds</p>
          <p>Amounts shown are recorded journal totals. Historical transactions without entries are excluded.</p>
        </aside>}
        <dl className="admin-metric-grid">{metrics.map(([label, amount, selectedAccount]) => <div className="metric-card" key={label}>
          <dt>{selectedAccount ? <button className="metric-link" onClick={() => drill(selectedAccount)}>{label}</button> : label}</dt><dd><strong>{format(amount)}</strong></dd>
        </div>)}</dl>
        <section className="panel finance-note" aria-labelledby="profit-chart-heading">
          <h3 id="profit-chart-heading">Profit and loss by measure</h3>
          <ul className="finance-bars">
            {chart.map(([label, amount, selectedAccount]) => <li key={label}>
              {selectedAccount ? <button className="metric-link" onClick={() => drill(selectedAccount)} aria-label={`View journal for ${label.toLowerCase()}`}>{label}</button> : <span>{label}</span>}
              <span className="finance-bar-track" aria-hidden="true">
                {amount !== null && <span className={Number(amount) < 0 ? 'finance-bar-negative' : ''} style={{ inlineSize: `${Math.abs(Number(amount)) / chartMax * 100}%` }} />}
              </span>
              <strong>{format(amount)}</strong>
            </li>)}
          </ul>
        </section>
        {comparison && period !== 'all' && <LoadState loading={prior.isLoading} error={prior.error} empty={!prior.data} emptyMessage="No comparison available.">
          {priorData && <section className="panel finance-note">
            <h3>Prior equal interval</h3>
            <div className="domain-table"><table><thead><tr><th scope="col">Measure</th><th scope="col">Current</th><th scope="col">Prior</th><th scope="col">Change</th></tr></thead>
              <tbody>{([
                ['Net sales', data.sales.netSales, priorData.sales.netSales],
                ['Net recorded cash flow', data.cash.net, priorData.cash.net],
                ['Net profit', data.sales.netProfit, priorData.sales.netProfit],
              ] as const).map(([label, current, previous]) => <tr key={label}>
                <th scope="row">{label}</th><td>{format(current)}</td><td>{format(previous, priorData.currency)}</td>
                <td>{comparisonReliable ? percentChange(current, previous) ?? 'Unavailable' : 'Unavailable'}</td>
              </tr>)}</tbody></table></div>
            {Object.values(priorData.coverage).some(Boolean) && <p>The prior interval has incomplete journal coverage.</p>}
          </section>}
        </LoadState>}
        <p>Profit margin {data.sales.margin === null ? 'Unavailable' : `${data.sales.margin}%`} · Known stock value now {format(data.stock.currentKnownValue)} · {data.stock.unknownItems} unvalued ingredients</p>
        <p>Journal debits {format(data.reconciliation.journalDebits)} · credits {format(data.reconciliation.journalCredits)} · {data.reconciliation.balanced ? 'Balanced' : 'Out of balance'}</p>
      </>}
    </LoadState>}
    {valid && <section className="panel data-panel finance-note" id="ledger-detail">
      <div className="inline-actions">
        <button className="secondary-button" aria-pressed={view === 'journal'} onClick={() => { setView('journal'); setPage(1) }}>Journal entries</button>
        <button className="secondary-button" aria-pressed={view === 'missing'} onClick={() => { setView('missing'); setPage(1) }}>Missing sale costs</button>
        <button className="secondary-button" aria-pressed={view === 'items'} onClick={() => { setView('items'); setPage(1) }}>Menu item contribution</button>
        {view === 'journal' && account && <button className="secondary-button" onClick={() => { setAccount(''); setPage(1) }}>Clear account filter</button>}
      </div>
      {view === 'journal' ? <LoadState loading={journals.isLoading} error={journals.error} empty={!journals.data?.items.length} emptyMessage="No postings in this range.">
        {journals.data?.items.map((entry) => <details className="journal-entry" key={entry.id}>
          <summary>{entry.kind.replaceAll('_', ' ')} · {new Date(entry.date).toLocaleString()} · {branches.data?.items.find(({ id }) => id === entry.shopId)?.name ?? 'Organization'}</summary>
          <p>Source {entry.sourceId}</p>
          <table><caption>Journal lines</caption><thead><tr><th scope="col">Account</th><th scope="col">Debit</th><th scope="col">Credit</th></tr></thead>
            <tbody>{entry.lines.map((line) => <tr key={line.id}><th scope="row">{line.account.replaceAll('_', ' ')}</th><td>{format(line.debit, entry.currency)}</td><td>{format(line.credit, entry.currency)}</td></tr>)}</tbody></table>
          <JournalSource id={entry.id} />
        </details>)}
      </LoadState> : view === 'missing' ? <LoadState loading={missing.isLoading} error={missing.error} empty={!missing.data?.items.length} emptyMessage="No unresolved sale snapshots in this range.">
        {missing.data?.items.map((cost) => <article className="journal-entry" key={cost.id}>
          <h3>{cost.quantity} × {cost.name}</h3><p>{cost.order.orderNumber} · {cost.missingReason?.replaceAll('_', ' ')} · Known cost {format(cost.ingredientsCost)}</p>
          {editing === cost.id ? <CostForm cost={cost} onSaved={() => setEditing('')} /> : <button className="secondary-button" onClick={() => setEditing(cost.id)}>Resolve missing cost</button>}
        </article>)}
      </LoadState> : <LoadState loading={items.isLoading} error={items.error} empty={!items.data?.items.length} emptyMessage="No recognized menu item sales in this range.">
        <p>Gross contribution by item before returns. Returns are recorded at invoice level.</p>
        {items.data?.items.map((item) => <article className="journal-entry" key={`${item.shopId}:${item.menuItemId}`}>
          <h3>{item.name} · {branches.data?.items.find(({ id }) => id === item.shopId)?.name ?? item.shopId}</h3>
          <p>{item.units} sold · Gross sales {format(item.grossSales, item.currency)} · Known ingredient cost {format(item.knownCost, item.currency)} · Contribution {format(item.grossContributionBeforeReturns, item.currency)}</p>
          {item.unknown > 0 && <p>{item.unknown} sale lines have unresolved costs.</p>}
        </article>)}
        {(page > 1 || items.data?.hasMore) && <div className="inline-actions">
          <button className="secondary-button" disabled={page === 1} onClick={() => setPage(page - 1)}>Previous items</button>
          <button className="secondary-button" disabled={!items.data?.hasMore} onClick={() => setPage(page + 1)}>Next items</button>
        </div>}
      </LoadState>}
      {!!pageData && pageData.total > pageData.limit && <div className="inline-actions"><button className="secondary-button" disabled={page === 1} onClick={() => setPage(page - 1)}>Previous</button><span>Page {page}</span><button className="secondary-button" disabled={page * pageData.limit >= pageData.total} onClick={() => setPage(page + 1)}>Next</button></div>}
    </section>}
  </>
}
