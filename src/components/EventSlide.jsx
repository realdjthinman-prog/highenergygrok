import { useEffect, useRef, useState } from 'react'
import { eventStatus, mapsUrl, glanceWhen, ticketPriceLabel } from '../lib/eventTime'
import { eventTitle, calmTitle, looksLikeAddress, cityFromAddress } from '../lib/text'
import { flyerSrc, flyerSrcSet } from '../lib/flyer'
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
  ev: baseEv, now, index, total, selected, selectedIndex, follows, shareCue, onToggleFollow, onToggleAll, onShare, onCalendar, onOpenFlyer,
}) {
  // A series card can step to its other occurrences; `ev` is whichever occurrence is on screen.
  const series = useSeriesOccurrence(baseEv, selected)
  const ev = series.ev
  const status = eventStatus(ev, now)
  const when = glanceWhen(ev, now)
  const title = eventTitle(ev)
  const entertainers = entertainersOf(ev)
  const followedN = entertainers.filter(e => follows.has(e.key)).length
  // Only the slides near the one on screen load their image / sample its colour (there can be 100+ events).
  const near = Math.abs(index - selectedIndex) <= 2
  const accent = useFlyerAccent(near ? flyerSrc(ev.flyer_url, { w: 480 }) : '')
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
  const src = flyerSrc(ev.flyer_url, { w: 960 })
  const srcSet = flyerSrcSet(ev.flyer_url)
  const fine = [ev.age_restriction, ev.dress_code].filter(Boolean).join(' · ')

  const [loaded, setLoaded] = useState(false)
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

  const titleSize = title.length > 40 ? 'text-lg' : 'text-[1.4rem]'

  return (
    <article
      aria-label={`${title}${when.lead ? `, ${when.lead}` : ''}`}
      data-status={status}
      data-testid="event-slide"
      style={{ '--accent': `${accent.h} ${accent.s}% ${accent.l}%`, '--accent-text': `${accent.h} ${Math.min(accent.s, 80)}% 74%`, '--accent-fg': accent.fg }}
      className="flex h-full flex-col gap-3 overflow-y-auto overscroll-contain pb-3 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
    >
      {/* Flyer + rail take whatever height the screen has left after the info below; the flyer scales to fit. */}
      <div className="flex min-h-[15rem] flex-1 items-stretch gap-1.5">
        <button
          type="button"
          onClick={() => ev.flyer_url && onOpenFlyer(ev)}
          className="relative min-w-0 flex-1 cursor-zoom-in"
          aria-label={`View flyer for ${title}`}
        >
          {/* While the sharp flyer downloads, a blurred copy of the small one (already fetched for the accent) fills in. */}
          {src && near && (
            <img
              src={flyerSrc(ev.flyer_url, { w: 480 })}
              alt=""
              aria-hidden="true"
              draggable="false"
              className={`pointer-events-none absolute inset-0 h-full w-full scale-110 rounded-xl object-cover opacity-50 blur-2xl transition-opacity duration-500 ${loaded ? '!opacity-0' : ''}`}
            />
          )}
          {src && near ? (
            <img
              onLoad={() => setLoaded(true)}
              ref={(el) => { if (el?.complete && el.naturalWidth) setLoaded(true) }}
              src={src}
              srcSet={srcSet || undefined}
              sizes="(min-width: 640px) 30rem, calc(100vw - 5rem)"
              alt=""
              decoding="async"
              fetchpriority={selected ? 'high' : 'auto'}
              draggable="false"
              className={`absolute left-1/2 top-1/2 h-auto max-h-full w-auto max-w-full -translate-x-1/2 -translate-y-1/2 rounded-xl transition-opacity duration-300 ${loaded ? 'opacity-100' : 'opacity-0'} shadow-[0_0_0_1px_rgba(255,255,255,0.1),0_18px_36px_-16px_rgba(0,0,0,0.95)] ${status === 'past' ? 'brightness-90' : ''}`}
            />
          ) : !src ? (
            <span className="absolute inset-0 flex items-center justify-center rounded-xl bg-white/[0.04] text-xs text-gray-400">No flyer</span>
          ) : null}
          {cancelled && (
            <span className={`absolute inset-x-2 top-2 rounded-md px-3 py-1.5 text-center text-sm font-semibold capitalize ${ev.status === 'cancelled' ? 'bg-red-600 text-white' : 'bg-amber-500 text-black'}`}>{ev.status}</span>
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

      <div className="shrink-0 space-y-1 px-1">
        <h2 className={`font-display font-bold uppercase leading-[1.12] tracking-wide text-white text-balance break-words line-clamp-2 ${titleSize}`} data-testid="slide-title">{title}</h2>
        <div className="flex items-center justify-between gap-3">
          <p className={`min-w-0 truncate text-[13px] font-bold uppercase tabular-nums tracking-[0.07em] ${whenColor(when, status)}`} data-testid="slide-date">
            {(status === 'live' || when.soon) && (
              <span className={`mr-1.5 inline-block h-1.5 w-1.5 translate-y-[-1px] rounded-full bg-current ${status === 'live' ? 'animate-pulse' : ''}`} aria-hidden="true" />
            )}
            {whenText}
          </p>
          {(price || ticketUrl) && (
            <p className="shrink-0 text-sm font-semibold text-white" data-testid="slide-price">
              {ticketUrl ? (
                <a href={ticketUrl} target="_blank" rel="noopener noreferrer" className="-my-1.5 inline-flex min-h-[36px] items-center gap-1 rounded-full bg-white/[0.09] px-3 hover:bg-white/[0.14]" data-testid="tickets-link">
                  {price || 'Tickets'}
                  <span className="text-xs font-medium text-gray-400">↗</span>
                </a>
              ) : <span className="inline-flex min-h-[36px] -my-1.5 items-center rounded-full bg-white/[0.09] px-3">{price}</span>}
            </p>
          )}
        </div>
        {series.isSeries && <SeriesNav ev={ev} list={series.list} prev={series.prev} next={series.next} go={series.go} info={series.info} now={now} />}
        {placeLabel && (
          <p className="text-[15px] leading-snug text-white">
            <a
              href={mapsUrl(ev.venue, ev.venue_address, ev.city, ev.state)}
              target="_blank"
              rel="noopener noreferrer"
              className="-my-1 inline-flex min-h-[32px] max-w-full items-center gap-1.5 overflow-hidden"
              aria-label={`${placeLabel}${mutedPlace ? `, ${mutedPlace}` : ''}. Open map`}
            >
              <MapPinIcon width="15" height="15" className="shrink-0 text-gray-400" />
              <span className="min-w-0 truncate">
                <span className="font-semibold">{placeLabel}</span>
                {mutedPlace && <span className="text-gray-400"> · {mutedPlace}</span>}
              </span>
            </a>
          </p>
        )}
        {entertainers.length > 0 && (
          <div className="flex flex-wrap gap-x-1.5 pt-0.5" data-testid="entertainers">
            {chips.map(e => (
              <EntertainerChip key={e.key} name={e.name} following={follows.has(e.key)} onToggle={() => { onToggleFollow(e) }} />
            ))}
            {hiddenChips > 0 && (
              <button type="button" onClick={() => setAllChips(true)} className="-my-1 min-h-[36px] px-2 text-sm text-gray-300">+{hiddenChips} more</button>
            )}
          </div>
        )}
        {fine && <p className="text-xs text-gray-400">{fine}</p>}
        {ev.description && (
          <button type="button" onClick={() => setExpanded(v => !v)} aria-expanded={expanded} className="block w-full text-left">
            <span className={`text-[13px] leading-snug text-gray-400 ${expanded ? 'block' : 'line-clamp-2'}`}>{ev.description}</span>
          </button>
        )}
        {expanded && ev.special_details && <p className="text-[13px] leading-snug text-gray-400">{ev.special_details}</p>}
      </div>
      <p className="sr-only">Event {index + 1} of {total}</p>
    </article>
  )
}
