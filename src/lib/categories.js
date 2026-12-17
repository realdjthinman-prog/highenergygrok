// Event categories: the event TYPE (events.category), music GENRES, calendar OCCASIONS and THEMES.
// Database side: supabase/deploy/categories/categories.sql (tables event_types / event_occasions / event_themes, the events columns
// genres / occasions / themes (+ *_source), the auto-tagging trigger and the upcoming_occasions / trending_events functions).
//
// UNTIL THAT SQL IS APPLIED the app must behave exactly as before: categoryMeta() says { on: false }, the feed selects only
// EVENT_SELECT (withCategoryColumns falls back on any error), the chips / carousels / new pages stay hidden, and Create / Edit never
// send genres / occasions / themes (edit_event refuses keys that are not in he_editable_columns()).
// Pure helpers (no React, no Supabase import) so node tests and the middleware can use them.

export const CATEGORY_COLUMNS = ['genres', 'genres_source', 'occasions', 'occasions_source', 'themes', 'themes_source']

// The fallback list (same slugs and labels as public.event_types). Used before the SQL is applied: events.category already exists.
export const EVENT_TYPES = [
  { slug: 'party', label: 'Party' }, { slug: 'day_party', label: 'Day Party' }, { slug: 'brunch', label: 'Brunch' },
  { slug: 'concert', label: 'Concert / Live' }, { slug: 'festival', label: 'Festival' }, { slug: 'cultural', label: 'Cultural / Carnival' },
  { slug: 'comedy', label: 'Comedy' }, { slug: 'sports', label: 'Sports / Watch Party' }, { slug: 'food_drink', label: 'Food & Drink' },
  { slug: 'community', label: 'Community' }, { slug: 'networking', label: 'Networking' }, { slug: 'workshop', label: 'Workshop / Class' },
  { slug: 'fundraiser', label: 'Fundraiser' }, { slug: 'religious', label: 'Faith' },
]
export const BASE_GENRES = [
  { slug: 'afrobeats', label: 'Afrobeats', aliases: ['afro beats', 'afrobeat', 'afro fusion', 'afropop', 'naija'] },
  { slug: 'amapiano', label: 'Amapiano', aliases: ['ama piano'] },
  { slug: 'dancehall', label: 'Dancehall', aliases: ['dance hall', 'bashment'] },
  { slug: 'soca', label: 'Soca', aliases: ['calypso'] },
  { slug: 'reggae', label: 'Reggae', aliases: ['lovers rock', 'roots and culture'] },
  { slug: 'hip-hop', label: 'Hip-Hop', aliases: ['hip hop', 'hiphop', 'rap', 'trap'] },
  { slug: 'rnb', label: 'R&B', aliases: ['r&b', 'r and b', 'randb'] },
  { slug: 'old-school', label: 'Old School', aliases: ['throwback', 'oldies', 'old skool'] },
]
export const MAX_GENRES = 5

// The flyer analysis (and old rows) use other words: the same mapping as public.he_norm_category().
const LEGACY = { nightlife: 'party', music: 'party', live: 'party', promo: 'party', 'day party': 'day_party', picnic: 'day_party', game_night: 'community', food: 'food_drink', arts_culture: 'cultural', other: '' }
export function normCategory(v, types = EVENT_TYPES) {
  const s = String(v ?? '').trim().toLowerCase()
  if (!s) return ''
  const m = s in LEGACY ? LEGACY[s] : s
  return types.some(t => t.slug === m) ? m : ''
}

// Free-text genre words ("Hip Hop", "bashment") -> known slugs, first mention first, at most MAX_GENRES.
export function genreSlugs(tags, genres = BASE_GENRES) {
  const out = []
  for (const raw of Array.isArray(tags) ? tags : []) {
    const t = String(raw ?? '').trim().toLowerCase()
    const g = genres.find(x => x.slug === t || (x.aliases || []).includes(t) || x.label.toLowerCase() === t)
    if (g && !out.includes(g.slug)) out.push(g.slug)
    if (out.length >= MAX_GENRES) break
  }
  return out
}

const arr = (v) => (Array.isArray(v) ? v.filter(x => typeof x === 'string' && x) : [])
const same = (a, b) => JSON.stringify(arr(a)) === JSON.stringify(arr(b))

// The picker's value from an event row (columns missing = empty / automatic).
export function catsFromEvent(ev) {
  return {
    genres: arr(ev?.genres), occasions: arr(ev?.occasions), themes: arr(ev?.themes),
    occasions_source: ev?.occasions_source === 'host' || ev?.occasions_source === 'admin' ? ev.occasions_source : 'auto',
    themes_source: ev?.themes_source === 'host' || ev?.themes_source === 'admin' ? ev.themes_source : 'auto',
  }
}
export const blankCats = () => ({ genres: [], occasions: [], themes: [], occasions_source: 'auto', themes_source: 'auto' })

// Edit: the extra edit_event keys for what changed. {} when the schema is not there (never send unknown columns).
export function categoryPatch(ev, cats, on) {
  if (!on || !cats) return {}
  const was = catsFromEvent(ev), p = {}
  if (!same(cats.genres, was.genres)) { p.genres = arr(cats.genres).slice(0, MAX_GENRES); p.genres_source = 'host' }
  for (const k of ['occasions', 'themes']) {
    const src = k + '_source'
    if (cats[src] === 'auto') { if (was[src] !== 'auto') p[src] = 'auto' }
    else if (cats[src] !== was[src] || !same(cats[k], was[k])) { p[src] = cats[src]; p[k] = arr(cats[k]) }
  }
  return p
}

// Create: what to save right after publish_event (publish_event drops keys it does not know, so this goes through edit_event).
// Only when the schema is on and there is something the trigger can't work out by itself. null = nothing to send.
export function createCategoryPatch(cats, { on, genresTouched = false } = {}) {
  if (!on || !cats) return null
  const p = {}
  if (arr(cats.genres).length) { p.genres = arr(cats.genres).slice(0, MAX_GENRES); p.genres_source = genresTouched ? 'host' : 'ai' }
  for (const k of ['occasions', 'themes']) if (cats[k + '_source'] === 'host') { p[k + '_source'] = 'host'; p[k] = arr(cats[k]) }
  return Object.keys(p).length ? p : null
}

// What the picker shows as ticked: the host's own list, or the automatic suggestion.
export const shownTags = (cats, kind, auto) => (cats?.[kind + '_source'] === 'auto' ? arr(auto?.[kind]) : arr(cats?.[kind]))

// One tap on an occasion / theme chip: from then on the list is the host's own.
export function toggleTag(cats, kind, slug, auto) {
  const cur = shownTags(cats, kind, auto)
  const next = cur.includes(slug) ? cur.filter(s => s !== slug) : [...cur, slug]
  return { ...cats, [kind]: next, [kind + '_source']: 'host' }
}
export const resetTags = (cats, kind) => ({ ...cats, [kind]: [], [kind + '_source']: 'auto' })
export function toggleGenre(cats, slug) {
  const g = arr(cats?.genres)
  if (g.includes(slug)) return { ...cats, genres: g.filter(s => s !== slug) }
  return g.length >= MAX_GENRES ? cats : { ...cats, genres: [...g, slug] }
}

// ───────────── is the schema there? ─────────────
const OFF_KEY = 'he.categories.off'
const OFF_TTL = 30 * 60 * 1000
let known = null   // true | false | null (not asked yet)
const ls = () => { try { return typeof localStorage === 'undefined' ? null : localStorage } catch { return null } }
export function categoriesKnownOff() {
  if (known === false) return true
  if (known === true) return false
  const t = Number(ls()?.getItem(OFF_KEY) || 0)
  return t > 0 && Date.now() - t < OFF_TTL
}
export function markCategories(on) {
  known = !!on
  try { if (on) ls()?.removeItem(OFF_KEY); else ls()?.setItem(OFF_KEY, String(Date.now())) } catch { /* private mode */ }
}
export const resetCategoryState = () => { known = null; metaCache = null; try { ls()?.removeItem(OFF_KEY) } catch { /* */ } }

// select(base + category columns); any error -> the plain select (and remember "off" for a while). -> the supabase result.
export async function withCategoryColumns(run, base) {
  if (categoriesKnownOff()) return run(base)
  const res = await run(base + ',' + CATEGORY_COLUMNS.join(','))
  if (!res?.error) { markCategories(true); return res }
  const plain = await run(base)
  if (!plain?.error) markCategories(false)
  return plain
}

export const OFF_META = Object.freeze({ on: false, types: EVENT_TYPES, genres: BASE_GENRES, occasions: [], themes: [] })
let metaCache = null
// The lists (cached for the session). { on: false, ... } when the tables are missing or anything fails.
export function categoryMeta(client, { fresh = false } = {}) {
  if (metaCache && !fresh) return metaCache
  metaCache = (async () => {
    try {
      const [o, th, ty, g] = await Promise.all([
        client.from('event_occasions').select('slug,label,anchor,lead_days,sort,active').order('sort'),
        client.from('event_themes').select('slug,label,sort,active').order('sort'),
        client.from('event_types').select('slug,label,sort').order('sort'),
        client.from('genre_options').select('slug,label,sort,active,aliases').order('sort'),
      ])
      if (o.error || th.error || ty.error || !Array.isArray(o.data) || !Array.isArray(ty.data)) { markCategories(false); return OFF_META }
      markCategories(true)
      const genres = !g.error && Array.isArray(g.data) && g.data.length ? g.data.filter(x => x.active !== false).map(x => ({ slug: x.slug, label: x.label, aliases: x.aliases || [] })) : BASE_GENRES
      return { on: true, types: ty.data.length ? ty.data : EVENT_TYPES, genres, occasions: o.data, themes: th.data || [] }
    } catch { return OFF_META }
  })()
  return metaCache
}

// Automatic occasions / themes for the picker preview: the SAME rules the database trigger applies (he_auto_*). [] on any error.
export async function autoTags(client, { title, description, special_details, event_date } = {}) {
  const text = [title, special_details, description].filter(Boolean).join(' ')
  const day = String(event_date || '').slice(0, 10) || null
  try {
    const [o, t] = await Promise.all([
      day ? client.rpc('he_auto_occasions', { p_text: text, p_day: day }) : Promise.resolve({ data: [] }),
      client.rpc('he_auto_themes', { p_text: text }),
    ])
    return { occasions: o?.error ? [] : arr(o?.data), themes: t?.error ? [] : arr(t?.data) }
  } catch { return { occasions: [], themes: [] } }
}

export const labelOf = (list, slug) => (list || []).find(x => x.slug === slug)?.label || slug
