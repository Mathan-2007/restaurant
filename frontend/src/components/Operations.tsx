import { useId, useState } from 'react'
import type { ReactNode } from 'react'

export function PageHeader({ title, subtitle, action }: { title: string; subtitle?: string; action?: ReactNode }) {
  return <header className="operation-page-heading">
    <div><h2>{title}</h2>{subtitle && <span>{subtitle}</span>}</div>
    {action}
  </header>
}

export function ErrorNotice({ error }: { error: unknown }) {
  if (!error) return null
  return <p className="error-banner" role="alert">{error instanceof Error ? error.message : 'The request failed.'}</p>
}

export function LoadState({ loading, error, empty, emptyMessage, children }: {
  loading: boolean
  error: unknown
  empty: boolean
  emptyMessage: string
  children: ReactNode
}) {
  if (loading) return <p className="loading-card" role="status">Loading…</p>
  if (error) return <ErrorNotice error={error} />
  if (empty) return <p className="empty-state">{emptyMessage}</p>
  return children
}

export function SlideConfirm({ label, busy, disabled, onConfirm }: {
  label: string
  busy?: boolean
  disabled?: boolean
  onConfirm: () => void
}) {
  const id = useId()
  const [position, setPosition] = useState(0)
  const [confirming, setConfirming] = useState(false)
  const locked = disabled || busy
  function commit() {
    if (locked) return
    setConfirming(false)
    setPosition(0)
    onConfirm()
  }

  return <div className="slide-confirm">
    <label htmlFor={id}>Slide to {label.toLowerCase()}</label>
    <input id={id} type="range" min="0" max="100" value={position} disabled={locked}
      onChange={(event) => setPosition(Number(event.currentTarget.value))}
      onPointerUp={(event) => {
        if (Number(event.currentTarget.value) >= 95) commit()
        else setPosition(0)
      }}
      onPointerCancel={() => setPosition(0)}
      onKeyDown={(event) => {
        if (event.key === 'Enter' && position >= 95) { event.preventDefault(); commit() }
      }} />
    {confirming
      ? <div className="inline-actions">
          <button type="button" className="primary-button compact" onClick={commit} disabled={locked}>{label}</button>
          <button type="button" className="secondary-button" onClick={() => setConfirming(false)}>Cancel</button>
        </div>
      : <button type="button" className="secondary-button" disabled={locked} onClick={() => setConfirming(true)}>
          {busy ? 'Saving…' : label}
        </button>}
  </div>
}

