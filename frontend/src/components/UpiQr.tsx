import { useId, useRef, useState } from 'react'

type UpiQrProps = {
  url: string
  merchantName: string
  upiId: string
  amount: string
  orderNumber: string
}

export function UpiQr({ url, merchantName, upiId, amount, orderNumber }: UpiQrProps) {
  const dialog = useRef<HTMLDialogElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const heading = useId()
  const [opened, setOpened] = useState(false)
  const [imageState, setImageState] = useState<'loading' | 'ready' | 'error'>('loading')
  const [printError, setPrintError] = useState('')

  function printQr() {
    const preview = window.open('', '_blank', 'popup,width=460,height=580')
    if (!preview) {
      setPrintError('Allow pop-ups for this site to print the QR code.')
      return
    }
    preview.opener = null
    setPrintError('')
    const doc = preview.document
    doc.title = 'UPI payment · ' + orderNumber
    const style = doc.createElement('style')
    style.textContent = 'body{font:16px system-ui,sans-serif;margin:20px;text-align:center}p{margin:6px 0;overflow-wrap:anywhere}img{display:block;margin:12px auto;width:54mm;height:54mm;max-width:100%}'
    doc.head.append(style)
    const title = doc.createElement('h1')
    title.textContent = 'Pay ₹' + amount + ' by UPI'
    const merchant = doc.createElement('p')
    merchant.textContent = merchantName
    const address = doc.createElement('p')
    address.textContent = upiId
    const order = doc.createElement('p')
    order.textContent = orderNumber
    const image = doc.createElement('img')
    image.alt = 'UPI QR code'
    image.addEventListener('load', () => {
      preview.focus()
      preview.print()
    }, { once: true })
    image.addEventListener('error', () => {
      const error = doc.createElement('p')
      error.textContent = 'The QR code could not be loaded. Close this window and refresh checkout.'
      image.replaceWith(error)
    }, { once: true })
    doc.body.append(title, merchant, address, image, order)
    image.src = new URL(url, window.location.href).href
  }

  return <>
    <button type="button" className="secondary-button" ref={trigger} onClick={() => {
      setOpened(true)
      dialog.current?.showModal()
    }}>Show customer QR · ₹{amount}</button>
    <dialog ref={dialog} aria-labelledby={heading} onClose={() => {
      setOpened(false)
      setImageState('loading')
      setPrintError('')
      trigger.current?.focus()
    }} style={{ border: '1px solid #e5e7eb', borderRadius: 16, maxWidth: 'min(92vw, 440px)', overflowWrap: 'anywhere', padding: 24, textAlign: 'center' }}>
      <h3 id={heading}>Pay ₹{amount} by UPI</h3>
      <p>{merchantName} · {upiId}</p>
      <p>Scan with your UPI app and check the recipient before paying.</p>
      {opened && <>
        {imageState === 'loading' && <p role="status">Loading QR code…</p>}
        {imageState === 'error' && <p role="alert">The QR code could not be loaded. Close this display and refresh checkout.</p>}
        <img src={url} alt={'UPI QR code for ' + orderNumber} width={240} height={240}
          hidden={imageState === 'error'} style={{ margin: '12px auto', maxWidth: '100%', objectFit: 'contain' }}
          onLoad={() => setImageState('ready')} onError={() => setImageState('error')} />
      </>}
      <p>{orderNumber}</p>
      {printError && <p role="alert">{printError}</p>}
      <div className="inline-actions" style={{ justifyContent: 'center' }}>
        <button type="button" className="secondary-button" onClick={printQr} disabled={imageState !== 'ready'}>Print QR</button>
        <button type="button" className="primary-button compact" onClick={() => dialog.current?.close()}>Close</button>
      </div>
    </dialog>
  </>
}
