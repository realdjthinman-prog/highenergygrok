import { createContext, memo, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { useFollows } from '../lib/follow'
import { followedSlugs } from '../lib/categoryFollow'
import { useSaved } from '../lib/savedStore'
import { buildRows, prefGenres } from '../lib/feedRows'
import { cardDateLine } from '../lib/eventTime'
import { detroitToday } from '../lib/featured'
import { eventTitle } from '../lib/text'
import { flyerSrc } from '../lib/flyer'
import { cityResolver, eventDisplayCity } from '../lib/categoryLanding'

// City lookup built from the row events, so a missing city can be filled from known venue records.
const CityLookupContext = createContext(null)

// Holiday / Trending / genre / theme / type rows for the events page. Data: upcoming_occasions + trending_events (categories
// SQL). Before that SQL, or on any error, there are simply no rows and the page is exactly as before.
export function useFeedRows(events, meta) {
  const { user } = useAuth()
  const { ids: savedIds } = useSaved()
  const { cats } = useFollows()
  const [data, setData] = useState({ occasions: [], trending: [] })
  useEffect(() => {
    if (!meta?.on) return undefined
    let live = true
    const safe = (p) => Promise.resolve(p).then(r => (r && !r.error && Array.isArray(r.data) ? r.data : []), () => [])
    Promise.all([
      safe(supabase.rpc('upcoming_occasions', { p_day: detroitToday() })),
      safe(supabase.rpc('trending_events', { p_days: 14, p_limit: 24 })),
    ]).then(([occasions, trending]) => { if (live) setData({ occasions, trending }) })
    return () => { live = false }
  }, [meta?.on])
  return useMemo(() => buildRows({ events, today: detroitToday(), meta, occasions: data.occasions, trending: data.trending, prefs: [...followedSlugs(meta, 'genre', cats.genre), ...prefGenres(events, savedIds)].filter((g, i, a) => a.indexOf(g) === i), themePrefs: followedSlugs(meta, 'theme', cats.theme), typePrefs: followedSlugs(meta, 'event_type', cats.event_type), occasionPrefs: followedSlugs(meta, 'occasion', cats.occasion), signedIn: !!user }),
    [events, meta, data, savedIds, user, cats])
}

const Card = memo(function Card({ ev, onPick, wide = false }) {
  const src = flyerSrc(ev.flyer_url, { w: wide ? 480 : 240 })
  const title = eventTitle(ev)
  const date = cardDateLine(ev, new Date())
  const cityOf = useContext(CityLookupContext)
  const city = cityOf ? cityOf(ev) : eventDisplayCity(ev)
  const body = (
    <>
      <div className={'relative overflow-hidden rounded-xl bg-zinc-900 ' + (wide ? 'aspect-[16/10]' : 'aspect-[4/5]')}>
        {src ? <img src={src} alt="" loading="lazy" decoding="async" draggable="false" className="h-full w-full object-cover object-top" />
          : <div className="flex h-full items-center justify-center text-[11px] text-zinc-600">No flyer</div>}
      </div>
      <p className="mt-1.5 truncate text-[13px] font-semibold leading-snug text-white">{title}</p>
      {city && <p data-card-city="" className="w-full truncate text-[12px] font-medium text-muted-foreground">{city}</p>}
      {date && <p className="truncate text-[12px] font-medium text-brand">{date}</p>}
    </>
  )
  const cls = 'flex shrink-0 snap-start flex-col justify-start self-start text-left ' + (wide ? 'w-[min(78vw,340px)]' : 'w-[132px] lg:w-[168px]')
  return onPick
    ? <button type="button" onClick={() => onPick(ev.id)} data-testid="row-card" className={cls}>{body}</button>
    : <Link to={'/e/' + ev.id} data-testid="row-card" className={cls}>{body}</Link>
})

export default function FeedCarousels({ rows, onPick = null, className = '' }) {
  const rowEvents = useMemo(() => (rows || []).flatMap(r => r.events || []), [rows])
  const resolveCity = useMemo(() => cityResolver(rowEvents), [rowEvents])
  const cityOf = useCallback((ev) => eventDisplayCity(ev, resolveCity), [resolveCity])
  if (!rows?.length) return null

  return (
    <CityLookupContext.Provider value={cityOf}>
    <div data-testid="feed-rows" className={className}>
      {rows.map(r => (
        <section key={r.id} aria-label={r.label} data-testid={'feed-row-' + r.kind} className="mt-5 first:mt-0">
          <div className="mb-2 flex items-baseline justify-between gap-3">
            <h3 className="truncate text-[15px] font-bold text-white">
              {r.kind === 'spotlight' && <span className="mr-2 rounded-full bg-brand px-2 py-0.5 text-[10.5px] font-bold uppercase tracking-wide text-brand-fg">Spotlight</span>}
              {r.label}
            </h3>
            {r.href && r.kind !== 'spotlight' && <Link to={r.href} className="shrink-0 text-[12.5px] font-semibold text-brand" data-testid="row-see-all">See all</Link>}
          </div>
          <div className="-mx-1 flex snap-x gap-3 overflow-x-auto px-1 pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            {r.events.map(ev => <Card key={ev.id} ev={ev} onPick={onPick} wide={r.kind === 'spotlight'} />)}
          </div>
        </section>
      ))}
    </div>
    </CityLookupContext.Provider>
  )
}
