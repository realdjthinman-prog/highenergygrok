import { Link } from 'react-router-dom'
import { flyerSrc } from '../../lib/flyer'
import { eventTitle } from '../../lib/text'
import { formatDay, formatTimeRangeShort, startOn } from '../../lib/eventTime'
import { CalendarPlusIcon, CalendarCheckIcon, DownloadIcon } from '../Icons'

// A compact flyer row for the calendars. Tapping the flyer / text opens the event in the main swipe feed
// (/?focus=<id>, the same deep link a shared event uses). Actions are 44px icon buttons, gold once saved.
// featured: the row of a featured event (see lib/featured.js calendarFeatured: at most 3 a day) gets a thin gold border and a small
// ★ FEATURED pill after the time. Its place in the day's time order does not change.
export default function CalEventRow({ ev, day, saved, onToggleSave, onIcs, showDate = false, suggested = '', faded = false, featured = false, roomy = false, lineup = '' }) {
  const title = eventTitle(ev)
  const time = day ? formatTimeRangeShort(startOn(ev, day) || ev.start_time, ev.end_time) : formatTimeRangeShort(ev.start_time, ev.end_time)
  const when = [showDate ? formatDay(day || ev.event_date) : '', time].filter(Boolean).join(' · ')
  return (
    <li className={`flex items-center gap-3 rounded-2xl border ${featured ? 'border-primary/70' : 'border-white/10'} bg-surface/90 p-2 pr-1.5 ${faded ? 'opacity-60' : ''}`} data-testid={suggested ? 'cal-suggested' : 'cal-row'} data-featured={featured ? '' : undefined}>
      <Link to={`/?focus=${encodeURIComponent(ev.id)}`} className="flex min-w-0 flex-1 items-center gap-3 rounded-xl" aria-label={`Open ${title}`}>
        <span className={`${roomy ? 'h-32 w-24' : 'h-20 w-16'} shrink-0 overflow-hidden rounded-lg bg-raised`}>
          {ev.flyer_url ? <img src={flyerSrc(ev.flyer_url, { w: 320 })} alt="" className="h-full w-full object-cover" loading="lazy" draggable="false" /> : null}
        </span>
        <span className="min-w-0 flex-1">
          <span className="line-clamp-2 font-display text-[14px] font-bold uppercase leading-tight tracking-[0.03em]">{title}</span>
          {(when || featured) && (
            <span className="mt-1 flex min-w-0 items-center gap-1.5">
              {when && <span className="truncate text-[12px] font-semibold text-primary">{when}</span>}
              {featured && <span className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-primary/15 px-1.5 py-px text-[10px] font-bold uppercase tracking-[0.06em] text-primary ring-1 ring-primary/40" data-testid="cal-featured"><span aria-hidden="true">★</span> Featured</span>}
            </span>
          )}
          {ev.venue && <span className="block truncate text-[12px] text-white/70">{ev.venue}</span>}
          {lineup && <span className="mt-1 line-clamp-2 text-[12px] leading-snug text-white/60">{lineup}</span>}
          {suggested && <span className="mt-0.5 block truncate text-[11px] text-muted-foreground">With {suggested}</span>}
        </span>
      </Link>
      <span className="flex shrink-0 flex-col items-center gap-1">
        {suggested ? (
          <button type="button" onClick={() => onToggleSave(ev)} className="flex h-11 min-w-[44px] items-center justify-center gap-1 rounded-xl border border-primary/50 px-2.5 text-[13px] font-semibold text-primary" aria-label={`Add ${title} to my calendar`} data-testid="cal-add">
            <CalendarPlusIcon width="18" height="18" /> Add
          </button>
        ) : onToggleSave ? (
          <button type="button" onClick={() => onToggleSave(ev)} aria-pressed={!!saved} aria-label={saved ? 'Remove from my calendar' : 'Save to my calendar'} data-testid="cal-save"
            className={`flex h-11 w-11 items-center justify-center rounded-xl border ${saved ? 'border-primary/50 bg-primary/40 text-primary' : 'border-white/10 text-white/80'}`}>
            {saved ? <CalendarCheckIcon width="22" height="22" /> : <CalendarPlusIcon width="22" height="22" />}
          </button>
        ) : null}
        {onIcs && !suggested && (
          <button type="button" onClick={() => onIcs(ev)} aria-label="Add to my phone's calendar (.ics)" data-testid="cal-ics" className="flex h-11 w-11 items-center justify-center rounded-xl text-white/70">
            <DownloadIcon width="20" height="20" />
          </button>
        )}
      </span>
    </li>
  )
}
