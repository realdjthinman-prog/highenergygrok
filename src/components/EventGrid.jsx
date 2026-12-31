import { createContext, memo, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import { recapSocialOn } from '../lib/recapSocial'
import { listEventGoingCounts } from '../lib/recapSocialApi'
import AiFlyerBadge from './AiFlyerBadge'
import { Link } from 'react-router-dom'
import { groupFeed } from '../lib/feedGroups'
import { eventStatus, cardDateLine, minPriceLabel } from '../lib/eventTime'
import { eventTitle, calmTitle } from '../lib/text'
import { flyerSrc, flyerSrcSet } from '../lib/flyer'
import { MapPinIcon } from './Icons'
import GoingCount from './GoingCount'
import { cityResolver, eventDisplayCity } from '../lib/categoryLanding'
import { useFeaturedPast } from '../lib/pastFeaturedApi'
import { orderPastWithFeatured } from '../lib/pastFeatured'

// City lookup built from the grid's events, so a missing city can be filled from known venue records.
const CityLookupContext = createContext(null)

// The events feed on desktop (lg+): a grid of flyer cards, grouped Today / This week / ... , instead of the phone's one-card swiper.
// A card opens the event page (/e/:id). Past events sit behind a button so the upcoming ones come first.
const SIZES = '(min-width: 1536px) 280px, (min-width: 1280px) 25vw, 33vw'

const Card = memo(function Card({ ev, now, eager, note, going = null }) {
  const status = eventStatus(ev, now)
  const title = eventTitle(ev)
  const date = cardDateLine(ev, now)
  const venue = ev.venue ? calmTitle(ev.venue) : ''
  const cityOf = useContext(CityLookupContext)
  const city = cityOf ? cityOf(ev) : eventDisplayCity(ev)
  const price = status === 'past' ? '' : minPriceLabel(ev)
  const cancelled = ev.status === 'cancelled' || ev.status === 'postponed'
  const src = flyerSrc(ev.flyer_url, { w: 480 })
  return (
    <li>
      <Link to={'/e/' + ev.id} data-testid="grid-card" data-status={status} aria-label={title + (date ? ', ' + date : '')}
        className="group block overflow-hidden rounded-2xl border border-border bg-[#101010] transition duration-150 hover:-translate-y-0.5 hover:border-brand/50 hover:shadow-[0_10px_30px_rgb(0_0_0/0.5)] focus-visible:-translate-y-0.5 focus-visible:border-brand/60">
        <div className="relative aspect-[4/5] overflow-hidden bg-zinc-900">
          {src ? (
            <img src={src} srcSet={flyerSrcSet(ev.flyer_url)} sizes={SIZES} alt="" loading={eager ? 'eager' : 'lazy'} decoding="async" draggable="false"
              className={'h-full w-full object-cover object-top transition duration-300 group-hover:scale-[1.02] ' + (status === 'past' ? 'opacity-70' : '')} />
          ) : <div className="flex h-full items-center justify-center text-xs text-zinc-600">No flyer</div>}
          {status === 'live' && <span className="absolute left-2.5 top-2.5 rounded-full bg-brand px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wide text-brand-fg">Live now</span>}
          {cancelled && <span className="absolute left-2.5 top-2.5 rounded-full bg-red-600 px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wide text-white">{ev.status === 'postponed' ? 'Postponed' : 'Cancelled'}</span>}
          <AiFlyerBadge ev={ev} className="absolute bottom-2.5 left-2.5" />
          {price && <span className="absolute bottom-2.5 right-2.5 rounded-full bg-black/75 px-2.5 py-0.5 text-xs font-semibold text-white ring-1 ring-white/15 backdrop-blur">{price}</span>}
        </div>
        <div className="space-y-1 px-3.5 pb-3.5 pt-3">
          <h3 className="truncate text-[15px] font-semibold leading-snug text-foreground">{title}</h3>
          {city && <p data-card-city="" className="truncate text-xs text-muted-foreground">{city}</p>}
          {date && <p className="truncate text-[13px] font-medium text-brand">{date}</p>}
          {venue && <p className="flex items-center gap-1 truncate text-xs text-muted-foreground"><MapPinIcon width="12" height="12" className="shrink-0" /><span className="truncate">{venue}</span></p>}
          {note && <p className="truncate text-[11px] text-muted-foreground/80">{note}</p>}
          {status !== 'past' && Number(going) > 0 && <div><GoingCount eventId={ev.id} count={going} testid="grid-going-count" /></div>}
        </div>
      </Link>
    </li>
  )
})

const GRID = 'grid grid-cols-3 gap-5 xl:grid-cols-4 2xl:grid-cols-5'

// top: an optional row under the heading (the category chips); after: under the upcoming sections, above past (carousels).
export default function EventGrid({ events, now, filtered = false, matchNotes = null, title = '', top = null, after = null }) {
  const [showPast, setShowPast] = useState(false)
  const { sections, past: allPast } = useMemo(() => groupFeed(events, now), [events, now])
  // Owner, Dec 31 2026: past events with reviews or recap media come first, most activity first; all others follow.
  // Search / filter results (filtered) keep their own order.
  const featuredPast = useFeaturedPast()
  const past = useMemo(() => (filtered ? allPast : orderPastWithFeatured(allPast, featuredPast)), [filtered, allPast, featuredPast])
  const notes = matchNotes || {}
  const socialOn = recapSocialOn()
  const [goingCounts, setGoingCounts] = useState({})
  const upcomingIdsKey = useMemo(
    () => (socialOn ? sections.flatMap(s => s.events).filter(e => e?.id).map(e => e.id).slice(0, 200).join(',') : ''),
    [sections, socialOn],
  )
  useEffect(() => {
    let live = true
    if (!upcomingIdsKey) { setGoingCounts({}); return }
    listEventGoingCounts(upcomingIdsKey.split(',')).then(map => { if (live) setGoingCounts(map) }, () => {})
    return () => { live = false }
  }, [upcomingIdsKey])
  let seen = 0
  const resolveCity = useMemo(() => cityResolver(events), [events])
  const cityOf = useCallback((ev) => eventDisplayCity(ev, resolveCity), [resolveCity])

  return (
    <CityLookupContext.Provider value={cityOf}>
    <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain" data-testid="event-grid">
      <div className="mx-auto w-full max-w-[96rem] px-6 pb-16 pt-5">
        <div className="mb-1 flex items-baseline justify-between">
          <h2 className="text-2xl font-bold tracking-tight text-foreground">{title || (filtered ? 'Results' : 'Events')}</h2>
          <p className="text-sm text-muted-foreground">{sections.reduce((n, s) => n + s.events.length, 0)} upcoming{past.length ? ' · ' + past.length + ' past' : ''}</p>
        </div>
        {top}
        {sections.map(s => (
          <section key={s.id} aria-label={s.label} className="mt-7">
            <h3 className="mb-3 text-sm font-semibold uppercase tracking-wider text-muted-foreground">{s.label}</h3>
            <ul className={GRID}>
              {s.events.map(ev => <Card key={ev.id + ':' + s.id} ev={ev} now={now} eager={seen++ < 8} note={notes[ev.id]} going={socialOn ? (goingCounts[ev.id] || 0) : null} />)}
            </ul>
          </section>
        ))}
        {sections.length === 0 && past.length > 0 && <p className="mt-10 text-center text-sm text-muted-foreground">Nothing coming up{filtered ? ' for that search' : ''}. Past events are below.</p>}
        {after}
        {past.length > 0 && (
          <section className="mt-10" aria-label="Past events">
            {!showPast ? (
              <button type="button" onClick={() => setShowPast(true)} data-testid="show-past"
                className="mx-auto flex min-h-[44px] items-center rounded-control border border-border px-5 text-sm font-medium text-muted-foreground hover:border-brand/50 hover:text-foreground">
                Show {past.length} past events
              </button>
            ) : (
              <>
                <h3 className="mb-3 text-sm font-semibold uppercase tracking-wider text-muted-foreground">Past events</h3>
                <ul className={GRID}>{past.map(ev => <Card key={ev.id} ev={ev} now={now} eager={false} note={notes[ev.id]} />)}</ul>
              </>
            )}
          </section>
        )}
      </div>
    </div>
    </CityLookupContext.Provider>
  )
}
