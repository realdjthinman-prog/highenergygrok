import { useState } from 'react'
import { shareLink } from '../lib/share'
import {
  eventStatus, relativeLabel, formatDay, formatTimeRange, formatPrice, mapsUrl, dateKey, todayKey, dayDiff,
} from '../lib/eventTime'

const STATUS = {
  past: { text: 'Past', chip: 'bg-raised text-gray-200' },
  live: { text: 'Happening now', chip: 'bg-red-500 text-white animate-pulse' },
  upcoming: { text: 'Upcoming', chip: 'bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-500/40' },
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

function people(list) {
  return (Array.isArray(list) ? list : []).map(p => (typeof p === 'string' ? p : p?.name)).filter(Boolean)
}

function Label({ children }) {
  return <p className="text-[11px] uppercase tracking-wider text-gray-400 font-semibold mb-1">{children}</p>
}

export default function EventSlide({ ev, now, index, total, onOpenFlyer }) {
  const status = eventStatus(ev, now)
  const st = STATUS[status]
  const rel = relativeLabel(ev, status, now)
  const performers = people(ev.performers)
  const tiers = Array.isArray(ev.ticket_pricing_tiers) ? ev.ticket_pricing_tiers.filter(t => t && (t.name || t.price != null)) : []
  const time = formatTimeRange(ev.start_time, ev.end_time)
  const place = [ev.city, ev.state].filter(Boolean).join(', ')
  const cancelled = ev.status === 'cancelled' || ev.status === 'postponed'
  const [shared, setShared] = useState('')

  async function share() {
    const url = `${window.location.origin}/?focus=${encodeURIComponent(ev.id)}`
    const r = await shareLink({ title: ev.title, text: `${ev.title}${ev.venue ? ' at ' + ev.venue : ''}`, url })
    if (r === 'copied' || r === 'failed') {
      setShared(r === 'copied' ? 'Link copied' : 'Couldn’t copy')
      setTimeout(() => setShared(''), 1800)
    }
  }

  return (
    <article
      className="card p-3 sm:p-5"
      aria-label={`${ev.title}, ${st.text}`}
      data-status={status}
      data-testid="event-slide"
    >
      <div className="flex items-center justify-between gap-2 mb-2">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <span className={`text-xs font-bold uppercase tracking-wide px-2.5 py-1 rounded-full whitespace-nowrap ${st.chip}`} data-testid="status-chip">{st.text}</span>
          {rel && status !== 'live' && <span className="text-xs text-gray-400">{rel}</span>}
          {cancelled && <span className="text-xs font-bold uppercase px-2 py-1 rounded-full bg-amber-500 text-black">{ev.status}</span>}
        </div>
        <button type="button" onClick={share} className="touch shrink-0 text-xs px-4 rounded-control bg-raised text-gray-200" aria-label={`Share ${ev.title}`}>
          {shared || 'Share'}
        </button>
      </div>

      <h2 className="font-extrabold uppercase tracking-wide text-lg sm:text-2xl leading-tight break-words">{ev.title}</h2>
      {ev.promoter && <p className="text-xs sm:text-sm text-gray-400 mt-0.5">Presented by <span className="text-gray-200">{ev.promoter}</span></p>}

      <div className="grid grid-cols-[42%_minmax(0,1fr)] sm:grid-cols-[minmax(0,300px)_minmax(0,1fr)] gap-3 sm:gap-6 mt-3">
        <button
          type="button"
          onClick={() => ev.flyer_url && onOpenFlyer(ev)}
          className="block self-start rounded-control overflow-hidden bg-ink aspect-[4/5] cursor-zoom-in"
          aria-label={`View flyer for ${ev.title}`}
        >
          {ev.flyer_url ? (
            <img src={ev.flyer_url} alt="" loading="lazy" draggable="false" className={`w-full h-full object-contain ${status === 'past' ? 'opacity-80' : ''}`} />
          ) : (
            <span className="flex w-full h-full items-center justify-center text-gray-500 text-xs">No flyer</span>
          )}
        </button>

        <div className="min-w-0 space-y-3 sm:space-y-4">
          <div>
            <p className={`font-extrabold uppercase tracking-wide text-xl sm:text-3xl leading-none ${dateColor(ev, status, now)}`} data-testid="slide-date">
              {formatDay(ev.event_date, now)}
            </p>
            {time && <p className="text-base sm:text-xl font-semibold mt-1">{time}</p>}
          </div>

          {(ev.venue || ev.venue_address) && (
            <div>
              <Label>Where</Label>
              {ev.venue && <p className="font-semibold text-sm sm:text-lg break-words">{ev.venue}</p>}
              <a
                href={mapsUrl(ev.venue, ev.venue_address, ev.city, ev.state)}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center min-h-[44px] -my-2.5 text-xs sm:text-sm text-gray-400 underline decoration-white/20 underline-offset-2 break-words"
              >
                {[ev.venue_address, place].filter(Boolean).join(', ') || 'Open map'}
              </a>
            </div>
          )}

          {performers.length > 0 && (
            <div>
              <Label>Entertainers</Label>
              <div className="flex flex-wrap gap-1.5">
                {performers.map((n, i) => (
                  <span key={i} className="px-2 py-1 rounded-md bg-raised text-xs sm:text-sm font-medium">{n}</span>
                ))}
              </div>
            </div>
          )}

          {(tiers.length > 0 || ev.ticket_url) && (
            <div>
              <Label>Tickets</Label>
              {tiers.length > 0 && (
                <ul className="text-sm sm:text-base space-y-0.5">
                  {tiers.map((t, i) => (
                    <li key={i} className="flex gap-2"><span className="text-gray-300">{t.name || 'Entry'}</span><span className="font-semibold">{formatPrice(t.price)}</span></li>
                  ))}
                </ul>
              )}
              {ev.ticket_url && (
                <a href={ev.ticket_url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center mt-1.5 px-4 min-h-[44px] rounded-control bg-brand text-brand-fg text-sm font-bold">
                  Get tickets
                </a>
              )}
            </div>
          )}

          {(ev.age_restriction || ev.dress_code) && (
            <p className="text-xs sm:text-sm text-gray-400">{[ev.age_restriction, ev.dress_code].filter(Boolean).join(' · ')}</p>
          )}
        </div>
      </div>

      {ev.description && <p className="text-sm text-gray-300 mt-3 line-clamp-4">{ev.description}</p>}
      <p className="sr-only">Event {index + 1} of {total}</p>
    </article>
  )
}
