// Small shared pieces for the admin share screen (dark + gold glass, 44px touch targets).
import { useEffect, useRef, useState } from 'react'
import { flyerSrc } from '../../lib/flyer'
import { formatDay, formatTimeRange } from '../../lib/eventTime'

export const PLATFORM_LABEL = { facebook: 'Facebook Page', instagram: 'Instagram' }
export const KIND_LABEL = { photo: 'single photo', carousel: 'carousel', album: 'multi-photo post' }

// The whole flyer, letterboxed on a blurred copy of itself. Never cropped.
export function Letterbox({ url, slideUrl, alt = '', ratio = '4 / 5', w = 480, className = '', eager = false }) {
  if (slideUrl) return <img src={slideUrl} alt={alt} className={`block w-full ${className}`} style={{ aspectRatio: ratio, objectFit: 'contain', background: '#000' }} loading={eager ? 'eager' : 'lazy'} />
  const src = flyerSrc(url, { w })
  return (
    <div className={`relative overflow-hidden bg-black ${className}`} style={{ aspectRatio: ratio }}>
      {src && <img src={flyerSrc(url, { w: 320 })} alt="" aria-hidden="true" className="absolute inset-0 h-full w-full scale-125 object-cover opacity-70 blur-xl" loading={eager ? 'eager' : 'lazy'} />}
      <div className="absolute inset-0 bg-black/35" />
      {src && <img src={src} alt={alt} className="relative h-full w-full object-contain" loading={eager ? 'eager' : 'lazy'} draggable="false" />}
    </div>
  )
}

export const whenLine = (c) => [formatDay(c?.event_date), formatTimeRange(c?.start_time, c?.end_time)].filter(Boolean).join(' · ')

export function Pill({ active, children, className = '', ...p }) {
  return (
    <button type="button" aria-pressed={active} {...p}
      className={`press touch shrink-0 gap-1 rounded-full px-3 text-sm ${active ? 'bg-brand font-semibold text-brand-fg' : 'bg-white/[0.06] text-gray-100 ring-1 ring-white/10'} ${className}`}>
      {children}
    </button>
  )
}

export function Section({ title, aside, children, className = '', ...p }) {
  return (
    <section className={`card p-3 sm:p-4 ${className}`} {...p}>
      {(title || aside) && <div className="mb-2.5 flex min-h-[28px] items-center justify-between gap-2"><h2 className="font-display text-base font-bold tracking-tight">{title}</h2>{aside}</div>}
      {children}
    </section>
  )
}

export function Notice({ tone = 'info', children, action }) {
  const T = { info: 'bg-white/[0.05] text-gray-200 ring-white/10', warn: 'bg-amber-500/10 text-amber-200 ring-amber-400/30', error: 'bg-red-500/10 text-red-200 ring-red-400/30', ok: 'bg-brand/10 text-brand ring-brand/30' }
  return (
    <div role={tone === 'error' ? 'alert' : 'status'} className={`flex flex-wrap items-center gap-2 rounded-control px-3 py-2.5 text-sm ring-1 ${T[tone]}`}>
      <div className="min-w-0 flex-1 basis-56">{children}</div>{action}
    </div>
  )
}

export function Confirm({ open, title, body, confirmLabel = 'Confirm', busy, onCancel, onConfirm }) {
  const ref = useRef(null)
  useEffect(() => { if (open) ref.current?.focus() }, [open])
  if (!open) return null
  return (
    <div className="fixed inset-0 z-[80] flex items-end justify-center bg-black/60 p-3 backdrop-blur-sm sm:items-center" role="presentation" onClick={onCancel}>
      <div role="alertdialog" aria-modal="true" aria-labelledby="as-confirm-title" className="glass w-full max-w-md animate-sheet-in rounded-card p-5 ring-1 ring-brand/30" onClick={e => e.stopPropagation()}>
        <h2 id="as-confirm-title" className="font-display text-lg font-bold">{title}</h2>
        <div className="mt-2 text-sm text-gray-300">{body}</div>
        <div className="mt-5 flex gap-2">
          <button type="button" onClick={onCancel} className="touch flex-1 rounded-control bg-raised">Cancel</button>
          <button ref={ref} type="button" disabled={busy} onClick={onConfirm} className="touch flex-1 rounded-control bg-brand font-bold text-brand-fg disabled:opacity-60">{busy ? 'Working…' : confirmLabel}</button>
        </div>
      </div>
    </div>
  )
}

// "Tue, Dec 8, 4:00 PM EST" in Detroit time.
export function detroitTime(iso) {
  if (!iso) return ''
  return new Intl.DateTimeFormat('en-US', { timeZone: 'America/Detroit', weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' }).format(new Date(iso))
}

export function useCopied() {
  const [copied, setCopied] = useState(false)
  const t = useRef(0)
  return [copied, () => { setCopied(true); clearTimeout(t.current); t.current = setTimeout(() => setCopied(false), 1600) }]
}
