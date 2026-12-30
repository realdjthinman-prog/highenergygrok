// Landing pages (pure model, shared by the crawler HTML in middleware.js and the app pages in src/pages/Landing.jsx):
//   /dj/<slug>     a DJ / sound system / artist billed as an entertainer
//   /venue/<slug>  a venue
//   /promoter/<slug>  a promoter (the "Presented by" names); the old /p/<slug> redirects here
//   /genre/<slug>  afrobeats, dancehall, soca, reggae (+ amapiano when it has enough events)  -- src/lib/genres.js
//   /this-weekend  Friday to Sunday
//
// Input: public events (with venue_info) and their event_people rows (role, raw_name, people{name, primary_type, ig_handle,
// socials}). Duplicate spellings are merged for DISPLAY only (the data is not changed): one key per person / venue.
import { normalizeName } from './entertainers.js'
import { personSocials, venueSocials } from './entitySocials.js'
import { isPlaceholderName } from './lineup.js'
import { slugify } from './pageUrls.js'
import { GENRES, MIN_GENRE_EVENTS, genreBySlug, hasGenre } from './genres.js'
import { normCategory } from './categories.js'
import { isPastEvent } from './eventSeo.js'
import { firstDay, lastDay } from './eventTime.js'
import { matchesChip, chipRange } from './searchDates.js'
import { citySitemapPaths } from './cityPages.js'

// A page is listed in the sitemap / indexable only with at least this many public events. Thinner pages still work as
// shareable link-in-bio pages, with noindex.
export const MIN_INDEX_EVENTS = 3

// ---- display merge of duplicate spellings ----
// Trailing words that don't change who it is ("High Energy Sound" == "High Energy Sounds" == "High Energy").
const TAIL = /(soundsystem|soundstation|sounds|sound|international|intl|entertainment|ent|presents|promotions|promotion|movements|movement)$/
// Known alternate spellings (normalised keys) -> the key they belong to.
const PERSON_ALIASES = {
  deejt: 'deejtj', djtj: 'deejtj',
  thinmanfromhighenergy: 'thinman', realdjthinman: 'thinman', djthinman: 'thinman',
  gamechsngerz: 'gamechangerz', gamechsngers: 'gamechangerz', gamechanger: 'gamechangerz', gamechangers: 'gamechangerz',
  tracyandmaine: 'traceyandmaine', tracyandmine: 'traceyandmaine',
  toidabartender: 'toithebartender',
  kola: 'kolalounge',
  seawdiasade: 'shawdiasade', seawadiasade: 'shawdiasade',
  mookeybadazzz: 'mookeybadazz',
  tokeyohenni: 'tokeeyohenni',
  caribbeanculturalandcarniva: 'caribbeanculturalandcarnival',
}
const VENUE_ALIASES = {
  '876exclusiveculturalcom': '876exclusive', '876communitycenter': '876exclusive', '876exclusiveculturalcommunitycenter': '876exclusive',
  caribbeanchillandgrill: 'caribbeanchillgrill', clubtanebarandgrill: 'clubtane', sensisyard: 'sensiplace',
}

export function personKey(name) {
  let k = normalizeName(name)
  for (let i = 0; i < 3; i++) { const s = k.replace(TAIL, ''); if (s === k || s.length < 3) break; k = s }
  return PERSON_ALIASES[k] || k
}
export function venueKey(name) {
  const k = normalizeName(name).replace(/(barandgrill|lounge|nightclub)$/, (m, _a, off, str) => (str.length - m.length >= 4 ? '' : m))
  return VENUE_ALIASES[k] || VENUE_ALIASES[normalizeName(name)] || k
}

// Never pages: placeholders, sample rows, sponsors' brands and generic words.
const JUNK = /^(unnamed\b|sample\b|guest\b|guess\b|various\b|live dj$|tba$|tbd$|dj$|mc$|eventbrite$|hennessy$|d'?usse$|island jon vodka$|el dorado( demerara rum)?$|2food$|general$|british$|chef$|sam$|kai$|tight$|june$|ivy$|diamond$|legend$|upside$|313$)/i
export const isJunkName = (n) => { const s = String(n ?? '').trim(); return !s || s.length < 2 || isPlaceholderName(s) || JUNK.test(s) }

// A venue "name" that is really a street address ("20153 Northlawn St") gets no page.
const STREET = /^\d+\s+\S.*\b(st|street|ave|avenue|rd|road|blvd|drive|dr|ln|lane|way|pkwy|hwy|fwy)\b\.?$/i

const DJ_TYPES = new Set(['dj', 'sound_system', 'artist', 'singer', 'mc', 'live_band', 'rapper'])

// Group label for a person on a DJ page.
export function djRoleLabel(types) {
  if (types.has('sound_system')) return 'Sound system'
  if (types.has('dj')) return 'DJ'
  if (types.has('singer') || types.has('rapper')) return 'Artist'
  if (types.has('live_band')) return 'Live band'
  return 'DJ / Artist'
}

function igOf(person) {
  const raw = person?.ig_handle || person?.socials?.instagram || ''
  const h = String(raw).trim().replace(/^https?:\/\/(www\.)?instagram\.com\//i, '').replace(/^@/, '').replace(/[/?#].*$/, '')
  return /^[A-Za-z0-9._]{1,30}$/.test(h) ? h : ''
}

const byDateAsc = (a, b) => String(firstDay(a)).localeCompare(String(firstDay(b))) || String(a.start_time || '').localeCompare(String(b.start_time || ''))
const byDateDesc = (a, b) => String(lastDay(b)).localeCompare(String(lastDay(a)))

export function splitByTime(events, now = new Date()) {
  const up = [], past = []
  for (const ev of events) (isPastEvent(ev, now) ? past : up).push(ev)
  return { upcoming: up.sort(byDateAsc), past: past.sort(byDateDesc) }
}

function pickName(counts) {
  // the spelling used on the most events; ties -> the longest (usually the fullest name)
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || b[0].length - a[0].length)[0]?.[0] || ''
}

// -> { djs: Map(key -> entity), promoters: Map, venues: Map }, entity = { kind, key, name, slug, slugs:Set, events:[ev], label, ig, city }
export function buildEntities(events, peopleRows) {
  const evById = new Map((events || []).map(ev => [ev.id, ev]))
  const make = (kind) => new Map()
  const out = { djs: make('dj'), promoters: make('promoter'), venues: make('venue') }
  const add = (map, kind, key, name, ev, extra = {}) => {
    if (!key) return
    let e = map.get(key)
    if (!e) { e = { kind, key, names: new Map(), slugs: new Set(), eventIds: new Set(), events: [], types: new Set(), ig: '', city: '', venue: null, socials: {} }; map.set(key, e) }
    e.names.set(name, (e.names.get(name) || 0) + 1)
    const s = slugify(name); if (s) e.slugs.add(s)
    if (!e.eventIds.has(ev.id)) { e.eventIds.add(ev.id); e.events.push(ev) }
    if (extra.type) e.types.add(extra.type)
    if (!e.ig && extra.ig) e.ig = extra.ig
    for (const [k, v] of Object.entries(extra.socials || {})) if (v && !e.socials[k]) e.socials[k] = v
    if (!e.venue && extra.venue) e.venue = extra.venue
    if (!e.city && extra.city) e.city = extra.city
  }
  for (const r of peopleRows || []) {
    const ev = evById.get(r.event_id)
    if (!ev) continue
    const name = String(r.people?.name || r.raw_name || '').trim()
    if (isJunkName(name)) continue
    const type = r.people?.primary_type || ''
    if (r.role === 'entertainer' && (DJ_TYPES.has(type) || !type)) add(out.djs, 'dj', personKey(name), name, ev, { type, ig: igOf(r.people), socials: personSocials(r.people) })
    else if (r.role === 'promoter' && type !== 'sponsor') add(out.promoters, 'promoter', personKey(name), name, ev, { type, ig: igOf(r.people), socials: personSocials(r.people) })
  }
  for (const ev of events || []) {
    const v = ev.venue_info && typeof ev.venue_info === 'object' ? ev.venue_info : null
    const name = String(v?.name || ev.venue || '').trim()
    if (!name || isJunkName(name) || STREET.test(name)) continue
    add(out.venues, 'venue', venueKey(name), name, ev, { venue: v, city: v?.city || '', ig: igOf({ socials: v?.socials }), socials: venueSocials(v) })
  }
  for (const map of Object.values(out)) {
    for (const e of map.values()) {
      e.name = pickName(e.names)
      e.slug = slugify(e.name)
      e.slugs.add(e.key)
      e.label = e.kind === 'dj' ? djRoleLabel(e.types) : e.kind === 'promoter' ? 'Promoter' : 'Venue'
      e.count = e.events.length
      e.indexable = e.count >= MIN_INDEX_EVENTS
    }
  }
  return out
}

// slug -> entity of that kind (any member spelling's slug works) or null. `redirect` is set when the slug isn't the preferred one.
export function findEntity(entities, kind, slug) {
  const map = kind === 'venue' ? entities.venues : kind === 'promoter' ? entities.promoters : entities.djs
  const s = String(slug || '').toLowerCase()
  for (const e of map.values()) if (e.slug === s) return { entity: e, redirect: '' }
  for (const e of map.values()) if (e.slugs.has(s) || e.key === s.replace(/-/g, '')) return { entity: e, redirect: e.slug }
  // a slug made from another spelling of the same name ("dj-traxtion" vs "traxtion")
  const k = kind === 'venue' ? venueKey(s.replace(/-/g, ' ')) : personKey(s.replace(/-/g, ' '))
  const hit = map.get(k)
  return hit ? { entity: hit, redirect: hit.slug } : null
}

// Pages worth indexing, biggest first (sitemap, home "Browse" links).
export function indexablePages(entities) {
  const list = (map, prefix) => [...map.values()].filter(e => e.indexable).sort((a, b) => b.count - a.count).map(e => ({ path: `/${prefix}/${e.slug}`, label: e.name, count: e.count, kind: e.kind }))
  return { djs: list(entities.djs, 'dj'), venues: list(entities.venues, 'venue'), promoters: list(entities.promoters, 'promoter') }
}

export function genrePages(events) {
  return GENRES.map(g => ({ g, count: (events || []).filter(ev => hasGenre(ev, g.slug)).length }))
    .filter(x => x.count >= MIN_GENRE_EVENTS)
    .map(({ g, count }) => ({ slug: g.slug, name: g.name, path: `/genre/${g.slug}`, label: `${g.name} in Detroit`, count }))
}

export function genreEvents(events, slug) {
  const g = genreBySlug(slug)
  return g ? (events || []).filter(ev => hasGenre(ev, g.slug)) : null
}

export function weekendEvents(events, now = new Date()) {
  return (events || []).filter(ev => matchesChip(ev, 'weekend', now)).sort(byDateAsc)
}
export const weekendRange = (now = new Date()) => chipRange('weekend', now)

// /occasion/<slug> and /type/<slug> (categories SQL): meta = { occasions, types } from loadCategoryMeta (null before the SQL).
export const CATEGORY_KINDS = ['occasion', 'type']
const inKind = (kind, slug) => (kind === 'occasion' ? (ev) => Array.isArray(ev?.occasions) && ev.occasions.includes(slug) : (ev) => normCategory(ev?.category) === slug)
export function categoryItem(meta, kind, slug) {
  const list = kind === 'occasion' ? meta?.occasions : kind === 'type' ? meta?.types : null
  return (list || []).find(x => x.slug === String(slug || '').toLowerCase()) || null
}
export function categoryEvents(events, kind, slug) {
  return (events || []).filter(inKind(kind, slug))
}
// Pages worth indexing (sitemap): at least MIN_INDEX_EVENTS public events.
export function categoryPages(events, meta, kind) {
  const list = kind === 'occasion' ? meta?.occasions : meta?.types
  return (list || []).map(x => ({ ...x, count: categoryEvents(events, kind, x.slug).length }))
    .filter(x => x.count >= MIN_INDEX_EVENTS)
    .map(x => ({ slug: x.slug, name: x.label, path: `/${kind}/${x.slug}`, label: `${x.label} in Detroit`, count: x.count }))
}

// Every landing path for the sitemap.
export function landingPaths(events, peopleRows, meta = null) {
  const ents = buildEntities(events, peopleRows)
  const p = indexablePages(ents)
  const cats = meta ? CATEGORY_KINDS.flatMap(k => categoryPages(events, meta, k).map(x => x.path)) : []
  return ['/this-weekend', ...citySitemapPaths(events), ...genrePages(events).map(g => g.path), ...cats, ...p.venues.map(x => x.path), ...p.djs.map(x => x.path), ...p.promoters.map(x => x.path)]
}
