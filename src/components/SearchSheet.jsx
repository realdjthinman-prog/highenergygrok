import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useNavigate } from 'react-router-dom'
import { useExit } from './FloatSheet'
import { SearchIcon, CloseIcon, ChevronRightIcon } from './Icons'
import { loadEvents } from '../lib/events'
import { matches } from '../lib/searchMatch'
import { eventTitle } from '../lib/text'
import { cardDateLine } from '../lib/eventTime'
import { sortSearchResults } from '../lib/searchSheetSort'
import { openSearch, showResults, setQuery as setStoreQuery } from '../lib/eventSearch'
import FlyerImage from './FlyerImage'

// Search from any page but the events screen. A bottom sheet with a search field (focused at once) and result rows
// (flyer thumbnail, title, date). A row opens that event on the events screen; "See all" opens the events screen filtered
// by the same query (the events page's own search store).
const MAX_ROWS = 6
let cache = null

export default function SearchSheet({ onClose }) {
  const [closing, close] = useExit(onClose, 170)
  const [events, setEvents] = useState(cache || [])
  const [q, setQ] = useState('')
  const input = useRef(null)
  const nav = useNavigate()
  useEffect(() => {
    if (!cache) loadEvents().then(r => { cache = r.events || []; setEvents(cache) })
    // iOS only opens the keyboard for focus inside the tap; focus again on the next frame to be sure.
    input.current?.focus({ preventScroll: true })
    const id = requestAnimationFrame(() => input.current?.focus({ preventScroll: true }))
    const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); close() } }
    window.addEventListener('keydown', onKey)
    // keep the sheet above the phone keyboard
    const vv = window.visualViewport
    const onVV = () => { const kb = Math.max(0, window.innerHeight - vv.height - vv.offsetTop); document.documentElement.style.setProperty('--kb', `${kb}px`) }
    vv?.addEventListener('resize', onVV); vv?.addEventListener('scroll', onVV); onVV()
    return () => { cancelAnimationFrame(id); window.removeEventListener('keydown', onKey); vv?.removeEventListener('resize', onVV); vv?.removeEventListener('scroll', onVV); document.documentElement.style.removeProperty('--kb') }
  }, [close])

  const needle = q.trim().toLowerCase()
  const hits = useMemo(() => {
    if (!needle) return []
    return sortSearchResults(events.filter(e => matches(e, needle)))
  }, [events, needle])
  const shown = hits.slice(0, MAX_ROWS)

  const openEvent = (id) => { nav(`/?focus=${encodeURIComponent(id)}`) }
  // Phones: the events screen opens with the results sheet; desktop: with its header search filtering the feed.
  const seeAll = () => { setStoreQuery(q.trim()); if (window.matchMedia?.('(min-width: 768px)').matches) openSearch(); else showResults(); nav('/') }

  return createPortal(
    <>
      <div className={`float-sheet-dim ${closing ? 'is-closing' : ''}`} onClick={close} aria-hidden="true" data-testid="search-sheet-dim" />
      <div role="dialog" aria-modal="true" aria-label="Search events" data-testid="search-sheet" className={`float-sheet search-sheet ${closing ? 'is-closing' : ''}`}>
        <div className="relative mb-1.5 flex h-6 items-center justify-center">
          <div className="h-1 w-10 rounded-full bg-white/25" aria-hidden="true" />
          <button type="button" onClick={close} className="absolute -right-2 top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full text-white/60" aria-label="Close"><CloseIcon width="20" height="20" /></button>
        </div>
        <form role="search" className="flex items-center gap-2 rounded-full bg-white/[0.06] pl-3.5 pr-1 ring-1 ring-white/10 focus-within:ring-brand/60" onSubmit={(e) => { e.preventDefault(); if (hits.length) seeAll() }}>
          <SearchIcon width="18" height="18" className="shrink-0 text-white/60" />
          <input ref={input} type="search" enterKeyHint="search" value={q} onChange={(e) => setQ(e.target.value)} autoFocus
            placeholder="Events, venues, performers" aria-label="Search events, venues, performers" data-testid="search-sheet-input"
            className="h-11 min-w-0 flex-1 bg-transparent text-base text-white outline-none placeholder:text-white/50 [&::-webkit-search-cancel-button]:appearance-none" />
          {q && (
            <button type="button" onClick={() => { setQ(''); input.current?.focus() }} aria-label="Clear search" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-white/60">
              <CloseIcon width="16" height="16" />
            </button>
          )}
        </form>

        <div className="search-sheet-list mt-2">
          {!needle ? null : shown.length === 0 ? (
            <p className="px-2 py-8 text-center text-sm text-white/55" data-testid="search-sheet-none">No events match “{q.trim()}”.</p>
          ) : (
            <ul className="divide-y divide-white/[0.06]">
              {shown.map(ev => {
                const when = cardDateLine(ev)
                return (
                  <li key={ev.id}>
                    <button type="button" onClick={() => openEvent(ev.id)} data-testid="search-sheet-row" className="flex w-full items-center gap-3 rounded-xl px-1.5 py-2 text-left active:bg-white/[0.05]">
                      <span className="block h-[60px] w-[48px] shrink-0 overflow-hidden rounded-lg bg-zinc-800">
                        <FlyerImage src={ev.flyer_url} alt="" className="h-full w-full object-cover" />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-display text-[15px] font-bold uppercase tracking-wide text-white">{eventTitle(ev)}</span>
                        {when && <span className="mt-0.5 block truncate text-[13px] text-primary">{when}</span>}
                      </span>
                      <ChevronRightIcon width="18" height="18" className="shrink-0 text-white/35" />
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
        </div>

        {needle && hits.length > 0 && (
          <button type="button" onClick={seeAll} data-testid="search-sheet-see-all"
            className="mt-2 flex min-h-[46px] w-full items-center justify-center gap-1.5 rounded-full bg-brand font-bold text-brand-fg">
            See all <span className="tabular-nums opacity-80">({hits.length})</span>
            <ChevronRightIcon width="18" height="18" />
          </button>
        )}
      </div>
    </>,
    document.body,
  )
}
