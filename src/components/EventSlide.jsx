import {
  eventStatus, relativeLabel, formatDay, formatTimeRange, formatPrice, mapsUrl, dateKey, todayKey, dayDiff,
} from '../lib/eventTime'
import { calmTitle } from '../lib/text'
import { flyerSrc } from '../lib/flyer'
import { entertainersOf } from '../lib/follow'
import EntertainerChip from './EntertainerChip'
import { StarIcon } from './Icons'

const STATUS = {
  past: { text: 'Past', chip: 'bg-white/[0.07] text-gray-300' },
  live: { text: 'Happening now', chip: 'bg-red-500 text-white' },
  upcoming: { text: 'Upcoming', chip: 'bg-emerald-500/15 text-emerald-300' },
}

// Date colour mirrors the original's "proximity" glow: tonight orange, tomorrow amber, otherwise brand gold.
function dateColor(ev, status, now) {
  if (status === 'past') return 'text-gray-400'
  if (status === 'live') return 'text-red-400'
  const diff = dayDiff(todayKey(ev.event_tz || 'America/Detroit', now), dateKey(ev.event_date))
  if (diff === 0) return 'text-orange-400'
  if (diff === 1) return 'text-orange-300'
  return 'text-brand'
}

// One event, written the way you'd tell a friend: title, when, where, who's playing. No section labels.
export default function EventSlide({ ev, now, index, total, follows, onToggleFollow, onOpenFlyer }) {
  const status = eventStatus(ev, now)
  const st = STATUS[status]
  const rel = relativeLabel(ev, status, now)
  const title = calmTitle(ev.title)
  const entertainers = entertainersOf(ev)
  const followed = entertainers.filter(e => follows.has(e.key))
  const tiers = Array.isArray(ev.ticket_pricing_tiers) ? ev.ticket_pricing_tiers.filter(t => t && (t.name || t.price != null)) : []
  const prices = tiers.map(t => [t.name, formatPrice(t.price)].filter(Boolean).join(' ')).join(' · ')
  const time = formatTimeRange(ev.start_time, ev.end_time)
  const place = [ev.city, ev.state].filter(Boolean).join(', ')
  const cancelled = ev.status === 'cancelled' || ev.status === 'postponed'

  return (
    <article aria-label={`${title}, ${st.text}`} data-status={status} data-testid="event-slide">
      <div className="mb-2 flex flex-wrap items-center gap-x-2 gap-y-1.5">
        <span className={`rounded-full px-2.5 py-1 text-xs font-medium whitespace-nowrap ${st.chip} ${status === 'live' ? 'animate-pulse' : ''}`} data-testid="status-chip">{st.text}</span>
        {rel && status !== 'live' && <span className="text-xs text-gray-400">{rel}</span>}
        {cancelled && <span className="rounded-full bg-amber-500 px-2 py-1 text-xs font-semibold capitalize text-black">{ev.status}</span>}
        {followed.length > 0 && (
          <span className="inline-flex items-center gap-1 rounded-full bg-brand/15 px-2.5 py-1 text-xs font-medium text-brand ring-1 ring-brand/40" data-testid="following-badge">
            <StarIcon width="12" height="12" /> You follow {followed.length === 1 ? followed[0].name : `${followed.length} of these`}
          </span>
        )}
      </div>

      <h2 className="text-2xl font-semibold leading-tight tracking-tight text-balance break-words sm:text-3xl">{title}</h2>
      {ev.promoter && <p className="mt-1 text-sm text-gray-400">Presented by {ev.promoter}</p>}

      <div className="mt-5 grid grid-cols-[minmax(0,42%)_minmax(0,1fr)] gap-4 sm:grid-cols-[minmax(0,300px)_minmax(0,1fr)] sm:gap-8">
        {/* Flyer as a framed object: generous frame, big radius, soft shadow. */}
        <button
          type="button"
          onClick={() => ev.flyer_url && onOpenFlyer(ev)}
          className="block self-start cursor-zoom-in rounded-[1.75rem] bg-white/[0.06] p-1.5 ring-1 ring-white/10 shadow-[0_24px_48px_-16px_rgba(0,0,0,0.85)]"
          aria-label={`View flyer for ${title}`}
        >
          {ev.flyer_url ? (
            <img src={flyerSrc(ev.flyer_url)} alt="" loading="lazy" draggable="false" className={`mx-auto block h-auto max-h-[26rem] w-full rounded-[1.4rem] object-contain ${status === 'past' ? 'opacity-85' : ''}`} />
          ) : (
            <span className="flex aspect-[4/5] w-full items-center justify-center rounded-[1.4rem] bg-ink/60 text-xs text-gray-500">No flyer</span>
          )}
        </button>

        <div className="min-w-0 space-y-3">
          <div>
            <p className={`text-xl font-semibold leading-tight sm:text-3xl ${dateColor(ev, status, now)}`} data-testid="slide-date">
              {formatDay(ev.event_date, now)}
            </p>
            {time && <p className="mt-0.5 text-base text-gray-100 sm:text-xl">{time}</p>}
          </div>

          {(ev.venue || ev.venue_address) && (
            <div>
              {ev.venue && <p className="break-words text-base font-medium">{ev.venue}</p>}
              <a
                href={mapsUrl(ev.venue, ev.venue_address, ev.city, ev.state)}
                target="_blank"
                rel="noopener noreferrer"
                className="-my-2.5 inline-flex min-h-[44px] items-center break-words text-sm text-gray-400 underline decoration-white/20 underline-offset-2"
              >
                {[ev.venue_address, place].filter(Boolean).join(', ') || 'Open map'}
              </a>
            </div>
          )}

          {entertainers.length > 0 && (
            <div className="flex flex-wrap gap-x-1.5" data-testid="entertainers">
              {entertainers.map(e => (
                <EntertainerChip key={e.key} name={e.name} following={follows.has(e.key)} onToggle={() => onToggleFollow(e)} />
              ))}
            </div>
          )}

          {(prices || ev.age_restriction || ev.dress_code) && (
            <p className="text-sm text-gray-400">{[prices, ev.age_restriction, ev.dress_code].filter(Boolean).join(' · ')}</p>
          )}

          {ev.ticket_url && (
            <a href={ev.ticket_url} target="_blank" rel="noopener noreferrer" className="-my-2.5 inline-flex min-h-[44px] items-center text-sm text-gray-400 underline decoration-white/20 underline-offset-2" data-testid="tickets-link">
              Tickets ↗
            </a>
          )}
        </div>
      </div>

      {ev.description && <p className="mt-5 text-sm leading-relaxed text-gray-300 line-clamp-3">{ev.description}</p>}
      <p className="sr-only">Event {index + 1} of {total}</p>
    </article>
  )
}
