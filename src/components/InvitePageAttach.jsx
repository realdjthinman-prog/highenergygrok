// Admin invites: optional "Attach their page". Pick DJ / Promoter / Venue, search, Attach; the attached page shows its flyer count
// and a strip of its flyers, with Remove. Calls onChange(page | null) and marks the row so saving sends the change.
import { useEffect, useRef, useState } from 'react'
import Avatar from './Avatar'
import { SearchIcon } from './Icons'
import { adminInvitePageSearch } from '../lib/adminInvites'
import { PAGE_KINDS, pageKindLabel } from '../lib/profileInvites'

const input = 'min-h-[44px] w-full rounded-control bg-raised px-3 text-base ring-1 ring-white/10 focus:outline-none focus:ring-brand/60'

export default function InvitePageAttach({ page, onChange }) {
  const [kind, setKind] = useState(page?.kind || 'promoter')
  const [q, setQ] = useState('')
  const [hits, setHits] = useState(null)
  const seq = useRef(0)
  useEffect(() => {
    const t = q.trim()
    if (t.length < 2) { setHits(null); return }
    const n = ++seq.current
    const id = setTimeout(() => { adminInvitePageSearch(kind, t).then(h => { if (n === seq.current) setHits(h) }, () => { if (n === seq.current) setHits([]) }) }, 250)
    return () => clearTimeout(id)
  }, [q, kind])
  return (
    <div className="space-y-2 rounded-control bg-black/20 p-3 ring-1 ring-white/10" data-testid="invite-attach">
      <div className="flex items-center justify-between"><p className="text-sm font-semibold">Attach their page</p><span className="text-xs text-gray-500">Optional</span></div>
      <div className="flex gap-1 rounded-full bg-raised p-1" role="tablist" aria-label="Page type">
        {PAGE_KINDS.map(k => (
          <button key={k} type="button" role="tab" aria-selected={kind === k} onClick={() => setKind(k)} data-testid={'attach-kind-' + k}
            className={'min-h-[36px] flex-1 rounded-full text-sm font-semibold ' + (kind === k ? 'bg-brand text-brand-fg' : 'text-gray-300')}>{pageKindLabel(k)}</button>
        ))}
      </div>
      <div className="relative">
        <SearchIcon width="16" height="16" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-gray-500" />
        <input value={q} onChange={e => setQ(e.target.value)} className={input + ' pl-9'} placeholder={pageKindLabel(kind) + ' name or @instagram'} aria-label="Search pages" autoComplete="off" data-testid="attach-search" />
      </div>
      {hits && hits.length === 0 && <p className="text-xs text-gray-400">No {pageKindLabel(kind)} page with that name.</p>}
      {hits && hits.length > 0 && (
        <ul className="overflow-hidden rounded-control ring-1 ring-white/10" data-testid="attach-results">
          {hits.map(h => {
            const on = page && page.id === h.page_id && page.kind === h.page_kind
            return (
              <li key={h.page_kind + h.page_id} className="flex items-center gap-3 border-t border-white/10 px-3 py-2 first:border-t-0">
                <Avatar url={h.image_url} name={h.name} size={36} />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold">{h.name}</p>
                  <p className="truncate text-[12px] text-gray-400">{pageKindLabel(h.page_kind)} · {h.events || 0} event{h.events === 1 ? '' : 's'}</p>
                </div>
                {on ? <span className="shrink-0 text-sm font-semibold text-brand" data-testid="attach-attached">✓ Attached</span>
                  : <button type="button" onClick={() => { onChange({ kind: h.page_kind, id: h.page_id, name: h.name, info: { event_count: h.events || 0, flyers: Array.isArray(h.flyers) ? h.flyers : [] } }); setQ(''); setHits(null) }} className="touch shrink-0 px-2 text-sm font-semibold" data-testid="attach-pick">Attach</button>}
              </li>
            )
          })}
        </ul>
      )}
      {page && (
        <div className="rounded-control bg-raised/70 p-3" data-testid="attach-preview">
          <div className="flex items-center gap-2">
            <p className="min-w-0 flex-1 truncate text-sm font-semibold">{page.name} {page.info && <span className="ml-1 rounded-full bg-brand/15 px-2 text-[11px] text-brand">{page.info.event_count || 0} flyer{page.info.event_count === 1 ? '' : 's'}</span>}</p>
            <button type="button" onClick={() => onChange(null)} className="shrink-0 text-xs text-gray-400" data-testid="attach-remove">Remove</button>
          </div>
          {page.info?.flyers?.length > 0 && (
            <div className="mt-2 flex gap-2 overflow-x-auto pb-1">
              {page.info.flyers.map(f => <img key={f.id} src={f.flyer_url} alt={f.title || ''} loading="lazy" className="h-20 w-16 shrink-0 rounded-md object-cover ring-1 ring-white/10" />)}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
