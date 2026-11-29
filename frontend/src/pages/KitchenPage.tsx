import { readableStatus } from '../services/display'
import { useEffect, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { apiClient, post } from '../services/apiClient'
import { ErrorNotice, LoadState, PageHeader } from '../components/Operations'

type Ticket = { id: string; revisionNumber: number; status: string; createdAt: string; order: { id: string; orderNumber: string; version: number; status: string }; items: { id: string; name: string; quantity: number; instructions?: string; changeType: string; status: string }[] }
const next: Record<string, string> = { NEW: 'ACCEPTED', EDITED: 'ACCEPTED', ACCEPTED: 'PREPARING', PREPARING: 'READY', PARTIALLY_READY: 'READY' }
const alerts = [
  { event: 'order.created', label: 'New orders', frequency: 620 },
  { event: 'order.updated', label: 'Edited orders', frequency: 410 },
  { event: 'order.cancelled', label: 'Cancelled orders', frequency: 260 },
] as const

function playAlert(context: AudioContext, frequency: number) {
  const note = context.createOscillator()
  const volume = context.createGain()
  note.frequency.value = frequency
  volume.gain.value = .12
  note.connect(volume).connect(context.destination)
  note.onended = () => { note.disconnect(); volume.disconnect() }
  note.start()
  note.stop(context.currentTime + .24)
}

export function KitchenPage({ shopId, page, liveEvent }: { shopId: string; page: string; liveEvent?: { name: string; eventId?: string } }) {
  const client = useQueryClient()
  const query = useQuery({ queryKey: ['kitchen-page', shopId], queryFn: () => apiClient<Ticket[]>(`/api/kitchen/${shopId}/tickets`) })
  const audio = useRef<AudioContext | undefined>(undefined)
  const [sound, setSound] = useState(false)
  const [audioError, setAudioError] = useState('')
  const [disabledAlerts, setDisabledAlerts] = useState<string[]>([])
  const playedEvent = useRef(liveEvent)
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 15000)
    return () => window.clearInterval(timer)
  }, [])
  useEffect(() => {
    const seen = playedEvent.current === liveEvent || (liveEvent?.eventId && playedEvent.current?.eventId === liveEvent.eventId)
    playedEvent.current = liveEvent
    const context = audio.current
    const alert = alerts.find(({ event }) => event === liveEvent?.name)
    if (seen || !sound || context?.state !== 'running' || !alert || disabledAlerts.includes(alert.event)) return
    playAlert(context, alert.frequency)
  }, [disabledAlerts, liveEvent, sound])
  useEffect(() => () => { void audio.current?.close(); audio.current = undefined }, [])
  async function enableAudio() {
    try {
      audio.current ??= new AudioContext()
      await audio.current.resume()
      setAudioError('')
      return audio.current
    } catch {
      setAudioError('Audio is unavailable. Check browser audio settings and try again.')
    }
  }
  const action = useMutation({
    mutationFn: ({ ticket, status, itemId }: { ticket: Ticket; status?: string; itemId?: string }) => post(`/api/kitchen/${shopId}/tickets/${ticket.id}/${itemId ? `items/${itemId}/ready` : status ? 'status' : 'print'}`, status ? { status } : undefined),
    onSuccess: () => client.invalidateQueries({ queryKey: ['kitchen-page', shopId] }),
  })
  const tickets = query.data?.filter((ticket) => page === 'Preparing' ? ['PREPARING', 'PARTIALLY_READY'].includes(ticket.status) : page === 'Ready' ? ticket.status === 'READY' : true) ?? []
  return <><PageHeader title={page} action={<button className="secondary-button" aria-pressed={sound} onClick={async () => {
    if (sound) { setSound(false); return }
    if (await enableAudio()) setSound(true)
  }}>{sound ? 'Mute alerts' : 'Enable sound alerts'}</button>} />
  <details className="panel finance-note"><summary>Alert sounds</summary>
    {alerts.map((alert) => <div className="inline-actions" key={alert.event}>
      <label><input type="checkbox" checked={!disabledAlerts.includes(alert.event)} onChange={(event) => {
        const enabled = event.target.checked
        setDisabledAlerts((current) => enabled ? current.filter((name) => name !== alert.event) : [...current, alert.event])
      }} /> {alert.label}</label>
      <button className="secondary-button" onClick={async () => {
        const context = await enableAudio()
        if (context) playAlert(context, alert.frequency)
      }} aria-label={`Preview sound for ${alert.label.toLowerCase()}`}>Preview</button>
    </div>)}
  </details>
  {audioError && <p role="alert">{audioError}</p>}
  <ErrorNotice error={action.error} />
  <LoadState loading={query.isLoading} error={query.error} empty={!tickets.length} emptyMessage="No kitchen tickets in this queue.">
    <section className="kitchen-grid">{tickets.map((ticket) => {
      const status = next[ticket.status]
      const age = Math.max(0, Math.floor((now - new Date(ticket.createdAt).getTime()) / 60000))
      return <article className="kitchen-card" key={ticket.id}><header><div><strong>{ticket.revisionNumber > 1 ? 'Edited · ' : ''}{ticket.order.orderNumber}</strong><small>Revision {ticket.revisionNumber} · {age} min{age > 30 && status ? ' · Delayed' : ''}</small></div><span className="status-chip">{readableStatus(ticket.status)}</span></header>
      <div className="kitchen-items">{ticket.items.map((item) => <div key={item.id}><b>{item.quantity}×</b><span>{item.name}{item.instructions && <small>{item.instructions}</small>}</span><span>{item.changeType !== 'UNCHANGED' && readableStatus(item.changeType)} {item.status === 'READY' && 'Ready'}</span>{ticket.revisionNumber === ticket.order.version && ['PREPARING', 'PARTIALLY_READY'].includes(ticket.status) && item.changeType !== 'REMOVED' && item.status !== 'READY' && <button className="secondary-button" disabled={action.isPending} onClick={() => action.mutate({ ticket, itemId: item.id })}>Item ready</button>}</div>)}</div>
      <footer>{status && ticket.revisionNumber === ticket.order.version && !['COMPLETED', 'CANCELLED', 'SERVED', 'AWAITING_PAYMENT'].includes(ticket.order.status) && <button className="primary-button compact" disabled={action.isPending} onClick={() => action.mutate({ ticket, status })}>{status === 'ACCEPTED' ? 'Accept' : status === 'PREPARING' ? 'Start preparing' : 'Mark ready'}</button>}
      <button className="secondary-button" disabled={action.isPending} onClick={() => action.mutate({ ticket })}>Queue reprint</button></footer></article>
    })}</section>
  </LoadState></>
}
