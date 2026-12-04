import { useEffect, useRef, useState } from 'react'
import { eventStatus, mapsUrl, glanceWhen, ticketPriceLabel } from '../lib/eventTime'
import { eventTitle, calmTitle, looksLikeAddress, cityFromAddress } from '../lib/text'
import { flyerSrc } from '../lib/flyer'
import { externalUrl } from '../lib/url'
import { entertainersOf } from '../lib/follow'
import { useFlyerAccent } from '../lib/useAccent'
import EntertainerChip from './EntertainerChip'
import ActionRail from './ActionRail'
import SeriesNav, { useSeriesOccurrence } from './SeriesNav'
import { MapPinIcon } from './Icons'

// One accent colour on the when-line: live/starting-soon in red, tonight/tomorrow in amber, else gold. Past is grey.
function whenColor(when, status) {
  if (status === 'past') return 'text-gray-400'
  if (status === 'live' || when.soon) return 'text-red-400'
  if (when.lead === 'Tonight' || when.lead === 'Tomorrow' || when.lead === 'Today') return 'text-amber-400'
  return 'text-brand'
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

// ID card hierarchy, at a glance: title, when, venue, entertainers, price, then a clamped description.
export default function EventSlide({
  ev: baseEv, now, index, total, selected, follows, shareCue, onToggleFollow, onToggleAll, onShare, onCalendar, onOpenFlyer,
}) {
  // A series card can step to its other occurrences; `ev` is whichever occurrence is on screen.
  const series = useSeriesOccurrence(baseEv, selected)
  const ev = series.ev
  const status = eventStatus(ev, now)
  const when = glanceWhen(ev, now)
  const title = eventTitle(ev)
  const entertainers = entertainersOf(ev)
  const followedN = entertainers.filter(e => follows.has(e.key)).length
  const accent = useFlyerAccent(flyerSrc(ev.flyer_url, { w: 400 }))
  const price = ticketPriceLabel(ev)
  const ticketUrl = externalUrl(ev.ticket_url)
  const venueName = ev.venue ? calmTitle(ev.venue) : ''
  const venueIsAddress = looksLikeAddress(venueName)
  const city = ev.city || cityFromAddress(ev.venue_address)
  const street = ev.venue_address && !city ? ev.venue_address : (ev.venue_address && !norm(ev.venue_address).includes(norm(city)) ? ev.venue_address.split(',')[0] : '')
  // Don't repeat the venue name as the street, and don't lead with a street if the venue already is that address.
  const mutedPlace = city || (!venueIsAddress && street && norm(street) !== norm(venueName) && !norm(street).startsWith(norm(venueName)) ? street : '')
  const placeLabel = venueName || street
  const cancelled = ev.status === 'cancelled' || ev.status === 'postponed'
  const src = flyerSrc(ev.flyer_url, { w: 700 })
  const fine = [ev.age_restriction, ev.dress_code].filter(Boolean).join(' · ')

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
  const whenText = [when.lead, when.start].filter(Boolean).join(' · ')

  return (
    <article
      aria-label={`${title}${when.lead ? `, ${when.lead}` : ''}`}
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
          ticketUrl={ticketUrl}
          ticketPrice={price}
          onShare={share}
          onFollow={() => { onToggleAll(ev, entertainers); setFollowBurst(b => b + 1) }}
          onCalendar={() => { onCalendar(ev); flashCal() }}
        />
      </div>

      <div className="mt-4 space-y-1.5 px-1">
        <h2 className="text-[1.45rem] font-semibold leading-snug tracking-tight text-balance break-words line-clamp-2" data-testid="slide-title">{title}</h2>
        <p className={`text-sm font-semibold tabular-nums ${whenColor(when, status)}`} data-testid="slide-date">
          {(status === 'live' || when.soon) && (
            <span className={`mr-1.5 inline-block h-1.5 w-1.5 translate-y-[-1px] rounded-full bg-current ${status === 'live' ? 'animate-pulse' : ''}`} aria-hidden="true" />
          )}
          {whenText}
        </p>
        {series.isSeries && <SeriesNav ev={ev} list={series.list} prev={series.prev} next={series.next} go={series.go} now={now} />}
        {placeLabel && (
          <p className="text-[15px] leading-snug text-gray-200">
            <a
              href={mapsUrl(ev.venue, ev.venue_address, ev.city, ev.state)}
              target="_blank"
              rel="noopener noreferrer"
              className="-my-2.5 inline-flex min-h-[44px] max-w-full items-center gap-1.5 overflow-hidden"
              aria-label={`${placeLabel}${mutedPlace ? `, ${mutedPlace}` : ''}. Open map`}
            >
              <MapPinIcon width="14" height="14" className="shrink-0 text-gray-500" />
              <span className="min-w-0 truncate">
                <span className="font-medium">{placeLabel}</span>
                {mutedPlace && <span className="text-gray-500"> · {mutedPlace}</span>}
              </span>
            </a>
          </p>
        )}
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
        {(price || ticketUrl) && (
          <p className="text-base font-semibold tracking-tight text-gray-100" data-testid="slide-price">
            {ticketUrl ? (
              <a href={ticketUrl} target="_blank" rel="noopener noreferrer" className="-my-2.5 inline-flex min-h-[44px] items-center gap-1" data-testid="tickets-link">
                {price || 'Tickets'}
                <span className="text-xs font-medium text-gray-500">↗</span>
              </a>
            ) : price}
          </p>
        )}
        {fine && <p className="text-xs text-gray-500">{fine}</p>}
        {ev.description && (
          <button type="button" onClick={() => setExpanded(v => !v)} aria-expanded={expanded} className="block w-full pt-0.5 text-left">
            <span className={`text-sm leading-relaxed text-gray-500 ${expanded ? 'block' : 'line-clamp-2'}`}>{ev.description}</span>
          </button>
        )}
        {expanded && ev.special_details && <p className="text-sm leading-relaxed text-gray-500">{ev.special_details}</p>}
      </div>
      <p className="sr-only">Event {index + 1} of {total}</p>
    </article>
  )
}
