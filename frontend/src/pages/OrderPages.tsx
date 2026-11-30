import { readableStatus } from '../services/display'
import { useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { apiClient, getApiUrl, post } from '../services/apiClient'
import { ErrorNotice, LoadState, PageHeader, SlideConfirm } from '../components/Operations'

export type Order = { id: string; orderNumber: string; type: string; status: string; version: number; total: string; paymentCollected: boolean; createdById: string; items: { id: string; menuItemId: string; nameSnapshot: string; quantity: number; instructions?: string }[] }
type Table = { id: string; name?: string; number: string; status: string; capacity: number }
type MenuItem = { id: string; name: string; price: string; soldOut: boolean }
type Line = { menuItemId: string; quantity: number; instructions: string }

export function OrderForm({ shopId, type }: { shopId: string; type: 'DINE_IN' | 'TAKEAWAY' }) {
  const client = useQueryClient()
  const menu = useQuery({ queryKey: ['order-menu', shopId], queryFn: () => apiClient<{ id: string; items: MenuItem[] }[]>(`/api/menu/${shopId}`) })
  const tables = useQuery({ queryKey: ['order-tables', shopId], enabled: type === 'DINE_IN', queryFn: () => apiClient<Table[]>(`/api/shops/${shopId}/tables`) })
  const [tableId, setTableId] = useState('')
  const [search, setSearch] = useState('')
  const [lines, setLines] = useState<Line[]>([])
  const key = useRef<{ body: string; key: string } | undefined>(undefined)
  const items = menu.data?.flatMap((category) => category.items) ?? []
  const submit = useMutation({
    mutationFn: () => {
      const body = { type, tableId: type === 'DINE_IN' ? tableId : undefined, items: lines }
      const serialized = JSON.stringify(body)
      if (key.current?.body !== serialized) key.current = { body: serialized, key: crypto.randomUUID() }
      return post<Order>(`/api/orders/${shopId}`, body, key.current.key)
    },
    onSuccess: async () => {
      setLines([])
      key.current = undefined
      await client.invalidateQueries({ predicate: ({ queryKey }) => queryKey[1] === shopId })
    },
  })
  return <article className="panel data-panel">
    <PageHeader title={type === 'DINE_IN' ? 'New dine-in order' : 'New takeaway order'} />
    <ErrorNotice error={menu.error || tables.error || submit.error} />
    {type === 'DINE_IN' && <label>Table<select value={tableId} onChange={(event) => setTableId(event.target.value)}>
      <option value="">Choose table</option>{tables.data?.filter((table) => ['AVAILABLE', 'OCCUPIED', 'AWAITING_ORDER', 'ORDER_IN_PROGRESS'].includes(table.status)).map((table) => <option key={table.id} value={table.id}>{table.name || table.number}</option>)}
    </select></label>}
    <label>Search menu<input value={search} onChange={(event) => setSearch(event.target.value)} /></label>
    <LoadState loading={menu.isLoading} error={menu.error} empty={!items.length} emptyMessage="No menu items are available.">
      <div className="quick-actions">{items.filter((item) => !item.soldOut && item.name.toLowerCase().includes(search.toLowerCase())).map((item) =>
        <button className="secondary-button" key={item.id} disabled={submit.isPending} onClick={() => setLines((previous) => {
          const old = previous.find((line) => line.menuItemId === item.id)
          return old ? previous.map((line) => line === old ? { ...line, quantity: Math.min(99, line.quantity + 1) } : line)
            : [...previous, { menuItemId: item.id, quantity: 1, instructions: '' }]
        })}>Add {item.name} · ₹{item.price}</button>)}</div>
    </LoadState>
    {lines.map((line) => <div className="settings-grid" key={line.menuItemId}>
      <strong>{items.find((item) => item.id === line.menuItemId)?.name}</strong>
      <label>Quantity<input type="number" min="1" max="99" value={line.quantity} onChange={(event) => setLines((old) => old.map((row) => row === line ? { ...row, quantity: Math.max(1, Math.min(99, +event.target.value || 1)) } : row))} /></label>
      <label>Special instructions<input maxLength={300} value={line.instructions} onChange={(event) => setLines((old) => old.map((row) => row === line ? { ...row, instructions: event.target.value } : row))} /></label>
      <button className="secondary-button" onClick={() => setLines((old) => old.filter((row) => row !== line))}>Remove</button>
    </div>)}
    <SlideConfirm label="Submit order" busy={submit.isPending} disabled={!lines.length || (type === 'DINE_IN' && !tableId)} onConfirm={() => submit.mutate()} />
    {submit.data && <p role="status">Order {submit.data.orderNumber} submitted.</p>}
  </article>
}

function OrderEditor({ order, shopId, done }: { order: Order; shopId: string; done: () => void }) {
  const [lines, setLines] = useState(order.items.map((item) => ({ ...item, instructions: item.instructions ?? '' })))
  const [reason, setReason] = useState('')
  const idempotency = useRef<{ body: string; key: string } | undefined>(undefined)
  const menu = useQuery({ queryKey: ['order-menu', shopId], queryFn: () => apiClient<{ id: string; items: MenuItem[] }[]>(`/api/menu/${shopId}`) })
  const save = useMutation({ mutationFn: () => {
    const body = JSON.stringify({ version: order.version, reason, items: lines.map(({ id, menuItemId, quantity, instructions }) => ({ id: id || undefined, menuItemId, quantity, instructions })) })
    if (idempotency.current?.body !== body) idempotency.current = { body, key: crypto.randomUUID() }
    return apiClient(`/api/orders/${shopId}/${order.id}`, {
      method: 'PATCH',
      body,
      headers: { 'Idempotency-Key': idempotency.current.key },
    })
  }, onSuccess: done })
  return <form className="form-body" onSubmit={(event) => { event.preventDefault(); if (lines.length) save.mutate() }}>
    <ErrorNotice error={save.error || menu.error} />
    {lines.map((line, index) => <div className="settings-grid" key={line.id || line.menuItemId}>
      <strong>{line.nameSnapshot}</strong>
      <label>Quantity<input required type="number" min="1" max="99" value={line.quantity} onChange={(event) => setLines((old) => old.map((item, i) => i === index ? { ...item, quantity: Number(event.target.value) } : item))} /></label>
      <label>Special instructions<input maxLength={300} value={line.instructions} onChange={(event) => setLines((old) => old.map((item, i) => i === index ? { ...item, instructions: event.target.value } : item))} /></label>
      <button type="button" className="secondary-button" onClick={() => setLines((old) => old.filter((_, i) => i !== index))}>Remove item</button>
    </div>)}
    <label>Add menu item<select value="" onChange={(event) => {
      const item = menu.data?.flatMap((category) => category.items).find((row) => row.id === event.target.value)
      if (item) setLines((old) => [...old, { id: '', menuItemId: item.id, nameSnapshot: item.name, quantity: 1, instructions: '' }])
    }}><option value="">Choose item</option>{menu.data?.flatMap((category) => category.items).filter((item) => !item.soldOut && !lines.some((line) => line.menuItemId === item.id)).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
    <label>Edit reason<input required minLength={3} maxLength={300} value={reason} onChange={(event) => setReason(event.target.value)} /></label>
    <div className="inline-actions"><button className="primary-button compact" disabled={save.isPending || !lines.length}>Send revision</button><button type="button" className="secondary-button" onClick={done}>Close editor</button></div>
  </form>
}

export function WaiterPage({ shopId, userId, page, allowOrdering = true }: { shopId: string; userId: string; page: string; allowOrdering?: boolean }) {
  const [editing, setEditing] = useState('')
  const client = useQueryClient()
  const tables = useQuery({ queryKey: ['waiter-tables', shopId], enabled: page === 'Tables', queryFn: () => apiClient<Table[]>(`/api/shops/${shopId}/tables`) })
  const orders = useQuery({ queryKey: ['waiter-orders', shopId], enabled: page === 'My Orders', queryFn: () => apiClient<{ items: Order[] }>(`/api/orders/${shopId}?limit=50`) })
  const invoices = useQuery({ queryKey: ['waiter-invoices', shopId], enabled: page === 'My Orders', queryFn: () => apiClient<{ items: { id: string; orderId: string }[] }>(`/api/payments/${shopId}/invoices`) })
  const action = useMutation({
    mutationFn: ({ url, body }: { url: string; body?: unknown }) => post(url, body),
    onSuccess: () => client.invalidateQueries({ predicate: ({ queryKey }) => queryKey[1] === shopId }),
  })
  if (page === 'New Order') return <OrderForm key={shopId} shopId={shopId} type="DINE_IN" />
  if (page === 'Tables') return <><PageHeader title="Table floor" /><ErrorNotice error={action.error} />
    <LoadState loading={tables.isLoading} error={tables.error} empty={!tables.data?.length} emptyMessage="No tables configured.">
      <section className="table-grid">{tables.data?.map((table) => <article className="table-card" key={table.id}><strong>{table.name || table.number}</strong><span>{table.capacity} seats</span><small>{readableStatus(table.status)}</small>
        {table.status === 'CLEANING' && <button disabled={action.isPending} onClick={() => action.mutate({ url: `/api/orders/${shopId}/tables/${table.id}/cleaned` })}>Mark available</button>}
      </article>)}</section>
    </LoadState></>
  const own = orders.data?.items.filter((order) => order.createdById === userId && order.type === 'DINE_IN') ?? []
  return <><PageHeader title="My orders" /><ErrorNotice error={action.error || invoices.error} />
    <LoadState loading={orders.isLoading} error={orders.error} empty={!own.length} emptyMessage="No dine-in orders yet.">
      {own.map((order) => {
        const invoice = invoices.data?.items.find((item) => item.orderId === order.id)
        return <article className="panel data-panel" key={order.id}><strong>{order.orderNumber}</strong><p>{readableStatus(order.status)} · ₹{order.total}</p>
        <ul>{order.items.map((item) => <li key={item.id}>{item.quantity} × {item.nameSnapshot}</li>)}</ul>
        {allowOrdering && !order.paymentCollected && ['SUBMITTED', 'ACCEPTED', 'PREPARING', 'PARTIALLY_READY'].includes(order.status) && (editing === order.id
          ? <OrderEditor order={order} shopId={shopId} done={() => { setEditing(''); void client.invalidateQueries({ queryKey: ['waiter-orders', shopId] }) }} />
          : <button className="secondary-button" onClick={() => setEditing(order.id)}>Edit order</button>)}
        {allowOrdering && order.status === 'READY' && <button className="primary-button" disabled={action.isPending} onClick={() => action.mutate({ url: `/api/orders/${shopId}/${order.id}/status`, body: { status: 'SERVED' } })}>Mark served</button>}
        {allowOrdering && order.status === 'SERVED' && <SlideConfirm label="Request bill" busy={action.isPending} onConfirm={() => action.mutate({ url: `/api/payments/${shopId}/${order.id}/request` })} />}
        {invoice && <a href={`${getApiUrl()}/api/operations/${shopId}/invoices/${invoice.id}/pdf`}>Download invoice</a>}
      </article>})}
    </LoadState></>
}
