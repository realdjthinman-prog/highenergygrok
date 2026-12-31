// Landing / link-in-bio pages: /dj/:slug, /venue/:slug, /promoter/:slug, /genre/:slug, /this-weekend.
// Event-first and chronological: upcoming events as big tappable flyer tiles, then the past.
// Crawlers get the server-rendered twin of these pages from middleware.js (src/lib/seoLanding.js).
import { lazy, Suspense, useEffect, useMemo, useState } from 'react'
import { Link, Navigate, useLocation, useNavigate, useParams } from 'react-router-dom'
import { getLandingData } from '../lib/landingClient.js'
import { findEntity, splitByTime, genrePages, genreEvents, weekendEvents, categoryEvents } from '../lib/landing.js'
import { categoryMeta } from '../lib/categories.js'
import { orderOwnerNye } from '../lib/ownerPriority.js'
import FollowCategoryButton from '../components/FollowCategoryButton.jsx'
import { GENRES, genreBySlug } from '../lib/genres.js'
import { pageUrl, genrePath, THIS_WEEKEND_PATH, SITE_ORIGIN } from '../lib/pageUrls.js'
import { flyerSrc } from '../lib/flyer.js'
import { eventTitle } from '../lib/text.js'
import { formatShortDate, formatTimeShort } from '../lib/eventTime.js'
import { useFollows, normalizeName } from '../lib/follow.js'
import { shareLink } from '../lib/share.js'
import { trackAction } from '../lib/trackAction.js'
import { showToast } from '../lib/toast.js'
import { useAuth } from '../lib/auth.jsx'
import { ShareIcon, LinkIcon, InstagramIcon, CheckIcon, PlusIcon, MapPinIcon, CalendarIcon } from '../components/Icons.jsx'
import SocialIconLinks from '../components/SocialIconLinks.jsx'

import { loadFeatured } from '../lib/featuredApi.js'
import { attributedUrl, makeAttribution } from '../lib/shareAttribution.js'
import { useShareRef } from '../lib/useShareRef.js'
import { supabase } from '../lib/supabase.js'
import { listEventRecapStats } from '../lib/recapApi.js'
import { formatRecapBadge } from '../lib/recap.js'
import { formatFollowerCount } from '../lib/socialProof.js'
import { myVenues, usePhase2 } from '../lib/accountApi.js'
const VenueEditSheet = lazy(() => import('../components/profile/VenueEditSheet.jsx'))

// Venue pages (user profiles phase 2): the "About" text and website, and for signed-in people "Claim this venue" or, for its managers,
// "Edit page". About is read straight from the venue row (public columns only); nothing here shows until it loads.
function useVenueAbout(id) {
  const [bio, setBio] = useState('')
  useEffect(() => {
    if (!id) return
    let live = true
    supabase.from('venues').select('bio').eq('id', id).maybeSingle().then(({ data }) => { if (live && data?.bio) setBio(String(data.bio)) }, () => {})
    return () => { live = false }
  }, [id])
  return bio
}
function VenueManage({ venue }) {
  const { user } = useAuth() || {}
  const live = usePhase2()
  const [mine, setMine] = useState(null)
  const [editing, setEditing] = useState(false)
  useEffect(() => { if (user) myVenues().then(setMine, () => setMine(null)) }, [user])
  if (!user || live !== true || !venue?.id) return null
  const managed = mine?.venues?.find(v => v.venue_id === venue.id)
  if (managed) {
    return (
      <>
        <button type="button" onClick={() => setEditing(true)} className="mt-3 flex h-10 items-center gap-1.5 rounded-full bg-raised px-4 text-sm font-semibold" data-testid="venue-edit-page">Edit page</button>
        {editing && <Suspense fallback={null}><VenueEditSheet venue={managed} onClose={() => setEditing(false)} onSaved={(v) => setMine(m => ({ ...m, venues: m.venues.map(x => (x.venue_id === v?.venue_id ? v : x)) }))} /></Suspense>}
      </>
    )
  }
  return <Link to="/profile/venue" className="mt-3 text-sm font-medium text-primary underline-offset-2 hover:underline" data-testid="venue-claim-link">Run this venue? Claim the page</Link>
}

// Featured events (lib/featured.js): ids featured right now. Empty until it loads, or when nothing is featured / the SQL is not applied.
function useFeaturedIds() {
  const [ids, setIds] = useState(() => new Set())
  useEffect(() => { let live = true; loadFeatured().then(f => { if (live) setIds(f.ids) }); return () => { live = false } }, [])
  return ids
}

const KIND_OF = { dj: 'dj', venue: 'venue', p: 'promoter', promoter: 'promoter' }
const FOLLOW_KIND = { dj: 'entertainer', venue: 'venue', promoter: 'promoter' }

function useData() {
  const [state, setState] = useState({ data: null, error: null })
  useEffect(() => {
    let live = true
    getLandingData().then(data => live && setState({ data, error: null }), error => live && setState({ data: null, error }))
    return () => { live = false }
  }, [])
  return state
}

async function copyText(text, label = 'Link copied') {
  try { await navigator.clipboard.writeText(text); showToast({ text: label, ms: 2500 }) }
  catch { showToast({ text: text, ms: 6000 }) }
}

function initials(name) {
  const w = String(name || '').replace(/[^\p{L}\p{N} ]/gu, ' ').trim().split(/\s+/).filter(Boolean)
  return ((w[0]?.[0] || '') + (w.length > 1 ? w[w.length - 1][0] : (w[0]?.[1] || ''))).toUpperCase() || 'HE'
}

function venueName(ev) { return String(ev.venue_info?.name || ev.venue || '').trim() }

function FlyerTile({ ev, featured = false }) {
  const [broken, setBroken] = useState(false)
  const src = ev.flyer_url && !broken ? flyerSrc(ev.flyer_url, { w: 480 }) : ''
  const time = formatTimeShort(ev.start_time)
  return (
    <Link to={`/e/${ev.id}`} className="group block overflow-hidden rounded-card border border-border bg-surface active:scale-[0.98] transition-transform" data-testid="landing-tile">
      <div className="relative aspect-[4/5] w-full overflow-hidden bg-raised">
        {src
          ? <img src={src} alt={`Flyer for ${eventTitle(ev)}`} loading="lazy" decoding="async" onError={() => setBroken(true)} className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]" />
          : <div className="flex h-full w-full items-center justify-center p-3 text-center font-display text-lg font-semibold text-brand">{eventTitle(ev)}</div>}
        <span className="absolute left-2 top-2 rounded-full bg-ink/85 px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wide text-brand backdrop-blur">
          {formatShortDate(ev.event_date)}
        </span>
      </div>
      <div className="p-2.5">
        {/* Featured: a small badge under the flyer (never over the flyer or its date chip); the tile keeps its place in date order. */}
        {featured && <span className="mb-1 inline-flex items-center gap-0.5 rounded-full bg-primary/15 px-1.5 py-px text-[10px] font-bold uppercase tracking-[0.06em] text-primary ring-1 ring-primary/40" data-testid="landing-featured"><span aria-hidden="true">★</span> Featured</span>}
        <p className="line-clamp-2 font-display text-[15px] font-semibold leading-tight text-foreground">{eventTitle(ev)}</p>
        <p className="mt-1 truncate text-xs text-muted-foreground">{[time, venueName(ev)].filter(Boolean).join(' · ')}</p>
      </div>
    </Link>
  )
}

function PastRow({ ev }) {
  return (
    <Link to={`/e/${ev.id}`} className="flex items-center gap-3 rounded-control px-2 py-2 hover:bg-raised active:bg-raised">
      <div className="h-12 w-10 shrink-0 overflow-hidden rounded-md bg-raised">
        {ev.flyer_url && <img src={flyerSrc(ev.flyer_url, { w: 120 })} alt="" loading="lazy" decoding="async" className="h-full w-full object-cover opacity-80" />}
      </div>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium text-foreground/90">{eventTitle(ev)}</p>
        <p className="truncate text-xs text-muted-foreground">{[formatShortDate(ev.event_date), new Date().getFullYear() !== Number(String(ev.event_date).slice(0, 4)) ? String(ev.event_date).slice(0, 4) : '', venueName(ev)].filter(Boolean).join(' · ')}</p>
      </div>
    </Link>
  )
}

function EventSections({ upcoming, past, emptyText }) {
  const [showAll, setShowAll] = useState(false)
  const featured = useFeaturedIds()
  const pastShown = showAll ? past : past.slice(0, 10)
  return (
    <>
      <section className="mt-6" aria-labelledby="upcoming-h">
        <h2 id="upcoming-h" className="mb-3 flex items-center gap-2 font-display text-lg font-semibold">
          <CalendarIcon width="18" height="18" className="text-brand" /> Upcoming
          {upcoming.length > 0 && <span className="text-sm font-normal text-muted-foreground">{upcoming.length}</span>}
        </h2>
        {upcoming.length
          ? <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">{upcoming.map(ev => <FlyerTile key={ev.id} ev={ev} featured={featured.has(ev.id)} />)}</div>
          : <p className="rounded-card border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">{emptyText}</p>}
      </section>
      {past.length > 0 && (
        <section className="mt-8" aria-labelledby="past-h">
          <h2 id="past-h" className="mb-2 font-display text-lg font-semibold text-foreground/80">Past events <span className="text-sm font-normal text-muted-foreground">{past.length}</span></h2>
          <div className="-mx-2">{pastShown.map(ev => <PastRow key={ev.id} ev={ev} />)}</div>
          {past.length > pastShown.length && (
            <button type="button" onClick={() => setShowAll(true)} className="mt-2 w-full rounded-control bg-raised py-2.5 text-sm font-medium text-foreground">Show all {past.length}</button>
          )}
        </section>
      )}
    </>
  )
}

// The page's link is tagged (utm_source / utm_medium / utm_campaign = the page, + the signed-in promoter's ref) so visits from it are counted by channel.
function ShareButtons({ title, path }) {
  const ref = useShareRef()
  const tagged = (ch) => attributedUrl(path, makeAttribution(ch, { slug: path.split('/').filter(Boolean).join('-') }, ref), SITE_ORIGIN)
  const url = tagged('native')
  return (
    <>
      <button type="button" onClick={async () => { const r = await shareLink({ title, text: title, url }); if (r === 'shared' || r === 'copied') trackAction('share', { channel: r === 'shared' ? 'native' : 'copy', ref }) }} aria-label="Share"
        className="flex h-11 items-center gap-1.5 rounded-full bg-raised px-4 text-sm font-medium text-foreground active:scale-95 transition-transform" data-testid="landing-share">
        <ShareIcon width="17" height="17" /> Share
      </button>
      <button type="button" onClick={() => { copyText(tagged('copy')); trackAction('share', { channel: 'copy', ref }) }} aria-label="Copy link"
        className="flex h-11 w-11 items-center justify-center rounded-full bg-raised text-foreground active:scale-95 transition-transform" data-testid="landing-copy">
        <LinkIcon width="17" height="17" />
      </button>
    </>
  )
}

function GenreChips({ events, active }) {
  const pages = useMemo(() => new Set(genrePages(events).map(g => g.slug)), [events])
  const chips = [{ path: THIS_WEEKEND_PATH, label: 'This weekend' }, ...GENRES.filter(g => pages.has(g.slug)).map(g => ({ path: genrePath(g.slug), label: g.name }))]
  return (
    <nav className="-mx-4 mt-4 flex gap-2 overflow-x-auto px-4 pb-1 [scrollbar-width:none]" aria-label="Browse">
      {chips.map(c => (
        <Link key={c.path} to={c.path} aria-current={c.path === active ? 'page' : undefined}
          className={`shrink-0 rounded-full border px-3.5 py-2 text-sm font-medium ${c.path === active ? 'border-brand bg-brand text-brand-fg' : 'border-border bg-surface text-foreground'}`}>
          {c.label}
        </Link>
      ))}
    </nav>
  )
}

function Skeleton() {
  return (
    <div className="page-content mx-auto px-4 pb-16 pt-6" aria-busy="true">
      <div className="flex items-center gap-4"><div className="skeleton h-20 w-20 !rounded-full" /><div className="flex-1 space-y-2"><div className="skeleton h-6 w-2/3" /><div className="skeleton h-4 w-1/3" /></div></div>
      <div className="mt-8 grid grid-cols-2 gap-3">{[0, 1, 2, 3].map(i => <div key={i} className="skeleton aspect-[4/5]" />)}</div>
    </div>
  )
}

function NotFound({ error }) {
  return (
    <div className="page-content mx-auto px-4 py-16 text-center">
      <h1 className="font-display text-2xl font-semibold">{error ? 'Could not load this page' : 'Page not found'}</h1>
      <p className="mt-2 text-sm text-muted-foreground">{error ? 'Check your connection and try again.' : 'This page does not exist (yet).'}</p>
      <Link to="/" className="mt-6 inline-flex h-11 items-center rounded-full bg-brand px-5 font-medium text-brand-fg">See all events</Link>
    </div>
  )
}

function useTitle(title) { useEffect(() => { if (title) document.title = title }, [title]) }

export function EntityPage() {
  const { kindSeg, slug } = useParams()
  const kind = KIND_OF[kindSeg]
  const { data, error } = useData()
  const navigate = useNavigate()
  const auth = useAuth(); const { isAdmin } = auth || {}
  const { has: isFollowing, follow, unfollow } = useFollows()
  const hit = useMemo(() => (data && kind ? findEntity(data.entities, kind, slug) : null), [data, kind, slug])

  useEffect(() => { if (hit?.redirect) navigate(`/${kindSeg}/${hit.redirect}`, { replace: true }) }, [hit, kindSeg, navigate])
  const e = hit?.entity
  const about = useVenueAbout(kind === 'venue' ? e?.venue?.id : null)
  const [followerCount, setFollowerCount] = useState(0)
  const [recapStats, setRecapStats] = useState({})
  useEffect(() => {
    if (!e?.name || !FOLLOW_KIND[kind]) { setFollowerCount(0); return }
    let live = true
    supabase.rpc('public_entity_follower_count', { p_kind: FOLLOW_KIND[kind], p_target_key: normalizeName(e.name) })
      .then(({ data, error: err }) => { if (live && !err) setFollowerCount(Number(data || 0)) }, () => {})
    return () => { live = false }
  }, [e?.name, kind])
  useEffect(() => {
    if (!e?.events?.length) { setRecapStats({}); return }
    const pastIds = splitByTime(e.events).past.slice(0, 12).map(x => x.id).filter(Boolean)
    if (!pastIds.length) { setRecapStats({}); return }
    let live = true
    listEventRecapStats(pastIds).then(map => { if (live) setRecapStats(map || {}) }, () => {})
    return () => { live = false }
  }, [e?.events])
  useTitle(e ? `${e.name} · ${kind === 'venue' ? 'Events' : 'Upcoming Events'} · High Energy Events` : '')

  if (!data && !error) return <Skeleton />
  if (!e) return <NotFound error={error} />
  const { upcoming, past } = splitByTime(e.events)
  const path = `/${kindSeg}/${e.slug}`
  const fKind = FOLLOW_KIND[kind]
  const fKey = normalizeName(e.name)
  const following = isFollowing?.(fKey, fKind)
  const photo = e.venue?.logo_url || e.image || ''
  // Stored socials: Instagram from the landing model (people.ig_handle / socials, venues.socials), plus Facebook / TikTok when stored.
  const stored = e.socials || {}
  const socials = { ...stored, ...(e.ig ? { instagram: e.ig } : {}) }
  const extraSocials = Object.fromEntries(Object.entries(socials).filter(([k]) => k !== 'instagram'))
  const followerLabel = formatFollowerCount(followerCount)
  const sub = [e.label, e.city, followerLabel].filter(Boolean).join(' · ')

  return (
    <div className="page-content mx-auto animate-page-in px-4 pb-20 pt-6" data-testid="landing-entity">
      <header className="flex flex-col items-center text-center">
        <div className="flex h-24 w-24 items-center justify-center overflow-hidden rounded-full bg-gradient-to-br from-brand to-amber-700 text-3xl font-display font-bold text-brand-fg shadow-[0_2px_4px_rgb(0_0_0/0.5)] ring-2 ring-brand/40">
          {photo ? <img src={photo} alt={e.name} className="h-full w-full object-cover" /> : initials(e.name)}
        </div>
        <h1 className="mt-3 font-display text-[28px] font-bold leading-tight">{e.name}</h1>
        {sub && <p className="mt-1 flex items-center gap-1 text-sm text-muted-foreground">{kind === 'venue' && <MapPinIcon width="14" height="14" />}{sub}</p>}
        {kind === 'venue' && e.venue?.address && <p className="mt-0.5 text-xs text-muted-foreground">{e.venue.address}</p>}
        {kind === 'venue' && about && <p className="mt-2 max-w-md whitespace-pre-line text-sm text-foreground/85" data-testid="venue-about">{about}</p>}
        {kind === 'venue' && /^https:\/\//.test(e.venue?.website || '') && <a href={e.venue.website} target="_blank" rel="noopener noreferrer" className="mt-1 text-sm font-medium text-primary" data-testid="venue-website">{e.venue.website.replace(/^https:\/\/(www\.)?/, '').replace(/\/$/, '')}</a>}
        <p className="mt-1 text-xs text-muted-foreground">{upcoming.length} upcoming · {past.length} past</p>
        <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
          <button type="button" data-testid="landing-follow"
            onClick={() => (following ? unfollow(fKey, fKind) : follow({ key: fKey, name: e.name }, fKind))}
            className={`flex h-11 items-center gap-1.5 rounded-full px-5 text-sm font-semibold active:scale-95 transition-transform ${following ? 'bg-raised text-foreground' : 'bg-brand text-brand-fg'}`}>
            {following ? <><CheckIcon width="16" height="16" /> Following</> : <><PlusIcon width="16" height="16" /> Follow</>}
          </button>
          <ShareButtons title={`${e.name} on High Energy Events`} path={path} />
          {socials.instagram && (
            <a href={`https://instagram.com/${socials.instagram}`} target="_blank" rel="noopener noreferrer" aria-label={`@${socials.instagram} on Instagram`}
              className="flex h-11 w-11 items-center justify-center rounded-full bg-raised text-foreground"><InstagramIcon width="18" height="18" /></a>
          )}
          {Object.keys(extraSocials).length > 0 && <SocialIconLinks socials={extraSocials} name={e.name} size="lg" />}
        </div>
        {isAdmin && (
          <div className="mt-4 flex w-full items-center gap-2 rounded-control border border-brand/30 bg-brand/5 px-3 py-2 text-left" data-testid="landing-bio-link">
            <div className="min-w-0 flex-1">
              <p className="text-[11px] uppercase tracking-wide text-brand">Link-in-bio</p>
              <p className="truncate text-sm text-foreground">{pageUrl(kind, e.name).replace(/^https:\/\//, '')}</p>
            </div>
            <button type="button" onClick={() => copyText(SITE_ORIGIN + path, 'Page link copied: paste it in your bio')} className="shrink-0 rounded-full bg-brand px-3 py-1.5 text-xs font-semibold text-brand-fg">Copy your page link</button>
          </div>
        )}
        {kind === 'dj' && (isAdmin || (e.person?.auth_user_id && auth?.user?.id === e.person.auth_user_id)) && (
          <div className="mt-3 flex w-full items-center justify-between gap-2 rounded-control border border-brand/30 bg-brand/5 px-3 py-2 text-left" data-testid="dj-landing-upload">
            <div className="min-w-0">
              <p className="text-xs font-semibold text-foreground">Add flyers you’re booked on</p>
              <p className="text-[11px] text-muted-foreground">Upload single flyers or bulk-add past events</p>
            </div>
            <Link to="/dj/flyers" className="shrink-0 rounded-full bg-brand px-3 py-1.5 text-xs font-semibold text-brand-fg">Share flyers</Link>
          </div>
        )}
                {kind === 'venue' && <VenueManage venue={e.venue} />}
      </header>
      {(() => {
        const recapEvents = past.filter(ev => {
          const st = recapStats[ev.id]
          return st && (Number(st.media_count || 0) > 0 || Number(st.review_count || 0) > 0)
        }).slice(0, 4)
        if (!recapEvents.length) return null
        return (
          <section className="mt-6" aria-label="Recent recaps" data-testid="profile-recaps">
            <h2 className="mb-3 font-display text-lg font-semibold uppercase tracking-wide text-white">Recent recaps</h2>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {recapEvents.map(ev => {
                const badge = formatRecapBadge(recapStats[ev.id])
                return (
                  <Link key={ev.id} to={'/events/' + ev.id + '/recap'} className="group overflow-hidden rounded-2xl border border-white/10 bg-white/[0.03] transition hover:border-brand/50">
                    <div className="relative aspect-[4/5] w-full bg-zinc-900">
                      {ev.flyer_url && <img src={flyerSrc(ev.flyer_url, { w: 400 })} alt={ev.title} loading="lazy" className="h-full w-full object-cover transition group-hover:scale-[1.02]" />}
                      {badge && <span className="absolute bottom-2 left-2 rounded-full bg-black/75 px-2.5 py-0.5 text-[11px] font-semibold text-brand backdrop-blur-sm">{badge}</span>}
                    </div>
                    <div className="p-2.5">
                      <p className="truncate text-xs font-semibold text-white">{ev.title}</p>
                      <p className="mt-0.5 text-[11px] text-white/50">See recap</p>
                    </div>
                  </Link>
                )
              })}
            </div>
          </section>
        )
      })()}
      <EventSections upcoming={upcoming} past={past} emptyText={`No upcoming events yet. Follow ${e.name} to see new ones first.`} />
    </div>
  )
}

export function GenrePage() {
  const { slug } = useParams()
  const g = genreBySlug(String(slug || '').toLowerCase())
  const { data, error } = useData()
  useTitle(g ? `${g.name} Parties & Events in Detroit · High Energy Events` : '')
  if (!data && !error) return <Skeleton />
  if (!g || !data) return <NotFound error={error} />
  const { upcoming, past } = splitByTime(genreEvents(data.events, g.slug))
  return (
    <div className="page-content mx-auto animate-page-in px-4 pb-20 pt-6" data-testid="landing-genre">
      <h1 className="font-display text-[28px] font-bold leading-tight">{g.name} in Detroit</h1>
      <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{g.intro}</p>
      <div className="mt-4 flex gap-2"><FollowCategoryButton kind="genre" slug={g.slug} label={g.name} /><ShareButtons title={`${g.name} events in Detroit`} path={genrePath(g.slug)} /></div>
      <GenreChips events={data.events} active={genrePath(g.slug)} />
      <EventSections upcoming={upcoming} past={past.slice(0, 40)} emptyText={`No upcoming ${g.name} events yet. Check back soon.`} />
    </div>
  )
}

// The category lists (categories SQL): null while loading, { on: false } before the SQL is applied.
function useMeta() {
  const [meta, setMeta] = useState(null)
  useEffect(() => { let live = true; categoryMeta(supabase).then(m => { if (live) setMeta(m) }, () => { if (live) setMeta({ on: false }) }); return () => { live = false } }, [])
  return meta
}

// /occasion/:slug and /type/:slug. Before the categories SQL there are no such pages: back to the feed.
export function CategoryPage({ kind }) {
  const { slug } = useParams()
  const meta = useMeta()
  const { data, error } = useData()
  const list = kind === 'occasion' ? meta?.occasions : meta?.types
  const item = (list || []).find(x => x.slug === String(slug || '').toLowerCase()) || null
  useTitle(item ? (kind === 'occasion' ? `${item.label} Parties & Events in Detroit · High Energy Events` : `${item.label} Events in Detroit · High Energy Events`) : '')
  if (meta && !meta.on) return <Navigate to="/" replace />
  if (!meta || (!data && !error)) return <Skeleton />
  if (!item || !data) return <NotFound error={error} />
  const { upcoming, past } = splitByTime(categoryEvents(data.events, kind, item.slug))
  const path = `/${kind}/${item.slug}`
  return (
    <div className="page-content mx-auto animate-page-in px-4 pb-20 pt-6" data-testid={'landing-' + kind}>
      <h1 className="font-display text-[28px] font-bold leading-tight">{item.label} in Detroit</h1>
      <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{kind === 'occasion' ? `${item.label} parties and events in Detroit and nearby, in date order.` : `${item.label} events in Detroit and nearby, in date order.`}</p>
      <div className="mt-4 flex gap-2"><FollowCategoryButton kind={kind === 'type' ? 'event_type' : kind} slug={item.slug} label={item.label} /><ShareButtons title={`${item.label} events in Detroit`} path={path} /></div>
      <GenreChips events={data.events} active={path} />
      <EventSections upcoming={orderOwnerNye(upcoming)} past={past.slice(0, 40)} emptyText={`No upcoming ${item.label} events yet. Check back soon.`} />
    </div>
  )
}

// /c/:slug: one short link for any category -> its page (genre / occasion / type) or the filtered feed (theme).
export function CategoryRedirect() {
  const { slug } = useParams()
  const meta = useMeta()
  const { data } = useData()
  if (!meta) return <Skeleton />
  const s = String(slug || '').toLowerCase()
  const has = (l) => (l || []).some(x => x.slug === s)
  if (!meta.on) return <Navigate to={genreBySlug(s) ? '/genre/' + s : '/'} replace />
  if (has(meta.occasions)) return <Navigate to={'/occasion/' + s} replace />
  if (has(meta.types)) return <Navigate to={'/type/' + s} replace />
  if (has(meta.genres)) {
    if (!data) return <Skeleton />
    return <Navigate to={genrePages(data.events).some(g => g.slug === s) ? '/genre/' + s : '/?g=' + s} replace />
  }
  if (has(meta.themes)) return <Navigate to={'/?th=' + s} replace />
  return <Navigate to="/" replace />
}

export function WeekendPage() {
  const { data, error } = useData()
  useTitle('This Weekend · Caribbean & African Events in Detroit · High Energy Events')
  if (!data && !error) return <Skeleton />
  if (!data) return <NotFound error={error} />
  const list = weekendEvents(data.events)
  return (
    <div className="page-content mx-auto animate-page-in px-4 pb-20 pt-6" data-testid="landing-weekend">
      <h1 className="font-display text-[28px] font-bold leading-tight">This weekend in Detroit</h1>
      <p className="mt-2 text-sm text-muted-foreground">Afrobeats, dancehall, soca, reggae and amapiano parties happening Friday to Sunday.</p>
      <div className="mt-4 flex gap-2"><ShareButtons title="This weekend: Caribbean & African events in Detroit" path={THIS_WEEKEND_PATH} /></div>
      <GenreChips events={data.events} active={THIS_WEEKEND_PATH} />
      <EventSections upcoming={orderOwnerNye(list)} past={[]} emptyText="Nothing listed for this weekend yet." />
    </div>
  )
}

export default function Landing() {
  const { pathname } = useLocation()
  if (pathname.startsWith('/genre/')) return <GenrePage />
  if (pathname.startsWith('/occasion/')) return <CategoryPage kind="occasion" />
  if (pathname.startsWith('/type/')) return <CategoryPage kind="type" />
  if (pathname.startsWith('/c/')) return <CategoryRedirect />
  if (pathname.startsWith('/this-weekend')) return <WeekendPage />
  return <EntityPage />
}
