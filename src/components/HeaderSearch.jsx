import { useEffect, useRef } from 'react'
import { SearchIcon, CloseIcon } from './Icons'
import DateChips from './DateChips'
import { closeSearch, openSearch, setQuery, useEventSearch } from '../lib/eventSearch'

// The events search, in the top bar. Closed: a Search icon on the right. Open: the whole bar becomes a close button
// plus the field (same placeholder and same filter as the old compact bar; Events.jsx applies the query).
export function SearchButton() {
  return (
    <button type="button" onClick={openSearch} aria-label="Search events, venues, performers" data-testid="search-open"
      className="flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-foreground">
      <SearchIcon width="22" height="22" />
    </button>
  )
}

export function SearchField() {
  const { query } = useEventSearch()
  const input = useRef(null)
  // Autofocus on open (the tap that opened it is the user gesture iOS needs for the keyboard).
  useEffect(() => { input.current?.focus() }, [])
  return (
    <div className="mx-auto flex h-16 max-w-5xl items-center gap-1 px-2" data-testid="search-bar">
      <button type="button" onClick={closeSearch} aria-label="Close search" data-testid="search-close"
        className="flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-foreground">
        <CloseIcon width="20" height="20" />
      </button>
      <form role="search" className="relative min-w-0 max-w-md flex-1" onSubmit={(e) => { e.preventDefault(); input.current?.blur() }}>
        <SearchIcon className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" width="16" height="16" />
        <input
          ref={input}
          type="search"
          enterKeyHint="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); closeSearch() } }}
          placeholder="Search events, venues, performers..."
          aria-label="Search events, venues, performers"
          className="h-9 w-full rounded-md border border-input bg-transparent pl-8 pr-9 text-base placeholder:text-muted-foreground [&::-webkit-search-cancel-button]:appearance-none"
        />
        {query && (
          <button type="button" onClick={() => { setQuery(''); input.current?.focus() }} aria-label="Clear search"
            className="absolute right-0 top-0 flex h-9 w-9 items-center justify-center text-muted-foreground">
            <CloseIcon width="14" height="14" />
          </button>
        )}
      </form>
      {/* Same row as the field, so nothing hangs over the page below (its sticky date bar sits above a dropdown). */}
      <DateChips className="ml-2 shrink-0 flex-nowrap" />
    </div>
  )
}
