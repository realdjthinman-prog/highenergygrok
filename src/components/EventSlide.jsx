import { memo, useEffect, useRef, useState } from 'react'
import { eventStatus, minPriceLabel, cardDateLine, proximityTone } from '../lib/eventTime'
import { directionsUrl } from '../lib/maps'
import { knownFlyerSize, rememberFlyerSize } from '../lib/flyerRatio'
import { eventTitle, calmTitle, looksLikeAddress, cityFromAddress } from '../lib/text'
import { flyerSrc, flyerSrcSet, prefetchFlyer, viewerWidth } from '../lib/flyer'
import { externalUrl } from '../lib/url'
import { entertainersOf } from '../lib/follow'
import { useFlyerAccent } from '../lib/useAccent'
import EntertainerChip from './EntertainerChip'
import ShareSheet from './ShareSheet'
import FlyerMotion from './FlyerMotion'
import SeriesNav, { useSeriesOccurrence } from './SeriesNav'
import { organizerByline } from '../lib/organizer'
import { MapPinIcon, TicketIcon, CalendarIcon, CalendarPlusIcon, ShareIcon, StarIcon, StarOutlineIcon, CheckIcon } from './Icons'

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

// The WHOLE flyer at its natural proportions and the full card width: the box reserves exactly the flyer's own aspect
// ratio (from the blur preview's header, a ratio remembered from an earlier load, else 4:5 until it loads - see
// lib/flyerRatio.js), so nothing moves while images load and nothing is cropped. Slides within 1 of the one on screen
// load eagerly with high priority; two to three away are lazy; the rest do not request an image at all (hundreds exist).
// sizes = real box width: 100vw - 8px container - 8px slide gutters - 8px = 100vw - 24px on phones; 528px max.
const SIZES = '(max-width: 640px) calc(100vw - 24px), 528px'

// Flyer-first card (a deliberate change from the original's flyer + 48px side rail):
// byline, full uncropped flyer, labelled action row (Share, Calendar, Tickets, Follow), title, venue (tap for directions),
// date/time, price, entertainers, clamped description.
function EventSlide({
  ev: baseEv, now, index, total, eager, withImage, selected, follows, shareCue, onToggleFollow, onToggleAll, onShare, onSaveImage, onShareStory, onCopyLink, onCalendar, onOpenFlyer,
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
  const minPrice = minPriceLabel(ev)
  const ticketUrl = externalUrl(ev.ticket_url)
  const upcoming = status !== 'past'

  const venueName = ev.venue ? calmTitle(ev.venue) : ''
  const venueIsAddress = looksLikeAddress(venueName)
  const city = ev.city || cityFromAddress(ev.venue_address)
  const addressText = ev.venue_address || (venueIsAddress ? venueName : '') || city || ''
  const showName = venueName && !venueIsAddress && norm(venueName) !== norm(addressText)
  const mapHref = directionsUrl(ev)

  const cancelled = ev.status === 'cancelled' || ev.status === 'postponed'
  const src = flyerSrc(ev.flyer_url, { w: 960 })
  const srcSet = flyerSrcSet(ev.flyer_url)
  const fine = [ev.age_restriction, ev.dress_code].filter(Boolean).join(' · ')
  const tone = proximityTone(ev, now)
  const dateLine = cardDateLine(ev, now)
  const livePulse = status === 'live'

  const byline = organizerByline(ev)
  const [menuOpen, setMenuOpen] = useState(false)
  const [loaded, setLoaded] = useState(false)
  const [size, setSize] = useState(() => knownFlyerSize(ev))
  useEffect(() => { const k = knownFlyerSize(ev); setSize(prev => (Math.abs(prev.ratio - k.ratio) > 0.002 ? k : prev)) }, [ev.flyer_url]) // eslint-disable-line react-hooks/exhaustive-deps -- a series card can switch to another date's flyer
  // Once the image is in, its real proportions replace the estimate (exact for the next visit too).
  const noteLoaded = (el) => {
    setLoaded(true)
    const w = el.naturalWidth, h = el.naturalHeight
    if (w > 0 && h > 0) { rememberFlyerSize(ev.flyer_url, w, h); const k = knownFlyerSize(ev); setSize(prev => (Math.abs(prev.ratio - k.ratio) > 0.002 ? k : prev)) }
  }
  const [broken, setBroken] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const [shareDone, shareBurst, flashShare] = useFlash()
  const [calDone, , flashCal] = useFlash()
  const [followBurst, setFollowBurst] = useState(0)

  async function share() {
    const r = await onShare(ev)
    if (r === 'shared' || r === 'copied') flashShare()
  }
  const allFollowed = entertainers.length > 0 && followedN === entertainers.length
  const followLabel = allFollowed
    ? `Following ${entertainers.length === 1 ? entertainers[0].name : `${entertainers.length} entertainers`}. Tap to unfollow`
    : `Follow ${entertainers.length === 1 ? entertainers[0].name : `all ${entertainers.length} entertainers`}`

  const closeMenu = () => setMenuOpen(false)
  const sub = [cardDateLine(ev, now), venueName && !venueIsAddress ? venueName : ''].filter(Boolean).join(' · ')
  // 36px tall bars; the ::before extends the touch area to 44px without taking layout space.
  const actBtn = 'relative flex h-9 min-w-0 flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border border-border/70 bg-transparent px-2 text-xs font-semibold text-foreground/80 transition-colors before:absolute before:inset-x-0 before:-inset-y-1 before:content-[\'\'] hover:bg-muted/50 active:scale-[0.98]'
  const iconBtn = 'relative flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-border/70 text-foreground/70 transition-colors before:absolute before:-inset-1 before:content-[\'\'] hover:bg-muted/50 active:scale-95'

  return (
    <article
      aria-label={`${title}${dateLine ? `, ${dateLine}` : ''}`}
      data-status={status}
      data-testid="event-slide"
      style={{ '--accent': `${accent.h} ${accent.s}% ${accent.l}%` }}
    >
      {byline && <p className="mb-1.5 truncate px-1 text-[11px] leading-none text-muted-foreground/80" data-testid="slide-byline">by <span className="font-semibold text-muted-foreground">{byline}</span></p>}
      <button
        type="button"
        onClick={(e) => ev.flyer_url && onOpenFlyer(ev, e.currentTarget.querySelector('img')?.currentSrc || '')}
        onPointerDown={() => ev.flyer_url && prefetchFlyer(flyerSrc(ev.flyer_url, { w: viewerWidth() }))}
        style={{ aspectRatio: size.ratio }}
        className="relative mx-auto block w-full cursor-zoom-in overflow-hidden rounded-xl bg-muted"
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
              <span aria-hidden="true" className="absolute inset-0 scale-110 bg-cover bg-center blur-[20px]" style={{ backgroundImage: `url("${ev.blur_data_url}")` }} />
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
                onLoad={(e) => noteLoaded(e.currentTarget)}
                onError={() => setBroken(true)}
                ref={(el) => { if (el?.complete && el.naturalWidth && !loaded) noteLoaded(el) }}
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

      {/* Key info sits directly under the flyer, in priority order: title, venue name, address (tap = directions), date and
          time, price. The action row follows it (slim, so it never pushes the info down); lineup and description come last. */}
      <div className="mt-2 px-1">
        <h2 className="line-clamp-2 rounded bg-muted/30 px-2 py-0.5 font-display text-lg font-bold uppercase tracking-wide" data-testid="slide-title">{title}</h2>
        {series.isSeries && <div className="mt-1 px-2"><SeriesNav ev={ev} list={series.list} prev={series.prev} next={series.next} go={series.go} info={series.info} now={now} /></div>}
        <div className="px-2 pt-1" data-testid="info-panel">
          {showName && <p className="text-base font-semibold leading-snug text-foreground" data-testid="slide-venue">{venueName}</p>}
          {addressText && (
            <a href={mapHref} target="_blank" rel="noopener noreferrer" data-testid="venue-address"
              className="-mb-2.5 flex items-center gap-1 break-words pb-3 pt-1 text-xs leading-4 text-muted-foreground active:text-foreground"
              aria-label={`Directions to ${[showName ? venueName : '', addressText].filter(Boolean).join(', ')}`}>
              <MapPinIcon className="h-3 w-3 shrink-0 opacity-60" width="12" height="12" />
              <span className="min-w-0 underline decoration-muted-foreground/30 underline-offset-2">{addressText}</span>
            </a>
          )}
          {(dateLine || minPrice) && (
            <p className="mt-0.5 text-xs font-bold uppercase tracking-wide" data-testid="slide-date-price">
              {dateLine && (
                <span className={TONE[tone]} data-testid="slide-date">
                  {(livePulse || tone === 'today') && upcoming && (
                    <span className={`mr-1.5 inline-block h-1.5 w-1.5 -translate-y-px rounded-full bg-current ${livePulse ? 'animate-pulse' : ''}`} aria-hidden="true" />
                  )}
                  {dateLine}
                </span>
              )}
              {dateLine && minPrice && <span className="text-muted-foreground"> · </span>}
              {minPrice && <span className="font-semibold text-foreground/80" data-testid="slide-price">{minPrice}</span>}
            </p>
          )}
        </div>
      </div>

      {/* Action row: slim, low-profile (36px bars, each with a 44px touch area), labelled. Share (opens the sharing menu) is
          the primary one; Calendar for upcoming events; Tickets only with a ticket link; Follow when the lineup is known. */}
      <div className="mt-2.5 flex gap-1.5 px-1" role="group" aria-label={`Actions for ${title}`}>
        <button type="button" onClick={() => setMenuOpen(true)} data-testid="share-bar" aria-haspopup="dialog" aria-label={`Share ${title}`}
          className={`${actBtn} border-primary/30 bg-primary/10 text-primary ${shareCue ? 'anim-share-cue' : ''}`}>
          {shareDone ? <CheckIcon width="15" height="15" /> : <ShareIcon width="15" height="15" />}
          <span>{shareDone ? 'Shared' : 'Share'}</span>
        </button>
        {upcoming && (
          <button type="button" onClick={() => { onCalendar(ev); flashCal() }} data-testid="rail-calendar" aria-label="Add to calendar" className={actBtn}>
            {calDone ? <CheckIcon width="15" height="15" className="text-primary" /> : <CalendarPlusIcon width="15" height="15" />}
            <span>{calDone ? 'Added' : 'Calendar'}</span>
          </button>
        )}
        {upcoming && ticketUrl && (
          <a href={ticketUrl} target="_blank" rel="noopener noreferrer" aria-label={minPrice ? `Tickets, ${minPrice}` : 'Tickets'} data-testid="rail-tickets" className={actBtn}>
            <TicketIcon width="15" height="15" />
            <span>Tickets</span>
          </a>
        )}
        {entertainers.length > 0 && (
          <button type="button" onClick={() => { onToggleAll(ev, entertainers); setFollowBurst(b => b + 1) }} aria-label={followLabel} title={followLabel} aria-pressed={allFollowed} data-testid="rail-follow"
            className={`${iconBtn} ${allFollowed ? 'border-primary/50 bg-primary/10 text-primary' : ''} ${followBurst > 0 && allFollowed ? 'anim-pop' : ''}`}>
            {allFollowed ? <StarIcon width="16" height="16" /> : followedN > 0 ? <StarIcon width="16" height="16" className="opacity-50" /> : <StarOutlineIcon width="16" height="16" />}
          </button>
        )}
      </div>

      <div className="mt-1 space-y-1.5 px-3 pt-1.5">
        {withImage && entertainers.length > 0 && (
          <div data-testid="entertainers">
            <p className="mb-0.5 text-[9px] font-semibold uppercase tracking-wider text-muted-foreground">Entertainers</p>
            <div className="flex flex-wrap gap-1">
              {entertainers.map(e => (
                <EntertainerChip key={e.key} name={e.name} following={follows.has(e.key)} onToggle={() => onToggleFollow(e)} />
              ))}
            </div>
          </div>
        )}
        {fine && <p className="text-[10px] text-muted-foreground">{fine}</p>}
        {ev.description && (
          <button type="button" onClick={() => setExpanded(v => !v)} aria-expanded={expanded} className="block w-full text-left">
            <span className={`text-xs text-muted-foreground ${expanded ? 'block' : 'line-clamp-3'}`}>{ev.description}</span>
          </button>
        )}
        {expanded && ev.special_details && <p className="text-xs text-muted-foreground">{ev.special_details}</p>}
      </div>
      <p className="sr-only">Event {index + 1} of {total}</p>
      {menuOpen && (
        <ShareSheet
          title={title}
          sub={sub}
          thumb={src ? flyerSrc(ev.flyer_url, { w: 320 }) : ''}
          hasFlyer={!!ev.flyer_url}
          onFriend={share}
          onStory={() => onShareStory(ev)}
          onSave={() => onSaveImage(ev)}
          onCopy={() => onCopyLink(ev)}
          onClose={closeMenu}
        />
      )}
    </article>
  )
}

export default memo(EventSlide)
