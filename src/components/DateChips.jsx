import { DATE_CHIPS } from '../lib/searchDates'
import { toggleChip, useEventSearch } from '../lib/eventSearch'

// Quick date filters under the search box (phone dropdown and desktop header). One at a time; tap the active one to clear it.
// They combine with typed text. The list below filters by event date in America/Detroit (Events.jsx applies it).
export default function DateChips({ className = '' }) {
  const { chip } = useEventSearch()
  return (
    <div role="group" aria-label="Quick date filters" data-testid="date-chips" className={`flex flex-wrap gap-1.5 ${className}`}>
      {DATE_CHIPS.map(c => {
        const on = chip === c.id
        return (
          <button key={c.id} type="button" onClick={() => toggleChip(c.id)} aria-pressed={on} data-testid={`chip-${c.id}`}
            className={`inline-flex min-h-[36px] items-center rounded-full px-3 text-[13px] font-semibold transition active:scale-95 ${on ? 'bg-brand text-brand-fg' : 'bg-white/10 text-white/85 ring-1 ring-white/15 hover:bg-white/15'}`}>
            {c.label}
          </button>
        )
      })}
    </div>
  )
}
