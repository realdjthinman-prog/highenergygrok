import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { loadLandingData } from '../lib/seoData'
import { buildCityPages, findCityPage } from '../lib/cityPages'
import { flyerSrc } from '../lib/flyer'
import { formatDay } from '../lib/eventTime'
import { eventTitle } from '../lib/text'
import { useFeaturedPast } from '../lib/pastFeaturedApi'
import { orderPastWithFeatured } from '../lib/pastFeatured'

function useCityData() {
  const [state, setState] = useState({ data: null, error: null })
  useEffect(() => {
    let live = true
    loadLandingData().then(
      (data) => { if (live) setState({ data, error: null }) },
      (error) => { if (live) setState({ data: null, error }) },
    )
    return () => { live = false }
  }, [])
  return state
}

function EventCardGrid({ events }) {
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
      {events.map((ev) => (
        <Link
          key={ev.id}
          to={'/e/' + encodeURIComponent(ev.id)}
          className="group overflow-hidden rounded-2xl border border-white/10 bg-white/[0.03] transition hover:border-brand/50"
        >
          <div className="aspect-[4/5] w-full bg-zinc-900">
            {ev.flyer_url && (
              <img
                src={flyerSrc(ev.flyer_url, { w: 420 })}
                alt={eventTitle(ev)}
                loading="lazy"
                className="h-full w-full object-cover transition group-hover:scale-[1.02]"
              />
            )}
          </div>
          <div className="p-2.5">
            <p className="truncate text-sm font-semibold text-white">{eventTitle(ev)}</p>
            <p className="mt-0.5 truncate text-xs text-brand">{formatDay(ev.event_date)}</p>
            {ev.venue && <p className="truncate text-xs text-white/55">{ev.venue}</p>}
          </div>
        </Link>
      ))}
    </div>
  )
}

export function CitiesIndexPage() {
  const { data, error } = useCityData()
  const cities = useMemo(() => (data ? buildCityPages(data.events) : []), [data])

  useEffect(() => {
    document.title = 'Cities · African & Caribbean Events · High Energy Events'
  }, [])

  return (
    <main className="mx-auto max-w-4xl px-4 pb-16 pt-8 text-foreground" data-testid="cities-index-page">
      <p className="text-xs font-semibold uppercase tracking-[0.16em] text-brand">High Energy Events</p>
      <h1 className="mt-2 font-display text-3xl font-bold uppercase tracking-wide text-white sm:text-4xl">Events by City</h1>
      <p className="mt-2 text-sm text-white/60">Afrobeats, dancehall, soca, and reggae parties across every city on High Energy.</p>

      {!data && !error && <p className="mt-8 text-sm text-white/50">Loading cities…</p>}
      {error && <p className="mt-8 text-sm text-red-300">Could not load cities. Try again shortly.</p>}

      {cities.length > 0 && (
        <div className="mt-6 grid grid-cols-1 gap-3 sm:grid-cols-2 md:grid-cols-3">
          {cities.map((c) => (
            <Link
              key={c.slug}
              to={c.path}
              className="rounded-2xl border border-white/10 bg-white/[0.03] p-4 transition hover:border-brand/50"
            >
              <p className="font-display text-lg font-semibold uppercase tracking-wide text-white">{c.displayName}</p>
              <p className="mt-1 text-xs text-white/60">
                {c.upcomingCount > 0 ? `${c.upcomingCount} upcoming` : 'No upcoming yet'} · {c.count} total {c.count === 1 ? 'event' : 'events'}
              </p>
            </Link>
          ))}
        </div>
      )}
    </main>
  )
}

export default function CityLanding() {
  const { slug } = useParams()
  const navigate = useNavigate()
  const { data, error } = useCityData()
  const allCities = useMemo(() => (data ? buildCityPages(data.events) : []), [data])
  const hit = useMemo(() => (data ? findCityPage(data.events, slug) : null), [data, slug])

  useEffect(() => {
    if (hit?.redirect) navigate('/city/' + hit.redirect, { replace: true })
  }, [hit, navigate])

  const city = hit?.city
  // Owner, Dec 31 2026: past events with reviews or recap media come first, most activity first; all others follow.
  const featuredPast = useFeaturedPast()
  const featuredCityPast = useMemo(() => orderPastWithFeatured(city?.past || [], featuredPast), [city, featuredPast])
  useEffect(() => {
    if (!city) return
    document.title = `${city.displayName} African & Caribbean Events · High Energy Events`
    let meta = document.querySelector('meta[name="description"]')
    if (!meta) {
      meta = document.createElement('meta')
      meta.name = 'description'
      document.head.appendChild(meta)
    }
    meta.content = `Upcoming and past African & Caribbean parties in ${city.displayName}: Afrobeats, dancehall, soca, and reggae events on High Energy.`
  }, [city])

  if (!data && !error) {
    return <main className="mx-auto max-w-4xl px-4 py-12 text-sm text-white/50">Loading {slug} events…</main>
  }
  if (!city) {
    return (
      <main className="mx-auto max-w-2xl px-4 py-16 text-center">
        <h1 className="font-display text-2xl font-bold uppercase text-white">City not found</h1>
        <p className="mt-2 text-sm text-white/60">Browse all cities with events on High Energy.</p>
        <Link to="/cities" className="mt-5 inline-flex h-10 items-center rounded-full bg-brand px-5 text-sm font-semibold text-brand-fg">See all cities</Link>
      </main>
    )
  }

  return (
    <main className="mx-auto max-w-5xl px-4 pb-16 pt-8 text-foreground" data-testid="city-landing-page">
      <p className="text-xs font-semibold uppercase tracking-[0.16em] text-brand">City Guide</p>
      <h1 className="mt-1 font-display text-3xl font-bold uppercase tracking-wide text-white sm:text-4xl">
        {city.displayName} Events
      </h1>
      <p className="mt-2 max-w-2xl text-sm text-white/65">
        Afrobeats, dancehall, soca, and reggae parties in {city.displayName}. {city.upcoming.length} upcoming · {city.past.length} past events.
      </p>

      <nav aria-label="Other cities" className="-mx-4 mt-4 flex gap-2 overflow-x-auto px-4 pb-1 [scrollbar-width:none]">
        {allCities.slice(0, 12).map((c) => (
          <Link
            key={c.slug}
            to={c.path}
            aria-current={c.slug === city.slug ? 'page' : undefined}
            className={`shrink-0 rounded-full border px-3.5 py-1.5 text-xs font-semibold ${c.slug === city.slug ? 'border-brand bg-brand text-brand-fg' : 'border-white/15 bg-white/[0.03] text-white/80 hover:border-brand/50'}`}
          >
            {c.name}
          </Link>
        ))}
        <Link to="/cities" className="shrink-0 rounded-full border border-white/15 bg-white/[0.03] px-3.5 py-1.5 text-xs font-semibold text-brand">
          All cities
        </Link>
      </nav>

      <section className="mt-7">
        <h2 className="mb-3 font-display text-lg font-semibold uppercase tracking-wide text-white">Upcoming events</h2>
        {city.upcoming.length > 0 ? (
          <EventCardGrid events={city.upcoming} />
        ) : (
          <p className="rounded-2xl border border-white/10 bg-white/[0.03] p-5 text-sm text-white/60">
            No upcoming events listed in {city.displayName} right now. Check back soon or browse <Link to="/" className="text-brand underline">all events</Link>.
          </p>
        )}
      </section>

      {featuredCityPast.length > 0 && (
        <section className="mt-10" data-testid="city-featured-past">
          <h2 className="mb-3 font-display text-lg font-semibold uppercase tracking-wide text-white/85">Past events in {city.displayName}</h2>
          <EventCardGrid events={featuredCityPast.slice(0, 40)} />
        </section>
      )}
    </main>
  )
}
