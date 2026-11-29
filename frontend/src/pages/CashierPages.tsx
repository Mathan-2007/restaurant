import { readableStatus } from '../services/display'
import { useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { apiClient, getApiUrl, post } from '../services/apiClient'
import { ErrorNotice, LoadState, PageHeader, SlideConfirm } from '../components/Operations'
import { UpiQr } from '../components/UpiQr'
import { OrderForm, type Order } from './OrderPages'

type Invoice = { id: string; orderId: string; invoiceNumber: string; total: string }
type Tender = 'CASH' | 'UPI' | 'CARD' | 'OTHER'
type Method = Tender | 'SPLIT'
type PaymentRow = {
  id: string
  methodCode: Method
  amount: string
  status: string
  verification: string
  confirmedBy?: string | null
  reference?: string | null
  createdAt: string
  splitPayments?: { id?: string; methodCode: Tender; amount: string; reference?: string | null }[]
}
type CheckoutData = {
  invoice: Invoice | null
  payments: PaymentRow[]
  collected: string
  outstanding: string
  upi: { id: string; merchantName: string } | null
}
type Receipt = {
  invoice: Invoice
  payment: PaymentRow
  change: string | null
  collected: string
  outstanding: string
}
type SplitTender = { id: string; methodCode: Tender; amount: string; reference: string }

const tenders: Tender[] = ['CASH', 'UPI', 'CARD', 'OTHER']
const methodLabels: Record<Method, string> = { CASH: 'Cash', UPI: 'UPI', CARD: 'Card', OTHER: 'Other', SPLIT: 'Split payment' }

function cents(value: string): bigint | null {
  if (!/^\d{1,10}(\.\d{1,2})?$/.test(value)) return null
  const [whole, fraction = ''] = value.split('.')
  return BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'))
}

function money(value: string) {
  const parsed = cents(value)
  return parsed === null ? value : `${parsed / 100n}.${String(parsed % 100n).padStart(2, '0')}`
}

function idempotencyKey() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

function InvoiceLink({ shopId, invoice }: { shopId: string; invoice: Invoice }) {
  return <a href={`${getApiUrl()}/api/operations/${shopId}/invoices/${invoice.id}/pdf`}>{invoice.invoiceNumber} PDF</a>
}

function PaymentHistory({ payments }: { payments: PaymentRow[] }) {
  if (!payments.length) return <p>No payments recorded.</p>
  return <details>
    <summary>Payment history ({payments.length})</summary>
    <ul>
      {payments.map((payment) => <li key={payment.id}>
        <strong>{methodLabels[payment.methodCode] ?? payment.methodCode} · ₹{money(payment.amount)}</strong>
        {' · '}{readableStatus(payment.status)}
        {payment.verification === 'MANUAL' && ' · manually confirmed'}
        {payment.confirmedBy && ` by ${payment.confirmedBy}`}
        {' · '}{new Date(payment.createdAt).toLocaleString()}
        {payment.reference && <span> · Ref {payment.reference}</span>}
        {!!payment.splitPayments?.length && <ul>{payment.splitPayments.map((part, index) => <li key={part.id ?? index}>
          {methodLabels[part.methodCode]} · ₹{money(part.amount)}{part.reference && ` · Ref ${part.reference}`}
        </li>)}</ul>}
      </li>)}
    </ul>
  </details>
}

function CheckoutBalance({ data }: { data: CheckoutData }) {
  const hasCollection = data.payments.some((payment) => ['SUCCEEDED', 'PARTIALLY_REFUNDED', 'REFUNDED'].includes(payment.status))
  const status = cents(data.outstanding) === 0n ? (hasCollection ? 'Paid' : 'No amount due') : hasCollection ? 'Partially paid' : 'Unpaid'
  return <>
    <div className="inline-actions">
      <span>Collected <strong>₹{money(data.collected)}</strong></span>
      <span>Outstanding <strong>₹{money(data.outstanding)}</strong></span>
      <span className="status-chip">{status}</span>
    </div>
    <PaymentHistory payments={data.payments} />
  </>
}

function Checkout({ shopId, order, onPaid }: { shopId: string; order: Order; onPaid: (receipt: Receipt) => void }) {
  const [methodCode, setMethod] = useState<Method>('CASH')
  const [amount, setAmount] = useState<string | null>(null)
  const [receivedAmount, setReceived] = useState<string | null>(null)
  const [reference, setReference] = useState('')
  const [upiConfirmed, setUpiConfirmed] = useState(false)
  const [parts, setParts] = useState<SplitTender[]>([
    { id: 'cash', methodCode: 'CASH', amount: '', reference: '' },
    { id: 'upi', methodCode: 'UPI', amount: '', reference: '' },
  ])
  const requests = useRef(new Map<string, string>())
  const qc = useQueryClient()
  const key = ['checkout', shopId, order.id]
  const base = `/api/payments/${shopId}/${order.id}`
  const refresh = () => qc.invalidateQueries({ predicate: ({ queryKey }) => queryKey[1] === shopId })
  const checkout = useQuery({ queryKey: key, queryFn: () => apiClient<CheckoutData>(`${base}/checkout`) })
  const issueInvoice = useMutation({ mutationFn: () => post<Invoice>(`${base}/invoice`), onSuccess: (invoice) => {
    qc.setQueryData<CheckoutData>(key, (current) => current && { ...current, invoice })
    return refresh()
  } })
  const pay = useMutation({
    mutationFn: (body: unknown) => {
      const serialized = JSON.stringify(body)
      let requestKey = requests.current.get(serialized)
      if (!requestKey) {
        requestKey = idempotencyKey()
        requests.current.set(serialized, requestKey)
      }
      return post<Receipt>(`${base}/pay`, body, requestKey)
    },
    onSuccess: async (receipt, body) => {
      requests.current.delete(JSON.stringify(body))
      qc.setQueryData<CheckoutData>(key, (current) => current && {
        ...current,
        invoice: receipt.invoice,
        collected: receipt.collected,
        outstanding: receipt.outstanding,
        payments: current.payments.some((entry) => entry.id === receipt.payment.id)
          ? current.payments
          : [...current.payments, receipt.payment],
      })
      setAmount(null)
      setReceived(null)
      setReference('')
      setUpiConfirmed(false)
      setParts((current) => current.map((part) => ({ ...part, amount: '', reference: '' })))
      onPaid(receipt)
      await refresh()
    },
    onError: () => qc.invalidateQueries({ queryKey: key }),
  })

  const data = checkout.data
  if (!data) return <LoadState loading={checkout.isLoading} error={checkout.error} empty emptyMessage="Checkout is unavailable.">{null}</LoadState>

  const outstanding = cents(data.outstanding) ?? 0n
  const tenderAmount = amount ?? money(data.outstanding)
  const cashReceived = receivedAmount ?? tenderAmount
  const due = cents(tenderAmount)
  const cash = cents(cashReceived)
  const validTotal = due !== null && due > 0n && due <= outstanding
  const validParts = parts.every((part) => (cents(part.amount) ?? 0n) > 0n && (part.methodCode !== 'CARD' || !!part.reference.trim()))
  const partsTotal = parts.reduce((sum, part) => sum + (cents(part.amount) ?? 0n), 0n)
  const hasUpi = methodCode === 'UPI' || (methodCode === 'SPLIT' && parts.some((part) => part.methodCode === 'UPI'))
  const validTender = (methodCode !== 'CASH' || (cash !== null && due !== null && cash >= due))
    && (methodCode !== 'CARD' || !!reference.trim())
    && (methodCode !== 'SPLIT' || (validParts && partsTotal === due))
  const issued = data.invoice
  const canPay = !!issued && validTotal && validTender && (!hasUpi || upiConfirmed)

  function updatePart(id: string, detail: Partial<SplitTender>) {
    setUpiConfirmed(false)
    setParts((current) => current.map((part) => part.id === id ? { ...part, ...detail } : part))
  }

  function qr(selectedAmount: string, uid: string) {
    if (!data?.upi || !data.invoice || !validTotal) return null
    const selected = cents(selectedAmount)
    if (selected === null || selected <= 0n || selected > outstanding) return null
    const amountText = money(selectedAmount)
    return <UpiQr key={uid + amountText}
      url={`${getApiUrl()}${base}/upi-qr.svg?amount=${encodeURIComponent(amountText)}`}
      amount={amountText} merchantName={data.upi.merchantName} upiId={data.upi.id} orderNumber={order.orderNumber} />
  }

  function confirmPayment() {
    const storedReference = reference.trim()
    pay.mutate({
      methodCode,
      amount: money(tenderAmount),
      receivedAmount: methodCode === 'CASH' ? money(cashReceived) : undefined,
      reference: ['UPI', 'CARD'].includes(methodCode) && storedReference ? storedReference : undefined,
      manualConfirmed: hasUpi ? upiConfirmed : undefined,
      splitPayments: methodCode === 'SPLIT' ? parts.map((part) => ({
        methodCode: part.methodCode, amount: money(part.amount), reference: part.reference.trim() || undefined,
      })) : undefined,
    })
  }

  return <div className="form-body">
    <ErrorNotice error={checkout.error || issueInvoice.error || pay.error} />
    <CheckoutBalance data={data} />
    {issued ? <InvoiceLink shopId={shopId} invoice={issued} /> : <button type="button" className="secondary-button" disabled={issueInvoice.isPending} onClick={() => issueInvoice.mutate()}>Generate invoice</button>}
    {issued && cents(issued.total) === 0n && !order.paymentCollected && !data.payments.some((payment) => payment.status === 'SUCCEEDED') &&
      <SlideConfirm label="Settle zero-total invoice" busy={pay.isPending} onConfirm={() => pay.mutate({ methodCode: 'OTHER' })} />}
    {outstanding > 0n && issued && <>
      <fieldset disabled={pay.isPending}>
        <legend>Record a payment</legend>
        <div className="settings-grid">
          <label>Payment amount<input inputMode="decimal" value={tenderAmount} onChange={(event) => { setAmount(event.target.value); setUpiConfirmed(false) }} /></label>
          <label>Payment method<select value={methodCode} onChange={(event) => {
            setMethod(event.target.value as Method)
            setReference('')
            setUpiConfirmed(false)
          }}>{[...tenders, 'SPLIT' as const].map((method) => <option key={method} value={method}>{methodLabels[method]}</option>)}</select></label>
          {methodCode === 'CASH' && <label>Cash received<input inputMode="decimal" value={cashReceived} onChange={(event) => setReceived(event.target.value)} /></label>}
          {['UPI', 'CARD'].includes(methodCode) && <label>
            {methodCode === 'UPI' ? 'UPI transaction reference (if available)' : 'Card transaction reference'}
            <input value={reference} maxLength={191} onChange={(event) => { setReference(event.target.value); setUpiConfirmed(false) }} />
          </label>}
        </div>
        {!validTotal && <p role="status">Enter an amount above zero and no more than the outstanding balance.</p>}
        {methodCode === 'UPI' && qr(tenderAmount, 'upi')}
        {methodCode === 'SPLIT' && <>
          {parts.map((part, index) => <div className="settings-grid" key={part.id}>
            <label>Tender {index + 1}<select value={part.methodCode} onChange={(event) => updatePart(part.id, { methodCode: event.target.value as Tender, reference: '' })}>
              {tenders.map((method) => <option key={method} value={method}>{methodLabels[method]}</option>)}
            </select></label>
            <label>Tender {index + 1} amount<input inputMode="decimal" value={part.amount} onChange={(event) => updatePart(part.id, { amount: event.target.value })} /></label>
            {['UPI', 'CARD'].includes(part.methodCode) && <label>
              {part.methodCode === 'UPI' ? 'UPI reference (if available)' : 'Card reference'}
              <input value={part.reference} maxLength={191} onChange={(event) => updatePart(part.id, { reference: event.target.value })} />
            </label>}
            {part.methodCode === 'UPI' && qr(part.amount, part.id)}
            {parts.length > 2 && <button type="button" className="secondary-button" onClick={() => {
              setUpiConfirmed(false)
              setParts((current) => current.filter((entry) => entry.id !== part.id))
            }}>Remove tender {index + 1}</button>}
          </div>)}
          <button type="button" className="secondary-button" disabled={parts.length >= 10} onClick={() => {
            setUpiConfirmed(false)
            setParts((current) => [...current, { id: idempotencyKey(), methodCode: 'CASH', amount: '', reference: '' }])
          }}>Add tender</button>
          {validTotal && partsTotal !== due && <p role="status">The tender amounts must add up to ₹{money(tenderAmount)}.</p>}
        </>}
        {hasUpi && <>
          {!data.upi && <p>This branch has no UPI QR configured. Use its merchant UPI app to receive and check the payment.</p>}
          <label><input type="checkbox" checked={upiConfirmed} onChange={(event) => setUpiConfirmed(event.target.checked)} /> I confirmed the UPI payment in the merchant app or bank account.</label>
        </>}
      </fieldset>
      <SlideConfirm label="Record manual payment" disabled={!canPay} busy={pay.isPending} onConfirm={confirmPayment} />
    </>}
  </div>
}

function InvoicePayments({ shopId, orderId }: { shopId: string; orderId: string }) {
  const query = useQuery({ queryKey: ['checkout', shopId, orderId], queryFn: () => apiClient<CheckoutData>(`/api/payments/${shopId}/${orderId}/checkout`) })
  return <LoadState loading={query.isLoading} error={query.error} empty={!query.data} emptyMessage="Payment history is unavailable.">
    {query.data && <CheckoutBalance data={query.data} />}
  </LoadState>
}

export function CashierPage({ shopId, page }: { shopId: string; page: string }) {
  const [receipt, setReceipt] = useState<Receipt>()
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null)
  const [selectedInvoice, setSelectedInvoice] = useState<string>()
  const qc = useQueryClient()
  const orders = useQuery({ queryKey: ['cashier-orders', shopId], enabled: page !== 'Invoices', queryFn: () => apiClient<{ items: Order[] }>(`/api/orders/${shopId}?limit=50`) })
  const invoices = useQuery({ queryKey: ['cashier-invoices', shopId], enabled: page === 'Invoices', queryFn: () => apiClient<{ items: Invoice[] }>(`/api/payments/${shopId}/invoices?limit=50`) })
  const handoff = useMutation({ mutationFn: (id: string) => post(`/api/orders/${shopId}/${id}/status`, { status: 'COMPLETED' }), onSuccess: () => qc.invalidateQueries({ queryKey: ['cashier-orders', shopId] }) })
  if (page === 'Invoices') return <><PageHeader title="Invoices" /><LoadState loading={invoices.isLoading} error={invoices.error} empty={!invoices.data?.items.length} emptyMessage="No invoices issued.">
    {invoices.data?.items.map((invoice) => <article className="panel data-panel" key={invoice.id}>
      <div className="form-body">
        <InvoiceLink shopId={shopId} invoice={invoice} />
        <strong>₹{money(invoice.total)}</strong>
        <button type="button" className="secondary-button" aria-expanded={selectedInvoice === invoice.id} onClick={() => setSelectedInvoice(selectedInvoice === invoice.id ? undefined : invoice.id)}>
          {selectedInvoice === invoice.id ? 'Hide payments' : 'View payments'}
        </button>
        {selectedInvoice === invoice.id && <InvoicePayments shopId={shopId} orderId={invoice.orderId} />}
      </div>
    </article>)}
  </LoadState></>

  const queue = orders.data?.items.filter((order) => order.status === 'AWAITING_PAYMENT' || (order.type === 'TAKEAWAY' && ['SUBMITTED', 'ACCEPTED', 'PREPARING', 'PARTIALLY_READY', 'READY'].includes(order.status))) ?? []
  const openOrderId = selectedOrderId === '' ? '' : queue.find((order) => order.id === selectedOrderId)?.id ?? queue[0]?.id
  return <>
    {page === 'Takeaway' && <OrderForm key={shopId} shopId={shopId} type="TAKEAWAY" />}
    <PageHeader title="Checkout queue" />
    <ErrorNotice error={handoff.error} />
    {receipt && <article className="panel data-panel" role="status"><div className="form-body">
      <strong>Payment recorded{receipt.change !== null && ` · Change ₹${money(receipt.change)}`}</strong>
      <span>₹{money(receipt.payment.amount)} received · {cents(receipt.outstanding) === 0n ? 'Paid in full' : `₹${money(receipt.outstanding)} outstanding`}</span>
      <InvoiceLink shopId={shopId} invoice={receipt.invoice} />
    </div></article>}
    <LoadState loading={orders.isLoading} error={orders.error} empty={!queue.length} emptyMessage="No orders awaiting checkout or takeaway handoff.">
      {queue.map((order) => {
        const expanded = openOrderId === order.id
        return <article className="panel data-panel" key={order.id}>
          <div className="form-body">
            <h3>{order.orderNumber}</h3>
            <p>{readableStatus(order.type)} · {readableStatus(order.status)} · ₹{money(order.total)}</p>
            <button type="button" className="secondary-button" aria-expanded={expanded} onClick={() => setSelectedOrderId(expanded ? '' : order.id)}>
              {expanded ? 'Close checkout' : order.paymentCollected ? 'View payment' : 'Open checkout'}
            </button>
            {order.paymentCollected && <p>Paid in full</p>}
            {order.type === 'TAKEAWAY' && order.status === 'READY' && order.paymentCollected && <SlideConfirm label="Hand over order" busy={handoff.isPending} onConfirm={() => handoff.mutate(order.id)} />}
          </div>
          {expanded && <Checkout shopId={shopId} order={order} onPaid={setReceipt} />}
        </article>
      })}
    </LoadState>
  </>
}

type CashSession = { id: string; status: string; cashierId: string; openingBalance: string; expectedClosingBalance: string | null; difference: string | null; openedAt: string }
export function CashSessionPage({ shopId, userId }: { shopId: string; userId: string }) {
  const [amount, setAmount] = useState('')
  const qc = useQueryClient()
  const base = `/api/operations/${shopId}/cashier-sessions`
  const query = useQuery({ queryKey: ['cash-sessions', shopId], queryFn: () => apiClient<CashSession[]>(base) })
  const open = query.data?.some((session) => session.cashierId === userId && session.status === 'OPEN')
  const action = useMutation({ mutationFn: () => post(`${base}/${open ? 'close' : 'open'}`, open ? { actualClosingBalance: amount } : { openingBalance: amount }), onSuccess: () => {
    setAmount('')
    return qc.invalidateQueries({ queryKey: ['cash-sessions', shopId] })
  } })
  return <><PageHeader title="Cash sessions" /><ErrorNotice error={action.error} />
    <LoadState loading={query.isLoading} error={query.error} empty={false} emptyMessage="">
      <form className="panel data-panel" onSubmit={(event) => { event.preventDefault(); action.mutate() }}>
        <label>{open ? 'Counted closing cash' : 'Opening cash'}<input inputMode="decimal" required value={amount} onChange={(event) => setAmount(event.target.value)} /></label>
        <button className="primary-button" disabled={action.isPending}>{open ? 'Close drawer' : 'Open drawer'}</button>
      </form>
      <ul>{query.data?.map((session) => <li key={session.id}>{new Date(session.openedAt).toLocaleString()} · {readableStatus(session.status)} · Opening ₹{session.openingBalance}{session.difference !== null && ` · Expected ₹${session.expectedClosingBalance} · Difference ₹${session.difference}`}</li>)}</ul>
    </LoadState></>
}

type Refund = { id: string; amount: string; reason: string; status: string; paymentId: string }
type RefundPayment = { id: string; amount: string; status: string; methodCode: string; order: { orderNumber: string }; splitPayments: { methodCode: string }[] }

function RefundReview({ refund, payment, onReview, busy }: { refund: Refund; payment?: RefundPayment; onReview: (body: unknown) => void; busy: boolean }) {
  const methods = payment?.methodCode === 'SPLIT' ? [...new Set(payment.splitPayments.map((part) => part.methodCode))] : [payment?.methodCode ?? 'CASH']
  const [payoutMethod, setMethod] = useState(methods[0])
  const [payoutReference, setReference] = useState('')
  const [reason, setReason] = useState('')
  return <div className="settings-grid">
    <label>Review reason<input value={reason} onChange={(event) => setReason(event.target.value)} /></label>
    <label>Payout method<select value={payoutMethod} onChange={(event) => setMethod(event.target.value)}>{methods.map((method) => <option key={method}>{method}</option>)}</select></label>
    {['UPI', 'CARD'].includes(payoutMethod) && <label>Payout reference<input value={payoutReference} onChange={(event) => setReference(event.target.value)} /></label>}
    <button className="secondary-button" disabled={busy || reason.trim().length < 3} onClick={() => onReview({ decision: 'REJECTED', reason })}>Reject</button>
    <SlideConfirm label={`Record ₹${refund.amount} paid out`} busy={busy} disabled={reason.trim().length < 3 || (['UPI', 'CARD'].includes(payoutMethod) && !payoutReference.trim())} onConfirm={() => onReview({ decision: 'APPROVED', reason, payoutMethod, payoutReference: payoutReference || undefined })} />
  </div>
}

export function RefundPage({ shopId, canDecide }: { shopId: string; canDecide: boolean }) {
  const [paymentId, setPayment] = useState('')
  const [amount, setAmount] = useState('')
  const [reason, setReason] = useState('')
  const key = useRef<{ body: string; key: string } | undefined>(undefined)
  const qc = useQueryClient()
  const base = `/api/operations/${shopId}/refunds`
  const query = useQuery({ queryKey: ['refunds', shopId], queryFn: () => apiClient<{ payments: RefundPayment[]; refunds: Refund[] }>(base) })
  const refresh = () => qc.invalidateQueries({ queryKey: ['refunds', shopId] })
  const submit = useMutation({ mutationFn: () => {
    const body = JSON.stringify({ paymentId, amount, reason })
    if (key.current?.body !== body) key.current = { body, key: crypto.randomUUID() }
    return post(`${base}/${paymentId}/request`, { amount, reason }, key.current.key)
  }, onSuccess: () => { key.current = undefined; setAmount(''); setReason(''); return refresh() } })
  const review = useMutation({ mutationFn: ({ id, body }: { id: string; body: unknown }) => post(`${base}/${id}/approve`, body), onSuccess: refresh })
  return <><PageHeader title="Refunds" /><ErrorNotice error={submit.error || review.error} />
    <LoadState loading={query.isLoading} error={query.error} empty={false} emptyMessage="">
      <form className="panel data-panel" onSubmit={(event) => { event.preventDefault(); submit.mutate() }}>
        <label>Payment<select required value={paymentId} onChange={(event) => setPayment(event.target.value)}><option value="">Choose payment</option>{query.data?.payments.filter((payment) => ['SUCCEEDED', 'PARTIALLY_REFUNDED'].includes(payment.status)).map((payment) => <option key={payment.id} value={payment.id}>{payment.order.orderNumber} · ₹{payment.amount} · {payment.methodCode}</option>)}</select></label>
        <label>Refund amount<input inputMode="decimal" required value={amount} onChange={(event) => setAmount(event.target.value)} /></label>
        <label>Reason<input required minLength={3} value={reason} onChange={(event) => setReason(event.target.value)} /></label>
        <button className="primary-button" disabled={submit.isPending}>Request refund</button>
      </form>
      {query.data?.refunds.map((refund) => <article className="panel data-panel" key={refund.id}><strong>₹{refund.amount} · {readableStatus(refund.status)}</strong><p>{refund.reason}</p>
        {canDecide && refund.status === 'PENDING' && <RefundReview refund={refund} payment={query.data?.payments.find((payment) => payment.id === refund.paymentId)} busy={review.isPending} onReview={(body) => review.mutate({ id: refund.id, body })} />}
      </article>)}
    </LoadState></>
}
