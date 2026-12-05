import { memo, useEffect, useRef, useState } from 'react'
import { eventStatus, mapsUrl, ticketPriceLabel, cardDateLine, proximityTone } from '../lib/eventTime'
import { eventTitle, calmTitle, looksLikeAddress, cityFromAddress } from '../lib/text'
import { flyerSrc, flyerSrcSet, prefetchFlyer, viewerWidth } from '../lib/flyer'
import { externalUrl } from '../lib/url'
import { entertainersOf } from '../lib/follow'
import { useFlyerAccent } from '../lib/useAccent'
import EntertainerChip from './EntertainerChip'
import FlyerMotion from './FlyerMotion'
import ActionRail from './ActionRail'
import SeriesNav, { useSeriesOccurrence } from './SeriesNav'
import { MapPinIcon, TicketIcon, CalendarIcon } from './Icons'

// getProximityColor from the original (event-card.tsx 501-514): only the date line is coloured.
const TONE = {
  past: 'text-muted-foreground',
  today: 'text-orange-500',
  tomorrow: 'text-amber-500',
  week: 'text-yellow-500',
  later: 'text-foreground',
}

const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()

function useFlash(ms = 1800) {
  const [on, setOn] = useState(false)
  const [burst, setBurst] = useState(0)
  const t = useRef(0)
  useEffect(() => () => clearTimeout(t.current), [])
  return [on, burst, () => { setOn(true); setBurst(b => b + 1); clearTimeout(t.current); t.current = setTimeout(() => setOn(false), ms) }]
}

// The flyer is always one fixed-size box (h-[375px], width = what is left of the row after the 48px rail), so nothing
// moves while images load. Slides within 1 of the one on screen load eagerly with high priority; two to three away
// are lazy; the rest do not request an image at all (there can be hundreds of events).
// sizes = real box width: 100vw - 16px container - 8px slide gutters - 48px rail - 16 = 88px on phones.
const SIZES = '(max-width: 640px) calc(100vw - 88px), 480px'

// TimelineEventCard from the original highenergy.app (events-page.tsx 1348-1460), borderless:
// [flyer | 48px rail], then title strip, presented by, description, hairline, info panel.
function EventSlide({
  ev: baseEv, now, index, total, eager, withImage, selected, follows, shareCue, onToggleFollow, onToggleAll, onShare, onCalendar, onOpenFlyer,
}) {
  // A series card can step to its other occurrences; `ev` is whichever occurrence is on screen.
  const series = useSeriesOccurrence(baseEv, selected)
  const ev = series.ev
  const status = eventStatus(ev, now)
  const title = eventTitle(ev)
  const entertainers = entertainersOf(ev)
  const followedN = entertainers.filter(e => follows.has(e.key)).length
  // eager / withImage come from the swiper (distance from the slide on screen), so a swipe changes props on a handful
  // of slides only and memo() skips the other ~280. The accent is sampled for the slide on screen, after it settles.
  const accent = useFlyerAccent(selected ? flyerSrc(ev.flyer_url, { w: 320 }) : '')
  const price = ticketPriceLabel(ev)
  const ticketUrl = externalUrl(ev.ticket_url)
  const upcoming = status !== 'past'

  const venueName = ev.venue ? calmTitle(ev.venue) : ''
  const venueIsAddress = looksLikeAddress(venueName)
  const city = ev.city || cityFromAddress(ev.venue_address)
  const addressText = ev.venue_address || (venueIsAddress ? venueName : '') || city || ''
  const showName = venueName && !venueIsAddress && norm(venueName) !== norm(addressText)
  const mapHref = mapsUrl(ev.venue, ev.venue_address, ev.city, ev.state)

  const cancelled = ev.status === 'cancelled' || ev.status === 'postponed'
  const src = flyerSrc(ev.flyer_url, { w: 960 })
  const srcSet = flyerSrcSet(ev.flyer_url)
  const fine = [ev.age_restriction, ev.dress_code].filter(Boolean).join(' · ')
  const tone = proximityTone(ev, now)
  const dateLine = cardDateLine(ev, now)
  const livePulse = status === 'live'

  const [infoOpen, setInfoOpen] = useState(true)
  const [loaded, setLoaded] = useState(false)
  const [broken, setBroken] = useState(false)
  const [expanded, setExpanded] = useState(false)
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

  const pill = 'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold text-white sm:text-xs'
  const tickIcon = <TicketIcon className="h-2.5 w-2.5 sm:h-3 sm:w-3" width="12" height="12" />

  return (
    <article
      aria-label={`${title}${dateLine ? `, ${dateLine}` : ''}`}
      data-status={status}
      data-testid="event-slide"
      style={{ '--accent': `${accent.h} ${accent.s}% ${accent.l}%` }}
    >
      <div className="flex flex-row items-stretch">
        <div className="min-w-0 flex-1 sm:flex sm:justify-center">
          <button
            type="button"
            onClick={(e) => ev.flyer_url && onOpenFlyer(ev, e.currentTarget.querySelector('img')?.currentSrc || '')}
            onPointerDown={() => ev.flyer_url && prefetchFlyer(flyerSrc(ev.flyer_url, { w: viewerWidth() }))}
            className="relative h-[375px] w-full cursor-zoom-in overflow-hidden rounded-xl bg-muted sm:h-[460px] md:h-[505px]"
            aria-label={`View flyer for ${title}`}
          >
            {ev.media_count > 0 && (
              <span className="absolute right-2 top-2 z-10 rounded-full bg-black/70 px-2.5 py-1 text-xs font-semibold text-white" data-testid="media-count">
                +{ev.media_count} more
              </span>
            )}
            {!src || broken ? (
              <span className="absolute inset-0 flex items-center justify-center bg-gradient-to-br from-primary/20 to-primary/5">
                <CalendarIcon className="h-12 w-12 text-primary/30" width="48" height="48" />
              </span>
            ) : (
              <>
                {/* The event's own tiny blur preview (blur_data_url) fills the fixed box until the real image is in. */}
                {ev.blur_data_url && !loaded && (
                  <span
                    aria-hidden="true"
                    className="absolute inset-0 scale-110 bg-cover bg-center blur-[20px]"
                    style={{ backgroundImage: `url("${ev.blur_data_url}")` }}
                  />
                )}
                {withImage && (
                  <img
                    src={src}
                    srcSet={srcSet || undefined}
                    sizes={srcSet ? SIZES : undefined}
                    alt={title}
                    loading={eager ? 'eager' : 'lazy'}
                    fetchpriority={eager ? 'high' : 'auto'}
                    decoding="async"
                    draggable="false"
                    onLoad={() => setLoaded(true)}
                    onError={() => setBroken(true)}
                    ref={(el) => { if (el?.complete && el.naturalWidth) setLoaded(true) }}
                    className={`h-full w-full rounded-xl object-cover transition-opacity duration-300 ${loaded || !ev.blur_data_url ? 'opacity-100' : 'opacity-0'} ${status === 'past' ? 'brightness-90' : ''}`}
                  />
                )}
                {withImage && <FlyerMotion ev={ev} active={!!selected} />}
              </>
            )}
            {cancelled && (
              <span className={`absolute left-2 right-2 top-2 rounded-md px-3 py-2 text-center text-sm font-bold uppercase tracking-wide ${ev.status === 'cancelled' ? 'bg-red-600 text-white' : 'bg-amber-500 text-black'}`}>{ev.status}</span>
            )}
          </button>
        </div>
        <ActionRail
          ev={ev}
          title={title}
          infoOpen={infoOpen}
          onInfo={() => setInfoOpen(v => !v)}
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
          upcoming={upcoming}
          ticketUrl={ticketUrl}
          ticketPrice={price}
          onShare={share}
          onFollow={() => { onToggleAll(ev, entertainers); setFollowBurst(b => b + 1) }}
          onCalendar={() => { onCalendar(ev); flashCal() }}
        />
      </div>

      <div className="mt-1 px-1">
        <h2 className="line-clamp-2 rounded bg-muted/30 px-2 py-0.5 font-display text-lg font-bold uppercase tracking-wide" data-testid="slide-title">{title}</h2>
        {ev.promoter && <p className="mt-0.5 truncate px-2 text-[10px] text-muted-foreground/70">Presented by {ev.promoter}</p>}
        {series.isSeries && <div className="mt-1 px-2"><SeriesNav ev={ev} list={series.list} prev={series.prev} next={series.next} go={series.go} info={series.info} now={now} /></div>}
        {ev.description && (
          <button type="button" onClick={() => setExpanded(v => !v)} aria-expanded={expanded} className="block w-full text-left">
            <span className={`mt-1 px-2 text-xs text-muted-foreground ${expanded ? 'block' : 'line-clamp-3'}`}>{ev.description}</span>
          </button>
        )}
        {expanded && ev.special_details && <p className="mt-1 px-2 text-xs text-muted-foreground">{ev.special_details}</p>}
        <div className="mx-2 mt-2 h-px bg-gradient-to-r from-transparent via-border to-transparent" />

        {infoOpen && (
          <div className="space-y-2 px-2 py-2" data-testid="info-panel">
            {dateLine && (
              <p className={`text-xs font-bold uppercase tracking-wide ${TONE[tone]}`} data-testid="slide-date">
                {(livePulse || tone === 'today') && upcoming && (
                  <span className={`mr-1.5 inline-block h-1.5 w-1.5 -translate-y-px rounded-full bg-current ${livePulse ? 'animate-pulse' : ''}`} aria-hidden="true" />
                )}
                {dateLine}
              </p>
            )}
            {(showName || addressText) && (
              <div>
                {showName && <p className="text-xs font-semibold text-foreground">{venueName}</p>}
                {addressText && (
                  <a href={mapHref} target="_blank" rel="noopener noreferrer" className="block break-words text-xs text-muted-foreground hover:text-foreground" aria-label={`${showName ? venueName + ', ' : ''}${addressText}. Open map`}>
                    <MapPinIcon className="mr-0.5 inline h-3 w-3" width="12" height="12" />{addressText}
                  </a>
                )}
              </div>
            )}
            {entertainers.length > 0 && (
              <div data-testid="entertainers">
                <p className="mb-0.5 text-[9px] font-semibold uppercase tracking-wider text-muted-foreground">Entertainers</p>
                <div className="flex flex-wrap gap-1">
                  {entertainers.map(e => (
                    <EntertainerChip key={e.key} name={e.name} following={follows.has(e.key)} onToggle={() => onToggleFollow(e)} />
                  ))}
                </div>
              </div>
            )}
            {upcoming && (price || ticketUrl) && (
              <div data-testid="slide-price">
                {price === 'Free' ? (
                  ticketUrl
                    ? <a href={ticketUrl} target="_blank" rel="noopener noreferrer" className={`${pill} bg-green-600`} data-testid="tickets-link">{tickIcon}FREE</a>
                    : <span className={`${pill} bg-green-600`}>{tickIcon}FREE</span>
                ) : price ? (
                  ticketUrl
                    ? <a href={ticketUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-[10px] text-green-600 hover:underline sm:text-xs" data-testid="tickets-link">{tickIcon}Tickets: {price}</a>
                    : <span className="inline-flex items-center gap-1 text-[10px] text-muted-foreground sm:text-xs">{tickIcon}Tickets: {price}</span>
                ) : (
                  <a href={ticketUrl} target="_blank" rel="noopener noreferrer" className={`${pill} bg-green-600/90`} data-testid="tickets-link">{tickIcon}Tickets</a>
                )}
              </div>
            )}
            {fine && <p className="text-[10px] text-muted-foreground">{fine}</p>}
          </div>
        )}
      </div>
      <p className="sr-only">Event {index + 1} of {total}</p>
    </article>
  )
}

export default memo(EventSlide)
