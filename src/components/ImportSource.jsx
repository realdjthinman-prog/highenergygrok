import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '../lib/auth'
import { useImportStatus, useConnections } from '../lib/useSocialImport'
import { newCount } from '../lib/socialImport'
import { InstagramIcon, FacebookIcon, ExternalIcon, ImportIcon, ChevronRightIcon } from './Icons'

const dayLabel = (iso) => {
  const d = new Date(iso)
  return Number.isNaN(+d) ? '' : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'America/Detroit' })
}
const iconFor = (platform) => (platform === 'instagram' ? InstagramIcon : FacebookIcon)
const nameFor = (platform) => (platform === 'instagram' ? 'Instagram' : 'Facebook')

// Top of the review step for an imported post: where this flyer came from, with a link back to the post.
export function ImportSourceBanner({ source }) {
  if (!source) return null
  const Icon = iconFor(source.platform)
  return (
    <div className="flex items-center gap-3 rounded-control border border-primary/30 bg-primary/10 px-3.5 py-3" data-testid="import-banner">
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-raised text-brand"><Icon width="18" height="18" /></span>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold">From your {nameFor(source.platform)} post</p>
        <p className="text-xs leading-snug text-gray-400">Posted {dayLabel(source.posted_at)}. Publishing links the post to the event.</p>
      </div>
      {source.permalink && (
        <a href={source.permalink} target="_blank" rel="noopener noreferrer" className="touch shrink-0 gap-1 rounded-control px-3 text-xs font-semibold text-primary ring-1 ring-primary/40">View <ExternalIcon width="12" height="12" /></a>
      )}
    </div>
  )
}

// The post caption, kept apart on purpose. It is read-only context: the event's fields come from the flyer alone (only the
// year may be inferred), and a price or "Free" is never taken from a caption.
export default function ImportSourcePanel({ source }) {
  const [open, setOpen] = useState(false)
  if (!source) return null
  const text = String(source.caption || '').trim()
  const long = text.length > 140 || text.split('\n').length > 3
  return (
    <section className="rounded-card border border-dashed border-white/20 bg-white/[0.03] p-4" aria-label="From the post (for reference)" data-testid="import-caption">
      <h2 className="text-[13px] font-semibold text-gray-200">From the post <span className="font-normal text-gray-500">(for reference)</span></h2>
      <span className="mt-1.5 inline-block rounded-full bg-raised px-2 py-0.5 text-[10px] font-semibold text-gray-400">Not added to the event</span>
      {text
        ? <p className={`mt-2.5 whitespace-pre-line text-[13px] leading-relaxed text-gray-400 ${open ? '' : 'line-clamp-4'}`}>{text}</p>
        : <p className="mt-2.5 text-[13px] text-gray-500">This post has no caption.</p>}
      {long && <button type="button" onClick={() => setOpen(v => !v)} className="mt-1 min-h-[36px] text-xs font-semibold text-primary">{open ? 'Show less' : 'Show more'}</button>}
      <p className="mt-2 border-t border-white/10 pt-2.5 text-[11px] leading-relaxed text-gray-500">
        The event details above come from the flyer only. Nothing in this caption is copied into them. If the caption says something the flyer doesn’t, add it yourself under Edit.
      </p>
    </section>
  )
}

// /create, first step: a way into the import flow for people who can post (hidden while the feature is off).
export function ImportEntry() {
  const auth = useAuth()
  const status = useImportStatus(!!auth.user)
  const { conns } = useConnections(!!status?.enabled)
  if (!status?.enabled || conns === null) return null
  const n = newCount(conns)
  return (
    <Link to="/import" className="card flex min-h-[64px] items-center gap-3 p-3.5" data-testid="import-entry">
      <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-raised text-brand"><ImportIcon width="22" height="22" /></span>
      <div className="min-w-0 flex-1">
        <p className="font-medium">Import from Instagram or Facebook</p>
        <p className="text-xs text-gray-400">{conns.length === 0 ? 'Connect an account and turn your posts into events.' : n > 0 ? `${n} new flyer${n === 1 ? '' : 's'} waiting for you.` : 'Nothing new right now.'}</p>
      </div>
      {n > 0 && <span className="min-w-[22px] rounded-full bg-primary px-1.5 text-center text-[12px] font-bold leading-[22px] text-primary-foreground">{n}</span>}
      <ChevronRightIcon width="18" height="18" className="shrink-0 text-gray-400" />
    </Link>
  )
}
