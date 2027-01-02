import { useEffect, useRef, useState } from 'react'
import { FlagIcon } from './FlagSheet'
import { createPortal } from 'react-dom'
import { formatDuration } from '../lib/recap'

// Fullscreen touch-swipeable lightbox for past-event recap photos & videos.
export default function RecapLightbox({ items, initialIndex = 0, canDeleteItem, onDelete, onReport, onClose }) {
  const [index, setIndex] = useState(Math.max(0, Math.min(initialIndex, items.length - 1)))
  const [deleting, setDeleting] = useState(false)
  const touchStartX = useRef(null)

  const total = items.length
  const current = items[index] || null

  useEffect(() => {
    if (!total) { onClose?.(); return }
    if (index >= total) setIndex(total - 1)
  }, [total, index, onClose])

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') onClose?.()
      else if (e.key === 'ArrowRight' && total > 1) setIndex(i => (i + 1) % total)
      else if (e.key === 'ArrowLeft' && total > 1) setIndex(i => (i - 1 + total) % total)
    }
    window.addEventListener('keydown', onKey)
    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      window.removeEventListener('keydown', onKey)
      document.body.style.overflow = prevOverflow
    }
  }, [total, onClose])

  if (!current) return null

  const prev = () => setIndex(i => (i - 1 + total) % total)
  const next = () => setIndex(i => (i + 1) % total)

  async function handleDelete() {
    if (!onDelete || deleting) return
    if (!window.confirm('Remove this recap item?')) return
    setDeleting(true)
    try {
      await onDelete(current.id)
    } finally {
      setDeleting(false)
    }
  }

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Recap media viewer"
      data-testid="recap-lightbox"
      className="fixed inset-0 z-50 flex flex-col bg-black/95 text-white backdrop-blur-md"
      onTouchStart={(e) => { touchStartX.current = e.touches?.[0]?.clientX ?? null }}
      onTouchEnd={(e) => {
        if (touchStartX.current == null || total <= 1) return
        const dx = (e.changedTouches?.[0]?.clientX ?? touchStartX.current) - touchStartX.current
        touchStartX.current = null
        if (dx < -50) next()
        else if (dx > 50) prev()
      }}
    >
      {/* Top bar */}
      <div className="flex shrink-0 items-center justify-between gap-3 px-4 py-3">
        <div className="flex min-w-0 items-center gap-2.5">
          {current.uploader_avatar ? (
            <img src={current.uploader_avatar} alt="" className="h-8 w-8 shrink-0 rounded-full object-cover ring-1 ring-white/20" />
          ) : (
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-white/10 text-xs font-semibold uppercase text-brand">
              {String(current.uploader_name || 'A').slice(0, 1)}
            </span>
          )}
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold">{current.uploader_name || 'Attendee'}</p>
            <p className="text-[11px] text-white/60">
              {index + 1} / {total}
              {current.media_type === 'video' && current.duration ? ` · ${formatDuration(current.duration)}` : ''}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {onReport && (
            <button
              type="button"
              onClick={() => onReport(current)}
              data-testid="lightbox-report"
              className="inline-flex min-h-[40px] items-center rounded-control border border-white/15 bg-white/10 px-3 text-xs font-semibold text-white/90 hover:border-brand/50 hover:text-brand"
            >
              <FlagIcon width="14" height="14" /> Report
            </button>
          )}
          {canDeleteItem?.(current) && (
            <button
              type="button"
              disabled={deleting}
              onClick={handleDelete}
              data-testid="lightbox-delete"
              className="inline-flex min-h-[40px] items-center rounded-control border border-red-400/30 bg-red-500/15 px-3 text-xs font-semibold text-red-200 hover:bg-red-500/25 disabled:opacity-50"
            >
              {deleting ? 'Removing…' : 'Remove'}
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="Close viewer"
            data-testid="lightbox-close"
            className="inline-flex h-10 w-10 items-center justify-center rounded-full bg-white/10 text-lg text-white hover:bg-white/20"
          >
            ✕
          </button>
        </div>
      </div>

      {/* Main media */}
      <div className="relative flex min-h-0 flex-1 items-center justify-center px-3 py-2">
        {total > 1 && (
          <button
            type="button"
            onClick={prev}
            aria-label="Previous item"
            className="hidden sm:inline-flex absolute left-4 z-10 h-11 w-11 items-center justify-center rounded-full bg-white/10 text-xl text-white hover:bg-white/20"
          >
            ‹
          </button>
        )}
        {current.media_type === 'audio' ? (
          <div className="flex w-full max-w-sm flex-col items-center gap-4 rounded-xl bg-zinc-900 px-6 py-8 text-center text-white" data-testid="recap-lightbox-audio">
            <p className="text-sm font-semibold">{current.caption || current.title || 'Live audio'}</p>
            <audio key={current.id} src={current.url} controls preload="metadata" className="w-full" />
          </div>
        ) : current.media_type === 'video' ? (
          <video
            key={current.id}
            src={current.url}
            poster={current.poster_url || current.thumbnail_url || undefined}
            controls
            playsInline
            autoPlay
            className="max-h-full max-w-full rounded-xl bg-black shadow-2xl"
          />
        ) : (
          <img
            key={current.id}
            src={current.url}
            alt={current.caption || 'Event recap photo'}
            className="max-h-full max-w-full rounded-xl object-contain shadow-2xl"
          />
        )}
        {total > 1 && (
          <button
            type="button"
            onClick={next}
            aria-label="Next item"
            className="hidden sm:inline-flex absolute right-4 z-10 h-11 w-11 items-center justify-center rounded-full bg-white/10 text-xl text-white hover:bg-white/20"
          >
            ›
          </button>
        )}
      </div>

      {/* Caption footer */}
      {current.caption && (
        <div className="shrink-0 border-t border-white/10 bg-black/60 px-4 py-3 text-center">
          <p className="mx-auto max-w-xl text-sm text-white/90">{current.caption}</p>
        </div>
      )}
    </div>,
    document.body,
  )
}
