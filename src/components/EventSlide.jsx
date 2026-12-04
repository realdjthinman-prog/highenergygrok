import { useEffect, useRef, useState } from 'react'
import {
  eventStatus, formatDay, formatTimeRange, formatPrice, mapsUrl, dateKey, todayKey, dayDiff,
} from '../lib/eventTime'
import { eventTitle, calmTitle } from '../lib/text'
import { flyerSrc } from '../lib/flyer'
import { externalUrl } from '../lib/url'
import { entertainersOf } from '../lib/follow'
import { useFlyerAccent } from '../lib/useAccent'
import EntertainerChip from './EntertainerChip'
import ActionRail from './ActionRail'

// Date colour mirrors the original's "proximity" cue, but softened: live red, tonight/tomorrow amber, then gold;
// past is grey. One colour per card, used only on the date line.
function dateColor(ev, status, now) {
  if (status === 'past') return 'text-gray-400'
  if (status === 'live') return 'text-red-400'
  const diff = dayDiff(todayKey(ev.event_tz || 'America/Detroit', now), dateKey(ev.event_date))
  return diff <= 1 ? 'text-amber-400' : 'text-brand'
}

const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()

function useFlash(ms = 1800) {
  const [on, setOn] = useState(false)
  const [burst, setBurst] = useState(0)
  const t = useRef(0)
  useEffect(() => () => clearTimeout(t.current), [])
  return [on, burst, () => { setOn(true); setBurst(b => b + 1); clearTimeout(t.current); t.current = setTimeout(() => setOn(false), ms) }]
}

const MAX_CHIPS = 3

// One event as its own ID card. Hierarchy, top to bottom: flyer + action rail, date and time, title, venue, then
// the lineup and fine print. No tinted edge or wash: the card is a plain surface, the flyer colour only appears on
// active rail buttons, so nothing competes with the flyer or the facts.
export default function EventSlide({
  ev, now, index, total, selected, follows, shareCue, onToggleFollow, onToggleAll, onShare, onCalendar, onOpenFlyer,
}) {
  const status = eventStatus(ev, now)
  const title = eventTitle(ev)
  const entertainers = entertainersOf(ev)
  const followedN = entertainers.filter(e => follows.has(e.key)).length
  const accent = useFlyerAccent(flyerSrc(ev.flyer_url, { w: 400 }))
  const tiers = Array.isArray(ev.ticket_pricing_tiers) ? ev.ticket_pricing_tiers.filter(t => t && (t.name || t.price != null)) : []
  let prices = tiers.map(t => [t.name, formatPrice(t.price)].filter(Boolean).join(' ')).join(' · ')
  if (!prices && ev.ticket_price != null && ev.ticket_price !== '') prices = Number(ev.ticket_price) === 0 ? 'Free entry' : `Entry ${formatPrice(ev.ticket_price)}`
  const ticketUrl = externalUrl(ev.ticket_url)
  const time = formatTimeRange(ev.start_time, ev.end_time)
  const place = [ev.city, ev.state].filter(Boolean).join(', ')
  const address = [ev.venue_address, place].filter(Boolean).join(', ')
  const venue = ev.venue ? calmTitle(ev.venue) : ''
  // Many rows repeat the venue name in the address field; show it once.
  const addressLine = address && norm(address) !== norm(venue) && !(venue && norm(address).startsWith(norm(venue))) ? address : ''
  const cancelled = ev.status === 'cancelled' || ev.status === 'postponed'
  const src = flyerSrc(ev.flyer_url, { w: 700 })

  const [expanded, setExpanded] = useState(false)
  const [allChips, setAllChips] = useState(false)
  const [shareDone, shareBurst, flashShare] = useFlash()
  const [calDone, calBurst, flashCal] = useFlash()
  const [followBurst, setFollowBurst] = useState(0)

  async function share() {
    const r = await onShare(ev)
    if (r === 'shared' || r === 'copied') flashShare()
  }
  const allFollowed = entertainers.length > 0 && followedN === entertainers.length
  const followLabel = allFollowed
    ? `Following ${entertainers.length === 1 ? entertainers[0].name : `${entertainers.length} entertainers`}. Tap to unfollow`
    : `Follow ${entertainers.length === 1 ? entertainers[0].name : `all ${entertainers.length} entertainers`}`
  const chips = allChips ? entertainers : entertainers.slice(0, MAX_CHIPS)
  const hiddenChips = entertainers.length - chips.length
  const statusText = status === 'live' ? 'Happening now' : status === 'past' ? 'Past' : ''
  const fine = [prices, ev.age_restriction, ev.dress_code].filter(Boolean).join(' · ')

  return (
    <article
      aria-label={`${title}${statusText ? `, ${statusText}` : ''}`}
      data-status={status}
      data-testid="event-slide"
      style={{ '--accent': `${accent.h} ${accent.s}% ${accent.l}%`, '--accent-text': `${accent.h} ${Math.min(accent.s, 80)}% 74%`, '--accent-fg': accent.fg }}
      className="relative mx-auto max-w-[34rem] overflow-hidden rounded-[1.75rem] bg-surface p-3 ring-1 ring-white/[0.08] shadow-[0_22px_44px_-20px_rgba(0,0,0,0.9)] sm:p-4"
    >
      <div className="flex items-stretch gap-2">
        <button
          type="button"
          onClick={() => ev.flyer_url && onOpenFlyer(ev)}
          className="relative flex min-w-0 flex-1 cursor-zoom-in items-center justify-center overflow-hidden rounded-2xl bg-black/30"
          aria-label={`View flyer for ${title}`}
        >
          {src ? (
            <img src={src} alt="" loading="lazy" draggable="false" className={`block h-auto max-h-[21rem] w-full object-contain ${status === 'past' ? 'opacity-85' : ''}`} />
          ) : (
            <span className="flex aspect-[4/5] w-full items-center justify-center text-xs text-gray-500">No flyer</span>
          )}
          {cancelled && (
            <span className={`absolute inset-x-3 top-3 rounded-md px-3 py-1.5 text-center text-sm font-semibold capitalize ${ev.status === 'cancelled' ? 'bg-red-600 text-white' : 'bg-amber-500 text-black'}`}>{ev.status}</span>
          )}
        </button>
        <ActionRail
          title={title}
          canFollow={entertainers.length > 0}
          followAll={allFollowed}
          followSome={followedN > 0 && !allFollowed}
          followLabel={followLabel}
          shareDone={shareDone}
          shareBurst={shareBurst}
          cue={shareCue}
          calDone={calDone}
          calBurst={calBurst}
          followBurst={followBurst}
          upcoming={status !== 'past'}
          onShare={share}
          onFollow={() => { onToggleAll(ev, entertainers); setFollowBurst(b => b + 1) }}
          onCalendar={() => { onCalendar(ev); flashCal() }}
        />
      </div>

      <div className="mt-4 space-y-1 px-1">
        <p className={`text-sm font-semibold ${dateColor(ev, status, now)}`} data-testid="slide-date">
          {[formatDay(ev.event_date, now), time].filter(Boolean).join(' · ')}
          {statusText && <span className={`ml-2 text-xs font-medium ${status === 'live' ? 'text-red-400' : 'text-gray-500'}`} data-testid="status-chip">{statusText}</span>}
        </p>
        <h2 className="text-xl font-semibold leading-snug tracking-tight text-balance break-words line-clamp-2">{title}</h2>
        {venue && (
          <p className="text-sm text-gray-300">
            <a
              href={mapsUrl(ev.venue, ev.venue_address, ev.city, ev.state)}
              target="_blank"
              rel="noopener noreferrer"
              className="-my-2.5 inline-flex min-h-[44px] max-w-full items-center break-words"
              aria-label={`${venue}${addressLine ? `, ${addressLine}` : ''}. Open map`}
            >
              <span className="truncate">{venue}</span>
              {addressLine && <span className="ml-1.5 truncate text-gray-500">· {addressLine}</span>}
            </a>
          </p>
        )}
        {!venue && addressLine && <p className="text-sm text-gray-400">{addressLine}</p>}
      </div>

      {(entertainers.length > 0 || fine || ticketUrl || ev.description) && (
        <div className="mt-2 space-y-1 px-1">
          {entertainers.length > 0 && (
            <div className="flex flex-wrap gap-x-1.5" data-testid="entertainers">
              {chips.map(e => (
                <EntertainerChip key={e.key} name={e.name} following={follows.has(e.key)} onToggle={() => { onToggleFollow(e) }} />
              ))}
              {hiddenChips > 0 && (
                <button type="button" onClick={() => setAllChips(true)} className="-my-1.5 min-h-[44px] px-2 text-sm text-gray-400">+{hiddenChips} more</button>
              )}
            </div>
          )}
          {ev.description && (
            <button type="button" onClick={() => setExpanded(v => !v)} aria-expanded={expanded} className="block w-full text-left">
              <span className={`text-sm leading-relaxed text-gray-400 ${expanded ? "block" : "line-clamp-2"}`}>{ev.description}</span>
            </button>
          )}
          {expanded && ev.special_details && <p className="text-sm leading-relaxed text-gray-400">{ev.special_details}</p>}
          {(fine || ticketUrl) && (
            <p className="flex flex-wrap items-center gap-x-2 text-xs text-gray-500">
              {fine}
              {ticketUrl && (
                <a href={ticketUrl} target="_blank" rel="noopener noreferrer" className="-my-2.5 inline-flex min-h-[44px] items-center underline decoration-white/20 underline-offset-2" data-testid="tickets-link">Tickets ↗</a>
              )}
            </p>
          )}
        </div>
      )}
      <p className="sr-only">Event {index + 1} of {total}</p>
    </article>
  )
}
