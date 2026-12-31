import { dateKey, dayDiff, eventStatus, isMultiDate, nextDay } from './eventTime.js'
import { labelOf, normCategory } from './categories.js'
import { orderOwnerNye } from './ownerPriority.js'

// The follow-up carousels on the events page (plan rev 2). Pure, so it is unit-tested (src/lib/feedRows.test.mjs).
// Order: holiday row(s) -> Trending -> For you (genres) -> one theme row -> one type row. At most 5 rows, 12 cards a row,
// an event in at most 2 rows. Under 10 upcoming events only the holiday and Trending rows show. Signed out: holiday,
// Trending and the biggest genre. Nothing here runs before the categories SQL (the caller passes meta.on false -> []).
export const MAX_ROWS = 5
export const MAX_CARDS = 12
const MIN = { occasion: 2, trending: 3, genre: 3, theme: 3, type: 3 }

const startKey = (ev, today) => (isMultiDate(ev) ? nextDay(ev, today) : dateKey(ev.event_date))
const arr = (v) => (Array.isArray(v) ? v : [])

// "Christmas" + "New Year's Eve" -> "Christmas & New Year's"
export function mergedLabel(labels) {
  const short = labels.map((l, i) => (i > 0 ? String(l).replace(/\s+(Eve|Day)$/i, '') : String(l)))
  return [...new Set(short)].join(' & ')
}

// Active occasions (upcoming_occasions rows, sorted by date) that are thin (< 3 events) and within 10 days of the next
// one merge into a single row, so "Christmas" with 2 parties and "New Year's Eve" with 1 become one useful row.
export function occasionGroups(occasions, countOf) {
  const occ = arr(occasions).filter(o => o?.slug).slice().sort((a, b) => String(a.d_from).localeCompare(String(b.d_from)))
  const groups = []
  for (const o of occ) {
    const last = groups[groups.length - 1]
    const near = last && dayDiff(String(last.d_to || last.d_from).slice(0, 10), String(o.d_from).slice(0, 10)) <= 10
    const thin = last && (last.slugs.reduce((n, s) => n + countOf(s), 0) < 3 || countOf(o.slug) < 3)
    if (near && thin) { last.slugs.push(o.slug); last.labels.push(o.label || o.slug); last.d_to = o.d_to || o.d_from }
    else groups.push({ slugs: [o.slug], labels: [o.label || o.slug], d_from: o.d_from, d_to: o.d_to || o.d_from })
  }
  return groups.map(g => ({ ...g, label: mergedLabel(g.labels) }))
}

// prefs: genre slugs (followed genres first, then the genres of saved events); themePrefs / typePrefs / occasionPrefs: followed ones.
export function buildRows({ events, now = new Date(), today, meta, occasions = [], trending = [], prefs = [], themePrefs = [], typePrefs = [], occasionPrefs = [], signedIn = false }) {
  if (!meta?.on) return []
  const up = []
  for (const ev of arr(events)) {
    if (!ev?.id || ev.status === 'cancelled' || ev.status === 'postponed') continue
    if (eventStatus(ev, now) === 'past') continue
    up.push({ ev, key: startKey(ev, today) || '9999' })
  }
  up.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
  const list = up.map(u => u.ev)
  const keyOf = new Map(up.map(u => [u.ev.id, u.key]))
  const uses = new Map()
  const rows = []
  const small = list.length < 10
  const take = (pool, min) => {
    const out = []
    for (const ev of pool) { if (out.length >= MAX_CARDS) break; if ((uses.get(ev.id) || 0) < 2) out.push(ev) }
    return out.length >= min ? out : null
  }
  const push = (row) => { if (rows.length >= MAX_ROWS) return false; rows.push(row); for (const ev of row.events) uses.set(ev.id, (uses.get(ev.id) || 0) + 1); return true }
  const has = (field, slug) => (ev) => arr(ev[field]).includes(slug)

  // 1. Holidays
  const countOf = (slug) => list.filter(has('occasions', slug)).length
  const groups = occasionGroups(occasions, countOf)
  // followed holidays first
  if (arr(occasionPrefs).length) groups.sort((a, b) => (b.slugs.some(s => occasionPrefs.includes(s)) ? 1 : 0) - (a.slugs.some(s => occasionPrefs.includes(s)) ? 1 : 0))
  for (const g of groups) {
    const matching = list.filter(ev => g.slugs.some(s => arr(ev.occasions).includes(s)))
    const pool = g.slugs.some(s => ['new_years_eve', 'nye', 'new-years-eve'].includes(s)) ? orderOwnerNye(matching, now) : matching
    const evs = take(pool, MIN.occasion)
    const slug = g.slugs[0]
    if (evs) push({ id: 'occ:' + g.slugs.join('+'), kind: 'occasion', label: g.label, slug, slugs: g.slugs, href: '/occasion/' + slug, events: evs })
    else if (pool.length === 1 && dayDiff(today, keyOf.get(pool[0].id)) <= 7) push({ id: 'spot:' + slug, kind: 'spotlight', label: g.label, slug, slugs: g.slugs, href: '/occasion/' + slug, events: pool })
  }
  // 2. Trending (rank order from trending_events)
  const byId = new Map(list.map(ev => [ev.id, ev]))
  const ranked = arr(trending).slice().sort((a, b) => (a.rank || 0) - (b.rank || 0)).map(t => byId.get(t.event_id)).filter(Boolean)
  const tr = take(ranked, MIN.trending)
  if (tr) push({ id: 'trending', kind: 'trending', label: 'Trending', events: tr })
  if (small) return rows.map(r => { const ordered = orderOwnerNye(r.events, now); return ordered === r.events ? r : { ...r, events: ordered } })

  // 3. Genres: signed in = the genres of what they saved (most first), else / then the biggest genre
  const gCount = {}
  for (const ev of list) for (const g of arr(ev.genres)) gCount[g] = (gCount[g] || 0) + 1
  const biggest = Object.keys(gCount).sort((a, b) => gCount[b] - gCount[a] || a.localeCompare(b))
  const wanted = signedIn ? [...arr(prefs).filter(g => gCount[g]), ...biggest].filter((g, i, a) => a.indexOf(g) === i) : biggest
  let gRows = 0
  for (const g of wanted) {
    if (gRows >= (signedIn ? 2 : 1)) break
    const evs = take(list.filter(has('genres', g)), MIN.genre)
    if (evs && push({ id: 'g:' + g, kind: 'genre', label: (signedIn && arr(prefs).includes(g) ? 'For you · ' : '') + labelOf(meta.genres, g), slug: g, href: '/?g=' + g, events: evs })) gRows++
  }
  if (!signedIn) return rows.map(r => { const ordered = orderOwnerNye(r.events, now); return ordered === r.events ? r : { ...r, events: ordered } })
  // 4. One theme row, 5. one type row (not the default "party")
  const best = (field, skip = []) => {
    const c = {}
    for (const ev of list) for (const s of (field === 'category' ? [normCategory(ev.category)] : arr(ev[field]))) if (s && !skip.includes(s)) c[s] = (c[s] || 0) + 1
    return Object.keys(c).sort((a, b) => c[b] - c[a] || a.localeCompare(b))
  }
  const first = (prefsList, all) => [...arr(prefsList).filter(s => all.includes(s)), ...all.filter(s => !arr(prefsList).includes(s))]
  for (const th of first(themePrefs, best('themes'))) {
    const evs = take(list.filter(has('themes', th)), MIN.theme)
    if (evs) { push({ id: 'th:' + th, kind: 'theme', label: (arr(themePrefs).includes(th) ? 'For you · ' : '') + labelOf(meta.themes, th), slug: th, href: '/?th=' + th, events: evs }); break }
  }
  for (const t of first(typePrefs, best('category', arr(typePrefs).includes('party') ? [] : ['party']))) {
    const evs = take(list.filter(ev => normCategory(ev.category) === t), MIN.type)
    if (evs) { push({ id: 't:' + t, kind: 'type', label: (arr(typePrefs).includes(t) ? 'For you · ' : '') + labelOf(meta.types, t), slug: t, href: '/type/' + t, events: evs }); break }
  }
  return rows.map(r => { const ordered = orderOwnerNye(r.events, now); return ordered === r.events ? r : { ...r, events: ordered } })
}

// Signed-in "for you": the genres of the events they saved, most-saved first (top 2).
export function prefGenres(events, savedIds) {
  const c = {}
  for (const ev of arr(events)) if (savedIds?.has?.(ev.id)) for (const g of arr(ev.genres)) c[g] = (c[g] || 0) + 1
  return Object.keys(c).sort((a, b) => c[b] - c[a] || a.localeCompare(b)).slice(0, 2)
}
