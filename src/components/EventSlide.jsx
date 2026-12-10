import { memo, useEffect, useRef, useState } from 'react'
import { eventStatus, minPriceLabel, cardDateLine, proximityTone, dateLines } from '../lib/eventTime'
import { directionsUrl } from '../lib/maps'
import { knownFlyerSize, rememberFlyerSize } from '../lib/flyerRatio'
import { eventTitle, calmTitle, looksLikeAddress, cityFromAddress } from '../lib/text'
import { flyerSrc, flyerSrcSet } from '../lib/flyer'
import { entertainersOf } from '../lib/follow'
import { useFlyerAccent } from '../lib/useAccent'
import FlyerMotion from './FlyerMotion'
import SeriesNav, { useSeriesOccurrence } from './SeriesNav'
import { organizersOf } from '../lib/organizer'
import { normalizeName } from '../lib/entertainers'
import VerifiedMark from './VerifiedMark'
import { MapPinIcon, CalendarIcon, PencilIcon, MoreIcon } from './Icons'
import EventMoreSheet from './EventMoreSheet'
import { canManageEvent, isOwnEvent } from '../lib/eventPerms'
import { useOwnedIds } from '../lib/ownedEvents'
import { eventApprovalBadge } from '../lib/moderation'
import ReportButton from './ReportButton'
import { visibilityBadgesFor } from '../lib/eventVisibility'

// getProximityColor from the original (event-card.tsx 501-514): only the date line is coloured.
const TONE = {
  past: 'text-muted-foreground',
  today: 'text-orange-500',
  tomorrow: 'text-amber-500',
  week: 'text-yellow-500',
  later: 'text-foreground',
}

const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()

// The WHOLE flyer at its natural proportions and the full card width: the box reserves exactly the flyer's own aspect
// ratio (from the blur preview's header, a ratio remembered from an earlier load, else 4:5 until it loads - see
// lib/flyerRatio.js), so nothing moves while images load and nothing is cropped. Slides within 1 of the one on screen
// load eagerly with high priority; two to three away are lazy; the rest do not request an image at all (hundreds exist).
// sizes = real box width: 100vw - 8px container - 8px slide gutters - 8px = 100vw - 24px on phones; 528px max.
const SIZES = '(max-width: 640px) calc(100vw - 24px), 528px'

// Flyer-first card (a deliberate change from the original's flyer + 48px side rail), on its own blurred copy of the flyer:
// byline, full uncropped flyer, title, venue, address (tap = directions), date/time + price, entertainers, age / dress
// code, and the description LAST. The actions (Share, Calendar or Recap, Tickets) are not in the card: they float above
// the tab bar for the card on screen (EventSwiper), and the page scrolls until the description clears them.
function EventSlide({
  ev: baseEv, matchNote = null, now, index, total, eager, withImage, selected, follows, onToggleFollow, onToggleAll, onOpenFlyer, onActive, verified = null, userId = null, isAdmin = false, onEdit,
}) {
  // A series card can step to its other occurrences; `ev` is whichever occurrence is on screen.
  const series = useSeriesOccurrence(baseEv, selected)
  const owned = useOwnedIds() // my event ids (events.owner_id is private, so cards don't carry it)
  const ev = series.ev
  const status = eventStatus(ev, now)
  const title = eventTitle(ev)
  const entertainers = entertainersOf(ev)
  const followedN = entertainers.filter(e => follows.has(e.key)).length
  // eager / withImage come from the swiper (distance from the slide on screen), so a swipe changes props on a handful
  // of slides only and memo() skips the other ~280. The accent is sampled for the slide on screen, after it settles.
  const accent = useFlyerAccent(selected ? flyerSrc(ev.flyer_url, { w: 320 }) : '')
  const minPrice = minPriceLabel(ev)
  const upcoming = status !== 'past'

  const venueName = ev.venue ? calmTitle(ev.venue) : ''
  const venueIsAddress = looksLikeAddress(venueName)
  const city = ev.city || cityFromAddress(ev.venue_address)
  const addressText = ev.venue_address || (venueIsAddress ? venueName : '') || city || ''
  const showName = venueName && !venueIsAddress && norm(venueName) !== norm(addressText)
  const mapHref = directionsUrl(ev)

  const cancelled = ev.status === 'cancelled' || ev.status === 'postponed'
  const visBadges = visibilityBadgesFor(ev, { userId, isAdmin, owned }) // Hidden (owner/admin only) and Archived (anyone with the link)
  const approval = eventApprovalBadge(ev)   // pending / rejected events are only ever served to their owner and the admins
  const src = flyerSrc(ev.flyer_url, { w: 960 })
  const srcSet = flyerSrcSet(ev.flyer_url)
  const fine = [ev.age_restriction, ev.dress_code].filter(Boolean).join(' · ')
  const tone = proximityTone(ev, now)
  const dateLine = cardDateLine(ev, now)
  const partLines = dateLines(ev, now) // multi-date event: each printed date with its label and time
  const livePulse = status === 'live'

  // Byline names, each with its person id when event_people had one (for the verified mark).
  const orgIds = new Map((ev.organizer_people || []).map(p => [normalizeName(p.name), p.id]))
  const byline = organizersOf(ev).map(name => ({ name, verified: !!verified?.people?.has(orgIds.get(normalizeName(name))) }))
  const [loaded, setLoaded] = useState(false)
  const [size, setSize] = useState(() => knownFlyerSize(ev))
  useEffect(() => { const k = knownFlyerSize(ev); setSize(prev => (Math.abs(prev.ratio - k.ratio) > 0.002 ? k : prev)) }, [ev.flyer_url]) // eslint-disable-line react-hooks/exhaustive-deps -- a series card can switch to another date's flyer
  // Once the image is in, its real proportions replace the estimate (exact for the next visit too).
  const noteLoaded = (el) => {
    setLoaded(true)
    // Decode now, off the main thread, so the first paint of a neighbour card during a swipe does not pay for it.
    if (eager && typeof el.decode === 'function') el.decode().catch(() => {})
    const w = el.naturalWidth, h = el.naturalHeight
    if (w > 0 && h > 0) { rememberFlyerSize(ev.flyer_url, w, h); const k = knownFlyerSize(ev); setSize(prev => (Math.abs(prev.ratio - k.ratio) > 0.002 ? k : prev)) }
  }
  const [broken, setBroken] = useState(false)
  const [moreOpen, setMoreOpen] = useState(false)
  // A drag that starts on the flyer is a scroll, not a tap: don't open full screen.
  const flyerPress = useRef(null)

  // Report (content flags) lives in the more sheet: signed-in users, not on their own events.
  const canReport = !!(userId && ev.id && !isOwnEvent(ev, userId, owned))
  const hasMore = entertainers.length > 0 || !!(ev.description || ev.special_details) || canReport
  const allFollowed = entertainers.length > 0 && followedN === entertainers.length
  const followLabel = allFollowed
    ? `Following ${entertainers.length === 1 ? entertainers[0].name : `${entertainers.length} entertainers`}. Tap to unfollow`
    : `Follow ${entertainers.length === 1 ? entertainers[0].name : `all ${entertainers.length} entertainers`}`

  // The floating action bar follows the occurrence on screen (a series card can step to another date).
  useEffect(() => { if (selected) onActive?.(ev, index) }, [selected, ev, index, onActive])
  // Per-card backdrop: the event's own tiny blur preview stretched over the card (the browser's upscaling does the
  // blurring, so there is no CSS filter), darkened for legibility. Only the card on screen and its neighbours paint it.
  // Without a preview, a soft wash of the flyer's sampled accent colour.

  return (
    <article
      aria-label={`${title}${dateLine ? `, ${dateLine}` : ''}`}
      data-status={status}
      data-testid="event-slide"
      style={{ '--accent': `${accent.h} ${accent.s}% ${accent.l}%` }}
      className="relative isolate overflow-hidden rounded-[20px] px-1 pb-3.5 pt-1 sm:px-3 sm:pt-2.5"
    >
      {eager && (ev.blur_data_url ? (
        <span aria-hidden="true" data-testid="card-backdrop" className="absolute -inset-[15%] -z-20 bg-cover bg-center" style={{ backgroundImage: `url("${ev.blur_data_url}")` }} />
      ) : (
        <span aria-hidden="true" data-testid="card-backdrop" className="absolute inset-0 -z-20" style={{ background: 'radial-gradient(120% 80% at 50% 20%, hsl(var(--accent) / 0.45), hsl(var(--accent) / 0.12) 60%, transparent)' }} />
      ))}
      <span aria-hidden="true" className="absolute inset-0 -z-10 bg-gradient-to-b from-black/45 via-black/55 to-black/75" />
      <button
        type="button"
        onPointerDown={(e) => {
          flyerPress.current = { x: e.clientX, y: e.clientY, moved: false }
        }}
        onPointerMove={(e) => {
          const s = flyerPress.current
          if (!s || s.moved) return
          if (Math.abs(e.clientX - s.x) > 10 || Math.abs(e.clientY - s.y) > 10) s.moved = true
        }}
        onPointerCancel={() => { if (flyerPress.current) flyerPress.current.moved = true }}
        onClick={(e) => {
          if (flyerPress.current?.moved) return
          ev.flyer_url && onOpenFlyer(ev, e.currentTarget.querySelector('img')?.currentSrc || '')
        }}
        style={{ aspectRatio: size.ratio }}
        className="no-press flyer-hit relative mx-auto block w-full cursor-zoom-in overflow-hidden rounded-xl bg-muted"
        aria-label={`View flyer for ${title}`}
      >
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
                className={`h-full w-full rounded-xl object-cover transition-opacity duration-300 ${loaded ? 'opacity-100' : 'opacity-0'} ${status === 'past' ? 'brightness-90' : ''}`}
              />
            )}
            {withImage && <FlyerMotion ev={ev} active={!!selected} />}
          </>
        )}
        {approval && (
          <span className={`absolute left-2 right-2 ${cancelled ? 'top-14' : 'top-2'} rounded-md bg-black/80 px-3 py-2 text-center text-xs font-bold uppercase tracking-wide ${ev.moderation_status === 'rejected' ? 'text-red-300' : 'text-amber-300'}`} data-testid="approval-banner">
            {approval.label}<span className="mt-0.5 block text-[11px] font-normal normal-case tracking-normal text-gray-300">Only you and the admins can see this event.</span>
          </span>
        )}
        {cancelled && (
          <span className={`absolute left-2 right-2 top-2 rounded-md px-3 py-2 text-center text-sm font-bold uppercase tracking-wide ${ev.status === 'cancelled' ? 'bg-red-600 text-white' : 'bg-amber-500 text-black'}`}>{ev.status}{ev.status_reason && <span className="mt-0.5 block text-xs font-normal normal-case tracking-normal">{ev.status_reason}</span>}</span>
        )}
        {visBadges.map((b, i) => (
          <span key={b.key} style={{ top: `${0.5 + (cancelled || approval ? 3.5 : 0) + i * 3.25}rem` }}
            className={`absolute left-2 right-2 rounded-md px-3 py-2 text-center text-xs font-bold uppercase tracking-wide ${b.key === 'hidden' ? 'bg-zinc-900/90 text-zinc-100 ring-1 ring-white/30' : 'bg-slate-700/90 text-slate-100'}`} data-testid={`visibility-${b.key}`}>
            {b.label}<span className="mt-0.5 block text-[11px] font-normal normal-case tracking-normal text-gray-300">{b.note}</span>
          </span>
        ))}
      </button>

      {/* Key info sits directly under the flyer, in priority order: title, venue name, address (tap = directions), date and
          time, price. The action row follows it (slim, so it never pushes the info down); lineup and description come last. */}
      <div className="mt-1 px-1 sm:mt-2">
        <h2 className="line-clamp-2 rounded bg-muted/30 px-2 py-0.5 font-display text-lg font-bold uppercase tracking-wide" data-testid="slide-title">{title}</h2>
        {byline.length > 0 && (
          <p className="mt-0.5 truncate px-2 text-[10px] text-muted-foreground/70" data-testid="slide-byline">
            Presented by {byline.map((o, i) => (
              <span key={o.name}>{i > 0 && (i === byline.length - 1 ? ' & ' : ', ')}{o.name}{o.verified && <VerifiedMark size={10} className="ml-0.5" />}</span>
            ))}
          </p>
        )}
        {matchNote && <p className="mt-0.5 truncate px-2 text-[11px] text-brand/80" data-testid="slide-match-note">{matchNote}</p>}
        {onEdit && canManageEvent(ev, { userId, isAdmin, owned }) && (
          <div className="mt-1 px-2">
            <button type="button" onClick={() => onEdit(ev)} data-testid="edit-event"
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-full px-3 text-xs text-gray-300 ring-1 ring-white/15 hover:text-white">
              <PencilIcon width="13" height="13" /> Edit event
            </button>
          </div>
        )}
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
          {partLines.length > 0 && (
            <ul className="mt-1 space-y-0.5 text-xs leading-4 text-muted-foreground" data-testid="slide-date-list">
              {partLines.map((l, i) => (
                <li key={`${l.date}-${i}`}><span className="font-semibold text-foreground/80">{l.day}</span>{l.label ? ` · ${l.label}` : ''}{l.time ? ` · ${l.time}` : ''}</li>
              ))}
            </ul>
          )}
        </div>
      </div>

      {/* Age / dress code stay on the card (one line). The lineup and the description moved into the "more" sheet, so the
          floating action buttons no longer cover any text. */}
      {(fine || hasMore) && (
        <div className="mt-0.5 flex items-center gap-2 px-3 sm:mt-1.5">
          {fine && <p className="min-w-0 flex-1 text-[11px] text-muted-foreground" data-testid="slide-fine">{fine}</p>}
          {hasMore && (
            <button type="button" onClick={() => setMoreOpen(true)} aria-haspopup="dialog" aria-label={`More about ${title}: lineup and details`} data-testid="slide-more"
              className="relative ml-auto flex h-7 w-11 shrink-0 items-center justify-center rounded-full bg-white/10 text-white/80 ring-1 ring-white/15 transition active:scale-95 before:absolute before:-inset-2 before:content-['']">
              <MoreIcon width="18" height="18" />
            </button>
          )}
        </div>
      )}
      {moreOpen && (
        <EventMoreSheet title={title} entertainers={entertainers} follows={follows} verified={verified} onToggleFollow={onToggleFollow}
          onToggleAll={() => onToggleAll(ev, entertainers)} allFollowed={allFollowed} followedN={followedN} followLabel={followLabel}
          description={ev.description} details={ev.special_details} onClose={() => setMoreOpen(false)}
          footer={canReport ? <ReportButton ev={ev} userId={userId} /> : null} />
      )}
      <p className="sr-only">Event {index + 1} of {total}</p>
    </article>
  )
}

export default memo(EventSlide)
