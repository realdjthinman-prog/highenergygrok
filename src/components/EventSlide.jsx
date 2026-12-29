import { memo, useEffect, useRef, useState } from 'react'
import AiFlyerBadge from './AiFlyerBadge'
import AnimatedFlyerBadge from './AnimatedFlyerBadge'
import LinkOnlyGateBar from './LinkOnlyGateBar'
import { pt } from '../lib/pointerCopy'
import { Link } from 'react-router-dom'
import { eventStatus, minPriceLabel, cardDateLine, proximityTone, dateLines } from '../lib/eventTime'
import { directionsUrl } from '../lib/maps'
import { rememberFlyerSize } from '../lib/flyerRatio'
import { eventTitle, calmTitle, looksLikeAddress, cityFromAddress } from '../lib/text'
import { formatRecapBadge } from '../lib/recap'
import GoingCount from './GoingCount'
import { recapSocialOn } from '../lib/recapSocial'
import { flyerSrc, flyerSrcSet } from '../lib/flyer'
import { eventMedia } from '../lib/flyerMedia'
import { entertainersOf, useFollows } from '../lib/follow'
import { promoterPath } from '../lib/pageUrls'
import { venuePagePath, promoterSocialsOf } from '../lib/entitySocials'
import SocialIconLinks from './SocialIconLinks'
import { useFlyerAccent } from '../lib/useAccent'
import FlyerMotion from './FlyerMotion'
import SeriesNav, { useSeriesOccurrence } from './SeriesNav'
import RecurrenceChip from './RecurrenceChip'
import { recurrenceLabel } from '../lib/recurrence'
import { organizersOf } from '../lib/organizer'
import { normalizeName } from '../lib/entertainers'
import VerifiedMark from './VerifiedMark'
import EventTitleRow from './EventTitleRow'
import { MapPinIcon, CalendarIcon, MoreIcon, PlusIcon, CheckIcon } from './Icons'
import EventMoreSheet from './EventMoreSheet'
import CardActionsStatic from './CardActionsStatic'
import { isOwnEvent, canManageEvent } from '../lib/eventPerms'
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

// The WHOLE flyer, uncropped (object-contain), in whatever height the card has left after the details and the bottom row: the
// card is exactly one screen tall, so a tall flyer scales down instead of pushing the details below the fold (never less than
// 40% of the card). Slides within 1 of the one on screen
// load eagerly with high priority; two to three away are lazy; the rest do not request an image at all (hundreds exist).
// sizes = real box width: 100vw - 8px container - 8px slide gutters - 8px = 100vw - 24px on phones; 528px max.
const SIZES = '(max-width: 640px) calc(100vw - 24px), 528px'

// Flyer-first card, ONE full-screen surface with no inner scroll (user, 2026-12-11), on its own blurred copy of the flyer: full
// uncropped flyer, title, byline, venue, address (tap = directions), date/time + price, then the small "..." with age / dress code,
// then the bottom row: Share, Calendar (opens the calendar view), Tickets/Reserve (or Recap). The card on screen gets the live
// buttons from EventSwiper (`actions`); its neighbours show the same buttons, inert (CardActionsStatic), so nothing pops in mid-swipe.
const DATE_LIST_MAX = 2   // a long multi-date list shows 2 dates and "+N"; tapping it opens the rest (the flyer shrinks, down to 40% of the card)
function EventSlide({
  ev: baseEv, matchNote = null, now, index, total, eager, withImage, selected, follows, onToggleFollow, onToggleAll, onOpenFlyer, onActive, verified = null, userId = null, isAdmin = false, actions = null,
  staticBooked = 0, staticPaid = false, onEdit = null, recapStat = null, goingCount = null,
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
  const byline = organizersOf(ev).map(name => ({ name, verified: !!verified?.people?.has(orgIds.get(normalizeName(name))), socials: promoterSocialsOf(ev, name) }))
  const venueTo = showName ? venuePagePath(venueName) : ''
  const [loaded, setLoaded] = useState(false)
  const [datesOpen, setDatesOpen] = useState(false)
  const noteLoaded = (el) => {
    setLoaded(true)
    // Decode now, off the main thread, so the first paint of a neighbour card during a swipe does not pay for it.
    if (eager && typeof el.decode === 'function') el.decode().catch(() => {})
    const w = el.naturalWidth, h = el.naturalHeight
    if (w > 0 && h > 0) { rememberFlyerSize(ev.flyer_url, w, h); setNatRatio(r => (r && Math.abs(r - w / h) < 0.002 ? r : w / h)) } // the viewer and the share images still use the remembered ratio
  }
  const [broken, setBroken] = useState(false)
  const [fallbackPoster, setFallbackPoster] = useState(false)
  useEffect(() => { setBroken(false); setFallbackPoster(false) }, [ev.flyer_url])
  const directPoster = src.startsWith('/api/flyer?r=') ? eventMedia(ev).posterUrl : ''
  const imgSrc = fallbackPoster && directPoster ? directPoster : src
  const imgSrcSet = fallbackPoster ? '' : srcSet
  // Phones: the flyer box takes the picture's own aspect ratio, capped by the space left above the details, so the details sit
  // right under the visible flyer and any leftover height falls below the details (user, 2026-12-11). Ratio from the stored
  // flyer size, corrected from the loaded image.
  const [natRatio, setNatRatio] = useState(() => (ev.flyer_width > 0 && ev.flyer_height > 0 ? ev.flyer_width / ev.flyer_height : null))
  const flyerBoxRef = useRef(null)
  const [phone, setPhone] = useState(() => typeof window !== 'undefined' && !!window.matchMedia?.('(max-width: 767px)').matches)
  useEffect(() => {
    const mq = window.matchMedia?.('(max-width: 767px)')
    if (!mq) return undefined
    const on = () => setPhone(mq.matches)
    mq.addEventListener?.('change', on)
    return () => mq.removeEventListener?.('change', on)
  }, [])
  const sized = phone && !!natRatio && !!src && !broken
  const [moreOpen, setMoreOpen] = useState(false)
  // A drag that starts on the flyer is a scroll, not a tap: don't open full screen.
  const flyerPress = useRef(null)

  // Report (content flags) lives in the more sheet: signed-in users, not on their own events.
  const canEdit = !!(ev.id && onEdit && canManageEvent(ev, { userId, isAdmin, owned }))
  const canReport = !!(ev.id && !(userId && isOwnEvent(ev, userId, owned)))
  const hasMore = entertainers.length > 0 || !!(ev.description || ev.special_details) || canReport
  const allFollowed = entertainers.length > 0 && followedN === entertainers.length
  const followLabel = allFollowed
    ? pt(`Following ${entertainers.length === 1 ? entertainers[0].name : `${entertainers.length} entertainers`}. Tap to unfollow`)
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
      className="relative isolate flex h-full flex-col overflow-hidden rounded-[24px] px-2 pb-1.5 pt-1 ring-1 ring-white/15 sm:pb-2 sm:pt-2"
    >
      {eager && (ev.blur_data_url ? (
        <span aria-hidden="true" data-testid="card-backdrop" className="absolute -inset-[15%] -z-20 bg-cover bg-center" style={{ backgroundImage: `url("${ev.blur_data_url}")` }} />
      ) : (
        <span aria-hidden="true" data-testid="card-backdrop" className="absolute inset-0 -z-20" style={{ background: 'radial-gradient(120% 80% at 50% 20%, hsl(var(--accent) / 0.45), hsl(var(--accent) / 0.12) 60%, transparent)' }} />
      ))}
      <span aria-hidden="true" className="absolute inset-0 -z-10 bg-gradient-to-b from-black/45 via-black/55 to-black/75" />
      <LinkOnlyGateBar ev={ev} canEdit={canEdit} onEdit={onEdit} className="mb-1.5 shrink-0" />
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
        ref={flyerBoxRef}
        style={sized ? { aspectRatio: String(natRatio) } : undefined}
        className={`no-press flyer-hit relative mx-auto block min-h-[40%] w-full cursor-zoom-in overflow-hidden rounded-xl ${sized ? 'min-h-0 shrink grow-0' : 'flex-1'}`}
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
                src={imgSrc}
                srcSet={imgSrcSet || undefined}
                sizes={imgSrcSet ? SIZES : undefined}
                alt={title}
                loading={eager ? 'eager' : 'lazy'}
                fetchpriority={eager ? 'high' : 'auto'}
                decoding="async"
                draggable="false"
                onLoad={(e) => noteLoaded(e.currentTarget)}
                onError={() => {
                  if (!fallbackPoster && directPoster && directPoster !== src) setFallbackPoster(true)
                  else setBroken(true)
                }}
                ref={(el) => { if (el?.complete && el.naturalWidth && !loaded) noteLoaded(el) }}
                className={`h-full w-full rounded-xl object-contain object-top transition-opacity sm:object-center duration-300 ${loaded ? 'opacity-100' : 'opacity-0'} ${status === 'past' ? 'brightness-90' : ''}`}
              />
            )}
            {withImage && (
              <FlyerMotion
                ev={ev}
                active={!!selected}
                near={!!eager}
                className={`absolute inset-0 h-full w-full rounded-xl object-contain object-top sm:object-center ${status === 'past' ? 'brightness-90' : ''}`}
              />
            )}
          </>
        )}
        {src && !broken && <AnimatedFlyerBadge ev={ev} className="absolute right-2 top-2 z-[2]" />}
        {src && !broken && <AiFlyerBadge ev={ev} className="absolute bottom-2 left-2 z-[1]" />}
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
          time, price. It never shrinks; the flyer above gives up the height instead. */}
      <div className="mt-1 shrink-0 px-1 sm:mt-1.5">
        <EventTitleRow
          as="h2"
          title={title}
          titleTestId="slide-title"
          bylineTestId="slide-byline"
          hasByline={byline.length > 0}
          boxClassName="rounded bg-muted/30 px-2 sm:py-0.5"
          titleClassName="line-clamp-2 font-display text-lg font-bold uppercase leading-tight tracking-wide sm:leading-normal"
          inlineBylineClassName="text-[10px] leading-4 text-muted-foreground/70"
          stackedBylineClassName="mt-[2px] flex min-w-0 items-center px-2 text-[10px] leading-4 text-muted-foreground/70 sm:mt-0.5"
          gap={8}
          minInlineWidth={84}
          byline={byline.map((o, i) => {
            const sep = i > 0 ? (i === byline.length - 1 ? ' & ' : ', ') : ''
            return phone
              ? <PromoterLink key={o.name} name={o.name} verified={o.verified} sep={sep} socials={o.socials} />
              : (
                <span key={o.name} className="inline-flex min-w-0 items-center">
                  {sep && <span className="shrink-0">{sep}</span>}
                  {promoterPath(o.name)
                    ? <Link to={promoterPath(o.name)} data-testid="slide-promoter-link" aria-label={o.name + ', promoter page'} className="min-w-0 truncate underline decoration-muted-foreground/40 underline-offset-2 hover:text-foreground">{o.name}</Link>
                    : <span className="min-w-0 truncate">{o.name}</span>}
                  {o.verified && <VerifiedMark size={10} className="ml-0.5 shrink-0" />}
                  <SocialIconLinks socials={o.socials} name={o.name} className="ml-1" />
                </span>
              )
          })}
        />
        {matchNote && <p className="mt-0.5 truncate px-2 text-[11px] text-brand/80" data-testid="slide-match-note">{matchNote}</p>}
        {series.isSeries && <div className="mt-1 px-2"><SeriesNav ev={ev} list={series.list} prev={series.prev} next={series.next} go={series.go} info={series.info} now={now} /></div>}
        <div className="px-2 pt-0.5 sm:pt-1" data-testid="info-panel">
          {showName && (
            <p className="flex min-w-0 items-center gap-1.5 text-base font-semibold leading-tight text-foreground sm:leading-snug" data-testid="slide-venue">
              {venueTo
                ? <Link to={venueTo} data-testid="slide-venue-link" aria-label={venueName + ', venue page'} className="min-w-0 truncate underline decoration-muted-foreground/40 underline-offset-2 active:text-foreground">{venueName}</Link>
                : <span className="min-w-0 truncate">{venueName}</span>}
              <SocialIconLinks socials={ev.venue_socials} name={venueName} />
            </p>
          )}
          {addressText && (
            <a href={mapHref} target="_blank" rel="noopener noreferrer" data-testid="venue-address"
              className="-mb-1.5 flex items-center gap-1 break-words pb-1.5 pt-0.5 text-xs leading-4 text-muted-foreground active:text-foreground sm:-mb-2.5 sm:pb-3 sm:pt-1"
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
          {/* "Every Sunday": only when the event really repeats (stored cadence or the flyer's own words) and it is not a linked
              series, whose SeriesNav above already says "Every Friday · N dates". */}
          {!series.isSeries && <RecurrenceChip label={recurrenceLabel(ev)} className="mt-0.5" testid="slide-recurrence" />}
          {upcoming && ev.id && recapSocialOn() && Number(goingCount) > 0 && (
            <div className="mt-1"><GoingCount eventId={ev.id} count={goingCount} testid="slide-going-count" /></div>
          )}
          {!upcoming && ev.id && formatRecapBadge(recapStat) && (
            <Link
              to={`/events/${encodeURIComponent(ev.id)}/recap`}
              data-testid="slide-recap-badge"
              className="mt-1 inline-flex items-center gap-1 rounded-full border border-brand/30 bg-brand/10 px-2.5 py-0.5 text-[11px] font-semibold text-brand hover:bg-brand/20"
            >
              {formatRecapBadge(recapStat)}
            </Link>
          )}
          {partLines.length > 0 && (
            <ul className="mt-1 space-y-0.5 text-xs leading-4 text-muted-foreground" data-testid="slide-date-list">
              {(datesOpen ? partLines : partLines.slice(0, DATE_LIST_MAX)).map((l, i) => (
                <li key={`${l.date}-${i}`}><span className="font-semibold text-foreground/80">{l.day}</span>{l.label ? ` · ${l.label}` : ''}{l.time ? ` · ${l.time}` : ''}</li>
              ))}
              {partLines.length > DATE_LIST_MAX && (
                <li>
                  <button type="button" onClick={() => setDatesOpen(o => !o)} aria-expanded={datesOpen} data-testid="slide-date-more"
                    aria-label={datesOpen ? 'Show fewer dates' : `Show ${partLines.length - DATE_LIST_MAX} more dates`}
                    className="-my-2 inline-flex min-h-[40px] items-center font-semibold text-primary">{datesOpen ? '−' : `+${partLines.length - DATE_LIST_MAX}`}</button>
                </li>
              )}
            </ul>
          )}
        </div>
      </div>

      {/* Just below the date / time: age / dress code (one line) and the small "..." (lineup + description sheet), the size it
          always was. Then the bottom row: Share, Calendar, Tickets/Reserve. */}
      {(fine || hasMore) && (
        <div className="mt-0 flex shrink-0 items-center gap-2 px-3 sm:mt-0.5">
          {hasMore && (
            <button type="button" onClick={() => setMoreOpen(true)} aria-haspopup="dialog" aria-label={`More about ${title}: lineup and details`} data-testid="slide-more"
              className="relative flex h-5 w-9 shrink-0 items-center justify-center rounded-full bg-white/10 text-white/80 ring-1 ring-white/15 transition active:scale-95 before:absolute before:-inset-x-1.5 before:-inset-y-3 before:content-['']">
              <MoreIcon width="15" height="15" />
            </button>
          )}
          {fine && <p className="min-w-0 flex-1 text-[11px] text-muted-foreground" data-testid="slide-fine">{fine}</p>}
        </div>
      )}
      {/* Phones: the leftover height goes here, after the details, so Share / Calendar / Tickets stay at the bottom. */}
      <div className="min-h-0 flex-1 sm:hidden" aria-hidden="true" data-testid="card-spacer" />
      <div className="mt-1.5 flex h-11 shrink-0 items-center px-1 sm:mt-2.5 sm:h-12" data-testid="card-bottom-row">
        {actions || <CardActionsStatic ev={ev} now={now} booked={staticBooked} paid={staticPaid} />}
      </div>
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

// "Presented by <name>": the name opens the promoter's public page (/promoter/<slug>, Landing), with a small follow toggle beside it
// (follow kind 'promoter', the same store the promoter page's Follow button uses). The tap areas extend vertically with
// pseudo-elements so the line stays one tight row.
function PromoterLink({ name, verified, sep, socials }) {
  const f = useFollows()
  const key = normalizeName(name)
  const on = !!f.has?.(key, 'promoter')
  const to = promoterPath(name)
  return (
    <>
      {sep && <span className="shrink-0">{sep}</span>}
      {to ? (
        <Link to={to} data-testid="slide-promoter-link" aria-label={`${name}, promoter page`}
          className="relative min-w-0 truncate underline decoration-muted-foreground/40 underline-offset-2 active:text-foreground before:absolute before:-inset-x-1 before:-inset-y-3 before:content-['']">
          {name}
        </Link>
      ) : <span className="min-w-0 truncate">{name}</span>}
      {verified && <VerifiedMark size={10} className="ml-0.5 shrink-0" />}
      <SocialIconLinks socials={socials} name={name} className="ml-1" />
      <button type="button" onClick={() => (on ? f.unfollow(key, 'promoter') : f.follow({ key, name }, 'promoter'))} aria-pressed={on}
        aria-label={on ? pt(`Following ${name}. Tap to unfollow`) : `Follow ${name}`} data-testid="slide-promoter-follow"
        className={`relative ml-1 inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full ring-1 transition active:scale-95 before:absolute before:-inset-3 before:content-[''] ${on ? 'bg-brand/20 text-brand ring-brand/40' : 'bg-white/10 text-white/70 ring-white/15'}`}>
        {on ? <CheckIcon width="10" height="10" /> : <PlusIcon width="10" height="10" />}
      </button>
    </>
  )
}
