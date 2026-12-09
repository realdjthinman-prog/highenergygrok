import { useEffect, useRef } from 'react'
import { useState } from 'react'
import { closeSearch, openSearch, setQuery, useEventSearch } from '../lib/eventSearch'
import { SearchIcon, CloseIcon, FilterIcon, MenuIcon } from './Icons'
import EventsMenuSheet from './EventsMenuSheet'

// Phones, main events screen: the black top bar is gone. Search (top-left) and + Create (top-right, only for people who could
// see it in the old bar: admins and approved promoters / venues) float over the flyer's top corners as small round glass
// buttons. Search open: a glass field takes their place across the top. Desktop keeps the old top bar, so this is md:hidden.
export default function EventsTopControls({ onFilter, filterActive = false }) {
  const [menuOpen, setMenuOpen] = useState(false)
  const { open, query } = useEventSearch()
  const input = useRef(null)
  useEffect(() => { if (open) input.current?.focus() }, [open])

  if (open) {
    return (
      <div className="events-top-controls md:hidden" data-testid="events-top-search">
        <div className="glass-round flex h-12 w-full items-center gap-1 rounded-full pl-1 pr-2">
          <button type="button" onClick={closeSearch} aria-label="Close search" data-testid="search-close" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-white">
            <CloseIcon width="20" height="20" />
          </button>
          <form role="search" className="relative min-w-0 flex-1" onSubmit={(e) => { e.preventDefault(); input.current?.blur() }}>
            <input ref={input} type="search" enterKeyHint="search" value={query} onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); closeSearch() } }}
              placeholder="Search events, venues, performers..." aria-label="Search events, venues, performers"
              className="h-10 w-full bg-transparent text-base text-white outline-none placeholder:text-white/60 [&::-webkit-search-cancel-button]:appearance-none" />
          </form>
        </div>
      </div>
    )
  }
  return (
    <div className="events-top-controls pointer-events-none md:hidden" data-testid="events-top-controls">
      <div className="flex items-center gap-2">
        <button type="button" onClick={openSearch} aria-label="Search events, venues, performers" data-testid="search-open"
          className="glass-btn pointer-events-auto">
          <span className="glass-round"><SearchIcon width="18" height="18" /></span>
        </button>
        {onFilter && (
          <button type="button" onClick={onFilter} aria-haspopup="dialog" aria-label={filterActive ? 'Filter by date, filter on' : 'Filter by date'} data-testid="filter-open"
            className="glass-btn pointer-events-auto relative">
            <span className="glass-round"><FilterIcon width="18" height="18" /></span>
            {filterActive && <span className="absolute right-[7px] top-[7px] h-2.5 w-2.5 rounded-full bg-brand ring-2 ring-black/50" aria-hidden="true" data-testid="filter-dot" />}
          </button>
        )}
      </div>
      <button type="button" onClick={() => setMenuOpen(true)} aria-haspopup="dialog" aria-label="Menu" data-testid="menu-open"
        className="glass-btn pointer-events-auto">
        <span className="glass-round"><MenuIcon width="18" height="18" /></span>
      </button>
      {menuOpen && <EventsMenuSheet onClose={() => setMenuOpen(false)} />}
    </div>
  )
}
