import { shareSelection, useShareSelection, toShareItem } from '../../lib/shareStore'
import { pt } from '../../lib/pointerCopy'
import { shareBlock, pickNumber, SHARE_MAX_ITEMS } from '../../lib/socialShare'
import { shareImg } from '../../lib/socialShareApi'
import { eventTitle } from '../../lib/text'
import { formatDateRange } from '../../lib/eventTime'
import { CheckIcon, CloseIcon, ShareIcon } from '../Icons'

const WHY = { removed: 'Removed', cancelled: 'Cancelled', postponed: 'Postponed', hidden: 'Hidden', 'no flyer': 'No flyer' }

// Select mode for a list of the user's own events: a poster grid with a check and the pick number on each flyer.
// Pick order is the carousel / album order, so the number matters. Events the backend would refuse (not_shareable)
// stay in the grid, dimmed, with the reason, instead of vanishing.
export function SelectGrid({ events }) {
  const sel = useShareSelection()
  return (
    <ul className="grid grid-cols-2 gap-3 pb-24 sm:grid-cols-3" data-testid="select-grid">
      {events.map(ev => {
        const why = shareBlock(ev); const item = toShareItem(ev); const n = pickNumber(sel.items, item); const on = n > 0
        return (
          <li key={ev.id}>
            <button type="button" aria-pressed={on} disabled={!!why} onClick={() => shareSelection.toggle(item)} data-testid="select-card" data-on={on ? '1' : '0'} data-why={why}
              className={`group relative block w-full overflow-hidden rounded-card border text-left transition-colors ${on ? 'border-primary shadow-[0_0_0_1px_hsl(var(--brand)/0.6)]' : 'border-white/10'} ${why ? 'opacity-45' : ''} bg-surface`}>
              <span className="relative block aspect-[4/5] w-full bg-raised">
                {ev.flyer_url && <img src={shareImg(ev.flyer_url, 480)} alt="" className="h-full w-full object-cover" loading="lazy" draggable="false" />}
                <span className={`absolute inset-x-0 bottom-0 h-1/2 bg-gradient-to-t from-black/70 to-transparent ${on ? '' : 'opacity-70'}`} aria-hidden="true" />
                {on && <span className="absolute inset-0 bg-primary/10" aria-hidden="true" />}
                <span className={`absolute right-2 top-2 flex h-8 min-w-[32px] items-center justify-center rounded-full border-2 text-[13px] font-bold ${on ? 'border-primary bg-primary text-brand-fg' : 'border-white/70 bg-black/35 text-transparent'}`} aria-hidden="true">{on ? n : <CheckIcon width="14" height="14" />}</span>
                {why && <span className="absolute left-2 top-2 rounded-full bg-black/75 px-2 py-0.5 text-[11px] font-semibold text-white">{WHY[why] || 'Can’t share'}</span>}
              </span>
              <span className="block px-3 pb-3 pt-2">
                <span className="block truncate text-[13px] font-semibold">{eventTitle(ev)}</span>
                <span className="block truncate text-xs text-gray-400">{[formatDateRange(ev), ev.venue].filter(Boolean).join(' · ')}</span>
              </span>
            </button>
          </li>
        )
      })}
    </ul>
  )
}

// The sticky bar: "N selected · Share". Above the tab bar, max 10.
export function SelectBar() {
  const sel = useShareSelection()
  const n = sel.items.length
  const full = n >= SHARE_MAX_ITEMS
  if (!sel.selecting) return null
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-[var(--tabbar)] z-40 px-3 pb-3" data-testid="select-bar">
      {sel.notice && <p className="pointer-events-auto mx-auto mb-2 w-fit max-w-md rounded-control bg-raised px-4 py-2.5 text-sm shadow-lg ring-1 ring-white/10" role="status" data-testid="select-notice">{sel.notice}</p>}
      <div className="pointer-events-auto mx-auto flex max-w-xl items-center gap-2 rounded-2xl border border-primary/35 bg-ink/90 p-2 pl-2 shadow-[0_10px_30px_rgb(0_0_0/0.5)] backdrop-blur-xl">
        <button type="button" onClick={() => shareSelection.clear()} aria-label="Cancel selecting" className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl text-gray-300" data-testid="select-cancel"><CloseIcon width="18" height="18" /></button>
        <div className="min-w-0 flex-1 leading-tight">
          <p className="truncate text-[15px] font-semibold" data-testid="select-count">{n === 0 ? 'Select events' : `${n} selected`}</p>
          <p className={`truncate text-xs ${full ? 'text-orange-300' : 'text-gray-400'}`}>{full ? `That’s the most (${SHARE_MAX_ITEMS})` : n === 0 ? pt(`Tap flyers, up to ${SHARE_MAX_ITEMS}`) : 'Posts in the order you picked'}</p>
        </div>
        <button type="button" onClick={() => shareSelection.open()} disabled={n === 0} className="flex min-h-[48px] shrink-0 items-center gap-2 rounded-xl bg-brand px-5 text-[15px] font-bold text-brand-fg disabled:opacity-40" data-testid="select-share">
          <ShareIcon width="18" height="18" /> Share
        </button>
      </div>
    </div>
  )
}
