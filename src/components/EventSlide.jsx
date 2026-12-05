import { memo, useEffect, useRef, useState } from 'react'
import { eventStatus, mapsUrl, ticketPriceLabel, cardDateLine, proximityTone } from '../lib/eventTime'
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
import { MapPinIcon, TicketIcon, CalendarIcon, ShareIcon, StarIcon, StarOutlineIcon, CheckIcon } from './Icons'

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

// The flyer is a full-width 4:5 box (height capped so the byline, flyer, Share bar, title, venue and date all fit above
// the fold on a 390x844 phone), so nothing moves while images load. Slides within 1 of the one on screen load eagerly
// with high priority; two to three away are lazy; the rest do not request an image at all (there can be hundreds).
// sizes = real box width: 100vw - 8px container - 8px slide gutters - 8px = 100vw - 24px on phones; 528px max.
const SIZES = '(max-width: 640px) calc(100vw - 24px), 528px'

// Flyer-first card (a deliberate change from the original's flyer + 48px side rail):
// byline, full-width flyer, Share bar, title, venue, date/time, price + tickets, entertainers, clamped description.
function EventSlide({
  ev: baseEv, now, index, total, eager, withImage, selected, follows, shareCue, onToggleFollow, onToggleAll, onShare, onSaveImage, onCopyLink, onCalendar, onOpenFlyer,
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

  const byline = organizerByline(ev)
  const [menuOpen, setMenuOpen] = useState(false)
  const [loaded, setLoaded] = useState(false)
  const [broken, setBroken] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const [shareDone, shareBurst, flashShare] = useFlash()
  const [followBurst, setFollowBurst] = useState(0)

  async function share() {
    const r = await onShare(ev)
    if (r === 'shared' || r === 'copied') flashShare()
  }
  const allFollowed = entertainers.length > 0 && followedN === entertainers.length
  const followLabel = allFollowed
    ? `Following ${entertainers.length === 1 ? entertainers[0].name : `${entertainers.length} entertainers`}. Tap to unfollow`
    : `Follow ${entertainers.length === 1 ? entertainers[0].name : `all ${entertainers.length} entertainers`}`

  const tickIcon = <TicketIcon className="h-3 w-3" width="12" height="12" />
  const closeMenu = () => setMenuOpen(false)
  const sub = [cardDateLine(ev, now), venueName && !venueIsAddress ? venueName : ''].filter(Boolean).join(' · ')
  const iconBtn = 'flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-border bg-muted/40 text-foreground/70 transition-colors hover:bg-muted/70 active:scale-95'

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
        className="relative block aspect-[4/5] max-h-[calc(100svh-420px)] min-h-[280px] w-full cursor-zoom-in overflow-hidden rounded-xl bg-muted sm:max-h-[640px]"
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

      {/* Share bar: one wide, muted, outlined Share (opens the menu) with small Follow and Tickets buttons. */}
      <div className="mt-2 flex gap-2" role="group" aria-label={`Actions for ${title}`}>
        <button type="button" onClick={() => { setMenuOpen(true) }} data-testid="share-bar" aria-haspopup="dialog" aria-label={`Share ${title}`}
          className={`flex h-11 min-w-0 flex-1 items-center justify-center gap-2 rounded-lg border border-border bg-muted/40 font-display text-[15px] font-semibold text-foreground/90 transition-colors hover:bg-muted/70 active:scale-[0.99] ${shareCue ? 'anim-share-cue' : ''}`}>
          {shareDone ? <CheckIcon width="18" height="18" className="text-primary" /> : <ShareIcon width="18" height="18" className="text-primary" />}
          {shareDone ? 'Shared' : 'Share'}
        </button>
        {entertainers.length > 0 && (
          <button type="button" onClick={() => { onToggleAll(ev, entertainers); setFollowBurst(b => b + 1) }} aria-label={followLabel} title={followLabel} aria-pressed={allFollowed} data-testid="rail-follow"
            className={`${iconBtn} ${allFollowed ? 'border-primary/50 bg-primary/10 text-primary' : ''} ${followBurst > 0 && allFollowed ? 'anim-pop' : ''}`}>
            {allFollowed ? <StarIcon width="18" height="18" /> : followedN > 0 ? <StarIcon width="18" height="18" className="opacity-50" /> : <StarOutlineIcon width="18" height="18" />}
          </button>
        )}
        {upcoming && ticketUrl && (
          <a href={ticketUrl} target="_blank" rel="noopener noreferrer" aria-label={price ? `Tickets, ${price}` : 'Tickets'} title="Tickets" data-testid="rail-tickets" className={iconBtn}>
            <TicketIcon width="18" height="18" />
          </a>
        )}
      </div>

      <div className="mt-3 px-1">
        <h2 className="line-clamp-2 rounded bg-muted/30 px-2 py-0.5 font-display text-lg font-bold uppercase tracking-wide" data-testid="slide-title">{title}</h2>
        {series.isSeries && <div className="mt-1 px-2"><SeriesNav ev={ev} list={series.list} prev={series.prev} next={series.next} go={series.go} info={series.info} now={now} /></div>}
        <div className="space-y-1.5 px-2 pt-2" data-testid="info-panel">
          {(showName || addressText) && (
            <div>
              {showName && <p className="text-sm font-semibold text-foreground">{venueName}</p>}
              {addressText && (
                <a href={mapHref} target="_blank" rel="noopener noreferrer" className="block break-words text-xs text-muted-foreground hover:text-foreground" aria-label={`${showName ? venueName + ', ' : ''}${addressText}. Open map`}>
                  <MapPinIcon className="mr-0.5 inline h-3 w-3" width="12" height="12" />{addressText}
                </a>
              )}
            </div>
          )}
          {dateLine && (
            <p className={`text-xs font-bold uppercase tracking-wide ${TONE[tone]}`} data-testid="slide-date">
              {(livePulse || tone === 'today') && upcoming && (
                <span className={`mr-1.5 inline-block h-1.5 w-1.5 -translate-y-px rounded-full bg-current ${livePulse ? 'animate-pulse' : ''}`} aria-hidden="true" />
              )}
              {dateLine}
            </p>
          )}
          {upcoming && (price || ticketUrl) && (
            <div data-testid="slide-price">
              {ticketUrl ? (
                <a href={ticketUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 rounded-full border border-border px-2.5 py-1 text-xs font-semibold text-foreground/80 hover:bg-muted/60" data-testid="tickets-link">
                  {tickIcon}{price === 'Free' ? 'Free' : price ? `Tickets: ${price}` : 'Tickets'}<span className="text-muted-foreground">↗</span>
                </a>
              ) : (
                <span className="inline-flex items-center gap-1 text-xs font-semibold text-muted-foreground">{tickIcon}{price === 'Free' ? 'Free' : `Tickets: ${price}`}</span>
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
          {fine && <p className="text-[10px] text-muted-foreground">{fine}</p>}
          {ev.description && (
            <button type="button" onClick={() => setExpanded(v => !v)} aria-expanded={expanded} className="block w-full text-left">
              <span className={`text-xs text-muted-foreground ${expanded ? 'block' : 'line-clamp-3'}`}>{ev.description}</span>
            </button>
          )}
          {expanded && ev.special_details && <p className="text-xs text-muted-foreground">{ev.special_details}</p>}
        </div>
      </div>
      <p className="sr-only">Event {index + 1} of {total}</p>
      {menuOpen && (
        <ShareSheet
          title={title}
          sub={sub}
          thumb={src ? flyerSrc(ev.flyer_url, { w: 320 }) : ''}
          canSave={!!ev.flyer_url}
          canCalendar={upcoming}
          onShare={share}
          onSave={() => onSaveImage(ev)}
          onCopy={() => onCopyLink(ev)}
          onCalendar={() => onCalendar(ev)}
          onClose={closeMenu}
        />
      )}
    </article>
  )
}

export default memo(EventSlide)
