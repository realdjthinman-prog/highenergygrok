// Memorial groups (funeral program, celebration of life, nine night, repass ...). Pure helpers: no React, no Supabase.
//   public.memorial_groups (id, name, life_dates, details, photo_url, is_active)  text exactly as printed
//   public.events.memorial_group_id -> the group; those events leave the regular feed and show under the memorial banner.
// Before the migration runs there is no memorial_group_id on events, so everything stays in the feed as before.
import { dateKey, isMultiDate, lastDay, todayKey } from './eventTime.js'
import { flyerSrc } from './flyer.js'

const DETROIT = 'America/Detroit'

export const isMemorialEvent = (ev) => !!ev?.memorial_group_id

// rows -> { feed: the normal events, memorial: Map(group id -> [events]) }
export function splitMemorial(rows) {
  const feed = []
  const memorial = new Map()
  for (const ev of rows || []) {
    if (!isMemorialEvent(ev)) { feed.push(ev); continue }
    const list = memorial.get(ev.memorial_group_id) || []
    list.push(ev)
    memorial.set(ev.memorial_group_id, list)
  }
  return { feed, memorial }
}

const ms = (v) => { const n = v ? Date.parse(v) : NaN; return Number.isFinite(n) ? n : null }
const hmMin = (t) => { const m = /^(\d{1,2}):(\d{2})/.exec(String(t || '')); return m ? +m[1] * 60 + +m[2] : 24 * 60 }

// Parts in date / time order: calendar date first, then the stored start instant, else the start time (no time = end of day).
export function sortParts(events) {
  const at = (e) => ms(e.starts_at) ?? Date.parse(`${dateKey(e.event_date)}T00:00:00Z`) + (hmMin(e.start_time) + 5 * 60) * 60000
  return [...(events || [])].sort((a, b) => {
    const da = dateKey(a.event_date), db = dateKey(b.event_date)
    return da !== db ? (da < db ? -1 : 1) : at(a) - at(b)
  })
}

// A part is still ahead or under way: before its printed end time, or (no end printed) through the end of its day in Detroit.
// A part that itself spans several dates stays current through its LAST date.
export function partIsCurrent(ev, now = new Date()) {
  if (isMultiDate(ev)) return lastDay(ev) >= todayKey(DETROIT, now)
  const end = ms(ev?.ends_at)
  if (end !== null) return end > now.getTime()
  const d = dateKey(ev?.event_date)
  return !!d && d >= todayKey(DETROIT, now)
}

// Groups to show on the main screen: active, with at least one part still ahead or under way. Hides by itself after the last part.
export function currentMemorials(groups, memorial, now = new Date()) {
  const out = []
  for (const g of groups || []) {
    if (!g || g.is_active === false) continue
    const parts = sortParts(memorial?.get?.(g.id) || [])
    if (!parts.some(p => partIsCurrent(p, now))) continue
    out.push({ ...g, parts })
  }
  return out
}

// Image for the banner / view: the group's photo, else the first part's flyer. Files shipped with the site (/memorial/...) are
// used as they are; uploaded flyers go through the resizing proxy like every other flyer.
export function memorialPhoto(group, parts = group?.parts) {
  return group?.photo_url || (parts || []).find(p => p?.flyer_url)?.flyer_url || ''
}
export function memorialImg(url, w = 640) {
  if (!url) return ''
  return url.startsWith('/memorial/') ? url : flyerSrc(url, { w })
}


// Compare flyer URLs as files (path only), so a section that reuses the program photo is not shown twice.
export function flyerFileKey(url) {
  const raw = String(url ?? '').trim()
  if (!raw) return ''
  let path = raw.split('#')[0].split('?')[0]
  try {
    if (path.startsWith('//')) path = 'https:' + path
    if (/^https?:\/\//i.test(path)) path = new URL(path).pathname
  } catch { /* keep path */ }
  if (!path.startsWith('/')) path = '/' + path
  try { path = decodeURIComponent(path) } catch { /* keep */ }
  return path.replace(/\/+$/, '').toLowerCase()
}

export function sameFlyer(a, b) {
  const ka = flyerFileKey(a), kb = flyerFileKey(b)
  return !!ka && ka === kb
}

// A section's own flyer, or '' when there is none or it is the same file as the header photo (the program, or the
// first part's flyer when the group has no photo of its own).
export function partFlyer(part, group, parts = group?.parts) {
  const url = String(part?.flyer_url || '').trim()
  if (!url) return ''
  const photo = memorialPhoto(group, parts)
  if (photo && sameFlyer(url, photo)) return ''
  return url
}

// Unique section flyers in date / time order, skipping the program photo and any repeated file.
export function uniquePartFlyers(parts, group) {
  const seen = new Set()
  const out = []
  for (const p of parts || []) {
    const url = partFlyer(p, group, parts)
    if (!url) continue
    const k = flyerFileKey(url)
    if (seen.has(k)) continue
    seen.add(k)
    out.push(p)
  }
  return out
}

export const memorialPath = (id) => `/memorial/${encodeURIComponent(id)}`
