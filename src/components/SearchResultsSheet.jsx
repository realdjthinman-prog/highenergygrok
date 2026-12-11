import { useEffect } from 'react'
import { createPortal } from 'react-dom'
import { useExit } from './FloatSheet'
import { SearchIcon, CloseIcon, ChevronRightIcon } from './Icons'
import { eventTitle } from '../lib/text'
import { cardDateLine } from '../lib/eventTime'
import FlyerImage from './FlyerImage'

// Phones, events screen: after you submit a search the search bar goes away and the matches open here, a bottom sheet with a
// scrolling list (flyer thumbnail, title, date, venue). Tap a row = close the sheet and jump the carousel to that event's card.
// The query pill at the top reopens the search bar to change it; ✕ / tap outside / Escape leaves search.
export default function SearchResultsSheet({ query, hits, onPick, onEdit, onClose }) {
  const [closing, close] = useExit(onClose, 170)
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); close() } }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [close])
  return createPortal(
    <>
      <div className={`float-sheet-dim ${closing ? 'is-closing' : ''}`} onClick={close} aria-hidden="true" data-testid="results-dim" />
      <div role="dialog" aria-modal="true" aria-label={`Search results for ${query}`} data-testid="search-results" className={`float-sheet search-sheet results-sheet ${closing ? 'is-closing' : ''}`}>
        <div className="relative mb-1.5 flex h-6 items-center justify-center">
          <div className="h-1 w-10 rounded-full bg-white/25" aria-hidden="true" />
          <button type="button" onClick={close} className="absolute -right-2 top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full text-white/60" aria-label="Close search" data-testid="results-close"><CloseIcon width="20" height="20" /></button>
        </div>
        <button type="button" onClick={onEdit} aria-label={`Search: ${query}. Change search`} data-testid="results-query"
          className="flex h-11 w-full items-center gap-2 rounded-full bg-white/[0.06] pl-3.5 pr-3 text-left ring-1 ring-white/10">
          <SearchIcon width="18" height="18" className="shrink-0 text-white/60" />
          <span className="min-w-0 flex-1 truncate text-base text-white">{query}</span>
          <span className="shrink-0 tabular-nums text-sm text-white/50" data-testid="results-count">{hits.length}</span>
        </button>
        <div className="search-sheet-list mt-2">
          {hits.length === 0 ? (
            <p className="px-2 py-8 text-center text-sm text-white/55" data-testid="results-none">No events match “{query}”.</p>
          ) : (
            <ul className="divide-y divide-white/[0.06]">
              {hits.map(ev => {
                const when = cardDateLine(ev)
                const venue = String(ev.venue || '').trim()
                const title = eventTitle(ev)
                return (
                  <li key={ev.id}>
                    <button type="button" onClick={() => onPick(ev.id)} data-testid="results-row" className="flex w-full items-center gap-3 rounded-xl px-1.5 py-2 text-left active:bg-white/[0.05]">
                      <span className="block h-[64px] w-[50px] shrink-0 overflow-hidden rounded-lg bg-zinc-800">
                        <FlyerImage src={ev.flyer_url} alt="" className="h-full w-full object-cover" />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-display text-[15px] font-bold uppercase tracking-wide text-white">{title}</span>
                        {when && <span className="mt-0.5 block truncate text-[13px] text-primary">{when}</span>}
                        {venue && venue !== title && <span className="mt-0.5 block truncate text-[13px] text-white/60">{venue}</span>}
                      </span>
                      <ChevronRightIcon width="18" height="18" className="shrink-0 text-white/35" />
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
        </div>
      </div>
    </>,
    document.body,
  )
}
