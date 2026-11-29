import { useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { apiClient, post } from '../services/apiClient'
import { ErrorNotice, LoadState } from '../components/Operations'
import { reportDates, reportRanges } from '../services/reportDates'
import { RemainingFoodPage } from './RemainingFoodPage'

type Ingredient = { id: string; name: string; unit: string; quantity: string; minimum: string; stockValue: string | null }
type Component = { inventoryItemId: string; quantity: string; unit: string }
type Recipe = { id: string; name: string; recipe: { version: number; ingredients: Component[] } | null }
type Branch = { id: string; name: string }
type Movement = {
  id: string; type: string; quantity: string; movementCost: string | null; balanceAfter: string
  valueAfter: string | null; createdAt: string; note?: string; purchase?: { purchase: { purchaseNumber: string; supplier: { name: string } }; quantity: string; unit: string; unitPrice: string }
}
type History = {
  items: Movement[]; total: number; limit: number
  opening: { quantity: string; value: string | null } | null
  closing: { quantity: string; value: string | null } | null
  movementTotals: { type: string; _sum: { quantity: string; movementCost: string | null }; _count: { _all: number; movementCost: number } }[]
}
const display = (value: string) => value.replaceAll('_', ' ').toLowerCase()
const blankComponent = { inventoryItemId: '', quantity: '', unit: '' }

function RecipeEditor({ shopId, items }: { shopId: string; items: Ingredient[] }) {
  const qc = useQueryClient()
  const [selection, setSelection] = useState('')
  const [page, setPage] = useState(1)
  const query = useQuery({ queryKey: ['recipes', shopId, page], queryFn: () => apiClient<{ items: Recipe[]; total: number; limit: number }>(`/api/inventory/${shopId}/recipes?page=${page}`) })
  const row = query.data?.items.find((item) => item.id === selection)
  return <section className="panel data-panel finance-note">
    <h3>Recipe costing</h3>
    <LoadState loading={query.isLoading} error={query.error} empty={!query.data?.items.length} emptyMessage="Add a menu item before setting a recipe.">
      <label>Menu item<select aria-label="Menu item" value={selection} onChange={(event) => setSelection(event.target.value)}><option value="">Choose menu item</option>{query.data?.items.map((item) => <option key={item.id} value={item.id}>{item.name}{item.recipe ? ` · Version ${item.recipe.version}` : ''}</option>)}</select></label>
      {(query.data?.total ?? 0) > (query.data?.limit ?? 25) && <div className="inline-actions">
        <button className="secondary-button" disabled={page === 1} onClick={() => { setSelection(''); setPage(page - 1) }}>Previous menu items</button>
        <button className="secondary-button" disabled={page * (query.data?.limit ?? 25) >= (query.data?.total ?? 0)} onClick={() => { setSelection(''); setPage(page + 1) }}>Next menu items</button>
      </div>}
      {row && <RecipeForm key={`${row.id}:${row.recipe?.version ?? 0}`} row={row} items={items} shopId={shopId} onSaved={() => qc.invalidateQueries({ queryKey: ['recipes', shopId] })} />}
    </LoadState>
  </section>
}

function RecipeForm({ row, items, shopId, onSaved }: { row: Recipe; items: Ingredient[]; shopId: string; onSaved: () => Promise<void> }) {
  const [lines, setLines] = useState((row.recipe?.ingredients ?? [blankComponent]).map((item) => ({ ...item, key: crypto.randomUUID() })))
  const [saved, setSaved] = useState(false)
  const change = (index: number, input: Partial<Component>) => setLines((current) => current.map((line, i) => i === index ? { ...line, ...input } : line))
  const save = useMutation({
    mutationFn: (reason: string) => apiClient(`/api/inventory/${shopId}/recipes/${row.id}`, {
      method: 'PUT', body: JSON.stringify({ expectedVersion: row.recipe?.version ?? 0, reason, ingredients: lines.map(({ inventoryItemId, quantity, unit }) => ({ inventoryItemId, quantity, unit })) }),
    }),
    onSuccess: async () => { setSaved(true); await onSaved() },
  })
  return <form className="form-body" onSubmit={(event) => { event.preventDefault(); save.mutate(String(new FormData(event.currentTarget).get('reason'))) }}>
    <ErrorNotice error={save.error} />
    <p>Quantities are for one serving. Compatible units such as grams and kilograms convert on save.</p>
    {lines.map((line, index) => <div className="settings-grid" key={line.key}>
      <label>Ingredient {index + 1}<select aria-label={`Ingredient ${index + 1}`} required value={line.inventoryItemId} onChange={(event) => change(index, { inventoryItemId: event.target.value, unit: items.find((item) => item.id === event.target.value)?.unit ?? '' })}>
        <option value="">Choose ingredient</option>{items.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
      <label>Quantity {index + 1}<input required inputMode="decimal" value={line.quantity} onChange={(event) => change(index, { quantity: event.target.value })} /></label>
      <label>Unit {index + 1}<input required maxLength={20} value={line.unit} onChange={(event) => change(index, { unit: event.target.value })} /></label>
      <button type="button" className="secondary-button" disabled={lines.length === 1} onClick={() => setLines((current) => current.filter((_, i) => i !== index))}>Remove ingredient {index + 1}</button>
    </div>)}
    <label>Recipe change reason<input required name="reason" minLength={3} maxLength={500} /></label>
    <div className="inline-actions">
      <button type="button" className="secondary-button" disabled={lines.length >= 50} onClick={() => setLines((current) => [...current, { ...blankComponent, key: crypto.randomUUID() }])}>Add ingredient to recipe</button>
      <button className="primary-button compact" disabled={save.isPending}>Save recipe</button>
    </div>
    {saved && <p role="status">Recipe saved.</p>}
  </form>
}

function Transfer({ shopId, item }: { shopId: string; item: Ingredient }) {
  const [target, setTarget] = useState('')
  const retry = useRef<{ body: string; key: string } | null>(null)
  const qc = useQueryClient()
  const shops = useQuery({ queryKey: ['transfer-shops', shopId], queryFn: () => apiClient<Branch[]>('/api/shops') })
  const destination = useQuery({ queryKey: ['inventory-accounting', target], enabled: Boolean(target), queryFn: () => apiClient<Ingredient[]>(`/api/inventory/${target}`) })
  const transfer = useMutation({
    mutationFn: (body: { destinationItemId: string; quantity: string; reason: string }) => {
      const detail = { ...body, itemId: item.id, destinationShopId: target }
      const serialized = JSON.stringify(detail)
      if (retry.current?.body !== serialized) retry.current = { body: serialized, key: crypto.randomUUID() }
      return post(`/api/inventory/${shopId}/transfers`, detail, retry.current.key)
    },
    onSuccess: async () => {
      retry.current = null
      await qc.invalidateQueries({ predicate: ({ queryKey }) => ['inventory-accounting', 'ingredient-history'].includes(String(queryKey[0])) })
    },
  })
  return <form className="form-body" onSubmit={(event) => {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    transfer.mutate({ destinationItemId: String(data.get('ingredient')), quantity: String(data.get('quantity')), reason: String(data.get('reason')) })
  }}>
    <ErrorNotice error={shops.error || destination.error || transfer.error} />
    <label>Destination branch<select required value={target} onChange={(event) => setTarget(event.target.value)}>
      <option value="">Choose branch</option>{shops.data?.filter((shop) => shop.id !== shopId).map((shop) => <option key={shop.id} value={shop.id}>{shop.name}</option>)}</select></label>
    {target && <label>Destination ingredient<select key={target} name="ingredient" required><option value="">Choose ingredient</option>
      {destination.data?.filter((row) => row.name.trim().toLowerCase() === item.name.trim().toLowerCase()).map((row) => <option key={row.id} value={row.id}>{row.name} ({row.unit})</option>)}</select></label>}
    <label>Quantity in {item.unit}<input name="quantity" required inputMode="decimal" /></label>
    <label>Transfer reason<input name="reason" required minLength={5} maxLength={500} /></label>
    <button className="primary-button compact" disabled={!target || destination.isLoading || transfer.isPending}>Transfer stock</button>
    {transfer.isSuccess && <p role="status">Transfer recorded in both branches.</p>}
  </form>
}

export function InventoryAccounting({ shopId, isAdmin }: { shopId: string; isAdmin: boolean }) {
  const [selected, setSelected] = useState('')
  const [view, setView] = useState<'stock' | 'recipes' | 'remaining'>('stock')
  const [period, setPeriod] = useState('month')
  const [page, setPage] = useState(1)
  const qc = useQueryClient()
  const root = `/api/inventory/${shopId}`
  const stock = useQuery({ queryKey: ['inventory-accounting', shopId], queryFn: () => apiClient<Ingredient[]>(root) })
  const item = stock.data?.find(({ id }) => id === selected)
  const history = useQuery({
    queryKey: ['ingredient-history', shopId, selected, period, page], enabled: Boolean(item) && view === 'stock',
    queryFn: () => {
      const { start, end } = reportDates(period, '', '')
      return apiClient<History>(`${root}/items/${selected}/history?start=${start.toISOString()}&end=${end.toISOString()}&page=${page}`)
    },
  })
  const refresh = () => qc.invalidateQueries({ predicate: ({ queryKey }) => queryKey[1] === shopId && ['inventory-accounting', 'ingredient-history'].includes(String(queryKey[0])) })
  const save = useMutation({
    mutationFn: ({ url, body }: { url: string; body: object }) => post(url, body), onSuccess: refresh,
  })
  return <>
    <div className="inline-actions">
      <button className="secondary-button" aria-pressed={view === 'stock'} onClick={() => setView('stock')}>Ingredients and movements</button>
      <button className="secondary-button" aria-pressed={view === 'recipes'} onClick={() => setView('recipes')}>Recipes</button>
      <button className="secondary-button" aria-pressed={view === 'remaining'} onClick={() => setView('remaining')}>Review remaining food</button>
    </div>
    <ErrorNotice error={stock.error || save.error} />
    {save.isSuccess && <p role="status">Inventory updated.</p>}
    {view === 'remaining' && <RemainingFoodPage key={shopId} shopId={shopId} canReview />}
    {view === 'recipes' && <RecipeEditor shopId={shopId} items={stock.data ?? []} />}
    {view === 'stock' && <>
      <details className="panel finance-note"><summary>Add ingredient</summary>
        <form className="form-body" onSubmit={(event) => {
          event.preventDefault()
          const data = new FormData(event.currentTarget)
          save.mutate({ url: `${root}/items`, body: Object.fromEntries(data) })
        }}>
          <label>Ingredient name<input name="name" minLength={2} maxLength={100} required /></label>
          <label>Category<input name="category" minLength={2} maxLength={80} required placeholder="Vegetables" /></label>
          <label>Stock unit<input name="unit" maxLength={20} required placeholder="KG" /></label>
          <label>Minimum quantity<input name="minimum" defaultValue="0" inputMode="decimal" required /></label>
          <button className="primary-button compact" disabled={save.isPending}>Create ingredient</button>
        </form>
      </details>
      <section className="panel data-panel finance-note">
        <LoadState loading={stock.isLoading} error={stock.error} empty={!stock.data?.length} emptyMessage="No ingredients have been entered.">
          <label>Ingredient<select aria-label="Ingredient" value={selected} onChange={(event) => { setSelected(event.target.value); setPage(1) }}>
            <option value="">Choose ingredient</option>{stock.data?.map((entry) => <option key={entry.id} value={entry.id}>{entry.name} · {entry.quantity} {entry.unit}</option>)}</select></label>
        </LoadState>
        {item && <>
          <h3>{item.name}</h3><p>Current stock {item.quantity} {item.unit} · Minimum {item.minimum} · Value {item.stockValue ?? 'Unknown'}</p>
          <details className="journal-entry"><summary>Record inventory movement</summary>
            <form className="form-body" key={item.id} onSubmit={(event) => {
              event.preventDefault()
              const data = new FormData(event.currentTarget)
              save.mutate({ url: `${root}/items/${item.id}/adjust`, body: Object.fromEntries(data) })
            }}>
              <label>Movement type<select aria-label="Movement type" name="type"><option value="WASTAGE">Wastage</option><option value="USAGE">Non-sale usage</option><option value="ADDITION">Unpriced addition</option></select></label>
              <label>Movement quantity in {item.unit}<input name="quantity" inputMode="decimal" required /></label>
              <label>Movement note<input name="note" minLength={3} maxLength={300} required /></label>
              <button className="primary-button compact" disabled={save.isPending}>Record movement</button>
            </form>
          </details>
          <details className="journal-entry"><summary>Transfer to a branch</summary><Transfer key={item.id} shopId={shopId} item={item} /></details>
          {isAdmin && +item.quantity > 0 && <details className="journal-entry"><summary>Correct inventory value</summary>
            <form className="form-body" key={`valuation:${item.id}`} onSubmit={(event) => {
              event.preventDefault()
              const data = new FormData(event.currentTarget)
              save.mutate({ url: `${root}/items/${item.id}/valuation`, body: { ...Object.fromEntries(data), expectedQuantity: item.quantity, expectedValue: item.stockValue } })
            }}>
              <label>Documented total stock value<input name="value" inputMode="decimal" required /></label>
              <label>Valuation reason<input name="reason" required minLength={5} maxLength={500} /></label>
              <label>Valuation evidence reference<input name="evidence" required minLength={3} maxLength={500} /></label>
              <button className="primary-button compact" disabled={save.isPending}>Post valuation</button>
            </form></details>}
          <label>Movement period<select value={period} onChange={(event) => { setPeriod(event.target.value); setPage(1) }}>
            {reportRanges.filter(([value]) => value !== 'custom').map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
          <LoadState loading={history.isLoading} error={history.error} empty={!history.data} emptyMessage="No history found.">
            {history.data && <>
              <p>Opening {history.data.opening ? `${history.data.opening.quantity} ${item.unit} · Value ${history.data.opening.value ?? 'Unknown'}` : 'Unknown'} · Closing {history.data.closing ? `${history.data.closing.quantity} ${item.unit} · Value ${history.data.closing.value ?? 'Unknown'}` : 'Unknown'}</p>
              {history.data.movementTotals.map((group) => <p key={group.type}>{display(group.type)} · {group._sum.quantity} {item.unit} · Recorded value {group._sum.movementCost ?? 'Unknown'}{group._count.movementCost !== group._count._all && ` · ${group._count._all - group._count.movementCost} unpriced`}</p>)}
              {!history.data.items.length && <p className="empty-state">No movements in the period.</p>}
              {history.data.items.map((move) => <details className="journal-entry" key={move.id}><summary>{new Date(move.createdAt).toLocaleString()} · {display(move.type)} · {move.quantity} {item.unit}</summary>
                <p>Movement value {move.movementCost ?? 'Unknown'} · Balance {move.balanceAfter} {item.unit} · Value after {move.valueAfter ?? 'Unknown'}</p>
                {move.note && <p>{move.note}</p>}
                {move.purchase && <p>{move.purchase.purchase.supplier.name} · {move.purchase.purchase.purchaseNumber} · {move.purchase.quantity} {move.purchase.unit} at {move.purchase.unitPrice} per {move.purchase.unit}</p>}
              </details>)}
              {history.data.total > history.data.limit && <div className="inline-actions"><button className="secondary-button" disabled={page === 1} onClick={() => setPage(page - 1)}>Previous movements</button><button className="secondary-button" disabled={page * history.data.limit >= history.data.total} onClick={() => setPage(page + 1)}>Next movements</button></div>}
            </>}
          </LoadState>
        </>}
      </section>
    </>}
  </>
}
