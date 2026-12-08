import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { InstagramIcon, WhatsAppIcon } from './Icons'
import {
  layoutShareArc,
  shareArcExitMs,
  SHARE_ARC_IN_MS,
  SHARE_ARC_OUT_MS,
  SHARE_ARC_STAGGER_MS,
  SHARE_ARC_OUT_STAGGER_MS,
} from '../lib/shareArc'

const svg = (d) => (p) => (<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" width="26" height="26" aria-hidden="true" {...p}>{d}</svg>)
const SendIcon = svg(<><path d="M21 3 10.5 13.5" /><path d="M21 3l-6.5 18-4-7.5L3 9.5 21 3Z" /></>)
const DownloadIcon = svg(<><path d="M12 4v11M8 11l4 4 4-4" /><path d="M5 19h14" /></>)
const LinkIcon = svg(<><path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1" /><path d="M14 10a4 4 0 0 0-5.7 0l-3 3A4 4 0 0 0 11 18.7l1-1" /></>)

// The ways to send an event out (Send, Save when there is a flyer, Copy link and WhatsApp), as
// 52px glassy circles on a shallow arc that bubbles out of the Share pill (replaces
// the old bottom sheet and the vertical stack). Instagram Story is not in this menu.
// Anchored inside the Share wrap; positions are measured from the pill and clamped
// to the viewport with a 12px margin. The caller owns the scrim and the open flag;
// we play the exit animation before calling onExited so the icons collapse back into Share.
// Escape closes it and focus returns to the Share pill.
export default function ShareFloat({
  open,
  hasFlyer,
  originRef,
  onFriend,
  onSave,
  onCopy,
  onSocial,
  onWhatsApp,
  onClose,
  onExited,
  returnFocusRef,
}) {
  const first = useRef(null)
  const wrapRef = useRef(null)
  const [phase, setPhase] = useState('in') // 'in' | 'out'
  const [spots, setSpots] = useState([])
  const reduced = useRef(typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)
  const items = [
    { key: 'friend', label: 'Send to a friend', Icon: SendIcon, run: onFriend },
    hasFlyer && { key: 'save', label: 'Save to Photos', Icon: DownloadIcon, run: onSave },
    { key: 'copy', label: 'Copy link', Icon: LinkIcon, run: onCopy },
    // owners / admins with sharing switched on: post this event to their own Instagram / Facebook
    onSocial && { key: 'social', label: 'Post to Instagram and Facebook', Icon: (p) => <InstagramIcon width="26" height="26" {...p} />, run: onSocial },
    // opens WhatsApp with the name, date, venue and link ready; the link card (picture, name, date, venue) comes from /e/<id>
    onWhatsApp && { key: 'whatsapp', label: 'Share on WhatsApp', Icon: (p) => <WhatsAppIcon width="26" height="26" {...p} />, run: onWhatsApp },
  ].filter(Boolean)

  const measure = () => {
    const originEl = originRef?.current
    const wrapEl = wrapRef.current
    if (!originEl || !wrapEl) return
    const origin = originEl.getBoundingClientRect()
    const wrap = wrapEl.getBoundingClientRect()
    const header = document.querySelector('header')
    const topMin = Math.max(12, Math.round((header?.getBoundingClientRect().bottom ?? 0) + 8))
    const pts = layoutShareArc({
      count: items.length,
      origin: { left: origin.left, top: origin.top, width: origin.width, height: origin.height },
      viewport: { width: window.innerWidth, height: window.innerHeight },
      topMin,
    })
    setSpots(pts.map((p) => ({
      left: p.x - wrap.left,
      top: p.y - wrap.top,
      fromX: p.fromX,
      fromY: p.fromY,
    })))
  }

  useLayoutEffect(() => { measure() }, [items.length, open])

  useEffect(() => {
    const onWin = () => measure()
    window.addEventListener('resize', onWin)
    window.visualViewport?.addEventListener('resize', onWin)
    return () => {
      window.removeEventListener('resize', onWin)
      window.visualViewport?.removeEventListener('resize', onWin)
    }
  }, [items.length])

  // Play the collapse when the caller asks us to close, then tell it we are gone.
  useEffect(() => {
    if (open) { setPhase('in'); return undefined }
    setPhase('out')
    if (reduced.current) {
      onExited?.()
      return undefined
    }
    const t = setTimeout(() => onExited?.(), shareArcExitMs(items.length) + 40)
    return () => clearTimeout(t)
  }, [open, items.length, onExited])

  // Focus the first icon once the arc has been measured and the buttons exist.
  // The Share pill still holds focus from the tap that opened us, so we take it
  // in layout (before paint) and again on a microtask in case that click settles later.
  useLayoutEffect(() => {
    if (!spots.length) return undefined
    first.current?.focus({ preventScroll: true })
    queueMicrotask(() => first.current?.focus({ preventScroll: true }))
  }, [spots.length])
  useEffect(() => {
    if (!spots.length) return undefined
    const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose() } }
    window.addEventListener('keydown', onKey, true)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      returnFocusRef?.current?.focus?.({ preventScroll: true })
    }
  }, [spots.length, onClose, returnFocusRef])

  const n = items.length
  const inMs = SHARE_ARC_IN_MS
  const outMs = SHARE_ARC_OUT_MS
  const inStagger = SHARE_ARC_STAGGER_MS
  const outStagger = SHARE_ARC_OUT_STAGGER_MS

  return (
    <div
      id="share-float"
      ref={wrapRef}
      role="group"
      aria-label="Share options"
      data-testid="share-float"
      data-state={phase}
      className="pointer-events-none absolute left-0 top-0 z-10"
    >
      {spots.map((s, i) => {
        const it = items[i]
        if (!it) return null
        const delay = phase === 'out' ? (n - 1 - i) * outStagger : i * inStagger
        const duration = phase === 'out' ? outMs : inMs
        return (
          <div
            key={it.key}
            className="share-arc-item pointer-events-auto absolute"
            style={{
              left: s.left,
              top: s.top,
              '--from-x': `${s.fromX}px`,
              '--from-y': `${s.fromY}px`,
              animationDuration: `${duration}ms`,
              animationDelay: `${delay}ms`,
            }}
          >
            <button
              ref={i === 0 ? first : undefined}
              type="button"
              aria-label={it.label}
              title={it.label}
              data-testid={`float-${it.key}`}
              onClick={() => { it.run(); onClose() }}
              className="share-arc-btn no-press"
            >
              <it.Icon />
            </button>
          </div>
        )
      })}
    </div>
  )
}

