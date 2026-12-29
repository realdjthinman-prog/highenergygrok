import { supabase } from './supabase'
import { sortChronological, todayKey } from './eventTime'
import { collapseSeries, visibilityFilters } from './feed'
import { resolveEventId } from './eventMerge'

// Session cache for resolve_event_id so /e/:id -> /?focus=:id -> focused load -> full feed never pays for the same RPC twice.
const resolvedIdCache = new Map()
export function resolveEventIdCached(askedId) {
  const key = String(askedId || '').trim()
  if (!key) return Promise.resolve(askedId)
  const hit = resolvedIdCache.get(key)
  if (hit && Date.now() - hit.at < 5 * 60 * 1000) return hit.promise
  const promise = resolveEventId(key, (fn, args) => supabase.rpc(fn, args)).catch(() => key)
  resolvedIdCache.set(key, { at: Date.now(), promise })
  return promise
}
import { calmTitle } from './text'
import { buildLineupMap, withLineup } from './lineup'
import { splitMemorial, currentMemorials, sortParts, memorialPath } from './memorial'
import { applyPrimaryMedia } from './primaryMedia'
import { EVENT_SELECT } from './eventColumns'
import { refreshOwnedIds } from './ownedEvents'
import { withCategoryColumns } from './categories'
import { isPubliclyListable } from './publicGate'
import { venueSocials } from './entitySocials'

// People on each event, from event_people (confirmed), joined to people.name, best-billed first. ONE small query for the
// whole feed covers both roles:
//   promoter    -> ev.organizers (the byline, see lib/organizer.js; falls back to events.promoter)
//   entertainer -> ev.performers (the chips; falls back to the events.performers text already on the row)
// The spelling on this flyer (raw_name) wins over the shared people.name, so the card mimics the flyer. If the query
// fails, cards simply use events.promoter / events.performers.
async function peopleMap(onlyEventId = null) {
  const rows = []
  // people(name, ig_handle, socials): the stored social accounts, for the links on event pages. If those columns were ever
  // unreadable the plain name join is used, as before.
  for (const join of ['people(name,ig_handle,socials)', 'people(name)']) {
  let failed = false
  try {
    for (let from = 0; from < 20000; from += 1000) {
      let q = supabase
        .from('event_people')
        .select('event_id, role, person_id, billing_order, raw_name, ' + join)
        .in('role', ['promoter', 'entertainer']).eq('status', 'confirmed')
      if (onlyEventId) q = q.eq('event_id', onlyEventId)   // the event page needs one event's people, not the whole feed's
      const { data, error } = await q
        // id is the tie-break: most migrated rows have no billing_order, and paging over ties can repeat or skip rows
        .order('billing_order', { ascending: true, nullsFirst: false }).order('id', { ascending: true })
        .range(from, from + 999)
      if (error) { failed = true; break }
      rows.push(...(data || []))
      if (!data || data.length < 1000) break
    }
  } catch { failed = true /* cards fall back to the events columns */ }
  if (!failed || rows.length) break
  }
  return buildLineupMap(rows, calmTitle)
}

// The venue record's stored social accounts (venues.socials) for the events shown, as ev.venue_socials. One small query.
async function withVenueSocials(rows) {
  const ids = [...new Set((rows || []).map(e => e?.venue_id).filter(Boolean))]
  if (!ids.length) return rows
  const byId = new Map()
  try {
    for (let i = 0; i < ids.length; i += 200) {
      const { data, error } = await supabase.from('venues').select('id, socials').in('id', ids.slice(i, i + 200))
      if (error) return rows
      for (const v of data || []) byId.set(v.id, venueSocials(v))
    }
  } catch { return rows }
  return rows.map(e => { const s = e?.venue_id ? byId.get(e.venue_id) : null; return s && Object.keys(s).length ? { ...e, venue_socials: s } : e })
}
const withPeople = withLineup

// Feed = the original site's rules (see src/lib/feed.js): visible events only, each recurring series collapsed to one
// card (next upcoming date, else its latest past date), upcoming = date >= today in America/Detroit.
// ~370 rows in all, so one query is plenty; the cap is only a safety net.
const FEED_LIMIT = 5000

export async function loadEvents({ focusId: askedId } = {}) {
  // an old link to a merged duplicate lands on the event it was merged into
  const focusId = askedId ? await resolveEventIdCached(askedId) : askedId
  const f = visibilityFilters()
  const orgs = peopleMap()
  refreshOwnedIds() // which of these are mine (owner_id is private); the cards re-render when it lands
  // + genres / occasions / themes once the categories SQL is applied (lib/categories.js); before that exactly EVENT_SELECT
  const feedQuery = (withModeration, select = EVENT_SELECT) => {
    let q = supabase.from('events').select(select).or(f.hidden).or(f.discontinued).or(f.status).or(f.mainPage)
    if (withModeration) q = q.or(f.moderation)
    return q.order('event_date', { ascending: true }).limit(FEED_LIMIT)
  }
  let { data, error } = await withCategoryColumns(sel => feedQuery(true, sel), EVENT_SELECT)
  // Before the abuse-protection SQL is pasted the column doesn't exist (42703): the feed works as it always did.
  if (error && (error.code === '42703' || /moderation_status/.test(error.message || ''))) ({ data, error } = await withCategoryColumns(sel => feedQuery(false, sel), EVENT_SELECT))
  if (error) return { events: [], memorials: [], error: error.message || 'Could not load events' }
  // Memorial events (funeral program, nine night, repass ...) leave the feed: the main screen shows their group's banner instead.
  const { feed, memorial } = splitMemorial(data || [])
  const memorials = await loadMemorialGroups(memorial)
  // A shared link to a memorial part opens its memorial view.
  const inMemorial = focusId && (data || []).find(e => e.id === focusId && e.memorial_group_id)
  // an owner-chosen cover replaces the flyer shown on the card (no cover -> the row is untouched)
  // Public visibility gate: only events with title, date, AND venue appear in public listings.
  const publicFeed = feed.filter(isPubliclyListable)
  const covered = await applyPrimaryMedia(supabase, publicFeed)
  const { upcoming, past } = collapseSeries(withPeople(covered, await orgs), todayKey('America/Detroit'))
  let rows = [...past, ...upcoming]
  if (inMemorial) return { events: sortChronological(rows, new Date()), memorials, error: '', redirect: memorialPath(inMemorial.memorial_group_id) }
  // A shared link always lands on its event, even if that row was collapsed away or archived. An admin-hidden event is the exception:
  // it stays hidden for the public (the database does not return it to them); its owner and the admins still get it.
  if (focusId && !rows.some(e => e.id === focusId)) {
    const { data: one } = await supabase.from('events').select(EVENT_SELECT).eq('id', focusId).maybeSingle()
    if (one?.memorial_group_id) return { events: sortChronological(rows, new Date()), memorials, error: '', redirect: memorialPath(one.memorial_group_id) }
    if (one && one.status !== 'removed' && !one.removed_at && ((one.is_hidden !== true && one.hidden_by_reports !== true) || await canSeeHidden(supabase, one))) rows = [...rows, ...withPeople(await applyPrimaryMedia(supabase, [one]), await orgs)] // removed by its owner: not shown
  }
  return { events: await withVenueSocials(sortChronological(rows, new Date())), memorials, error: '', focusId }
}

// ONE event for the desktop event page (/e/:id at lg+), with the same people, cover and visibility rules the feed applies.
// -> { ev } | { ev: null } (missing / removed / hidden from this viewer) | { redirect } (a memorial part) | { error }
export async function loadEventById(askedId) {
  refreshOwnedIds()
  const fetchOne = (targetId) => withCategoryColumns(sel => supabase.from('events').select(sel).eq('id', targetId).maybeSingle(), EVENT_SELECT)
  const [id, first] = await Promise.all([
    resolveEventIdCached(askedId),
    fetchOne(askedId),
  ])
  const { data: one, error } = id && id !== askedId ? await fetchOne(id) : first
  if (error) return { ev: null, error: error.message || 'Could not load this event' }
  if (!one || one.status === 'removed' || one.removed_at) return { ev: null }
  if (one.memorial_group_id) return { ev: null, redirect: memorialPath(one.memorial_group_id) }
  if ((one.is_hidden === true || one.hidden_by_reports === true) && !(await canSeeHidden(supabase, one))) return { ev: null }
  const [covered, orgs] = await Promise.all([applyPrimaryMedia(supabase, [one]), peopleMap(one.id)])
  const [row] = await withVenueSocials(withPeople(covered, orgs))
  return { ev: row || null, focusId: id || one.id }
}

// Belt and braces for admin-hidden events, in case the database read policy is older: the owner and admins may see one, nobody else.
// Fails closed (any error = not shown). Only asked when a focused event is actually hidden.
async function canSeeHidden(supabase, ev) {
  try {
    const { data: { session } } = await supabase.auth.getSession()
    if (!session?.user?.id) return false
    // he_can_manage = the event's owner or an admin (events.owner_id itself is private)
    const { data, error } = await supabase.rpc('he_can_manage', { p_event_id: ev.id })
    return !error && data === true
  } catch { return false }
}

// Groups with a part still ahead or under way (the banner). Missing table (migration not run yet) = no banner.
async function loadMemorialGroups(memorial) {
  if (!memorial.size) return []
  try {
    const { data, error } = await supabase.from('memorial_groups').select('*').in('id', [...memorial.keys()])
    if (error) return []
    return currentMemorials(data || [], memorial)
  } catch { return [] }
}

// One memorial: the group and every part, in date / time order (removed or hidden parts are left out).
export async function loadMemorial(id) {
  const [{ data: group, error }, { data: parts }] = await Promise.all([
    supabase.from('memorial_groups').select('*').eq('id', id).maybeSingle(),
    supabase.from('events').select(EVENT_SELECT).eq('memorial_group_id', id).order('event_date', { ascending: true }),
  ])
  if (error || !group) return { group: null, parts: [], error: error ? (error.message || 'Could not load') : 'Not found' }
  const live = (parts || []).filter(e => e.status !== 'removed' && !e.removed_at && !e.is_hidden && !e.hidden_by_reports)
  return { group, parts: sortParts(live), error: '' }
}

// Calendars: every visible event as its own row (series NOT collapsed, so each date lands on its own day), with the
// lineup / organizers attached for the filter chips. Same visibility rules as the feed; memorial parts stay out
// (the feed shows them through their banner). Cached for the session; `fresh` reloads.
let calendarCache = null
export function loadCalendarEvents({ fresh = false } = {}) {
  if (calendarCache && !fresh) return calendarCache
  calendarCache = (async () => {
    const f = visibilityFilters()
    const orgs = peopleMap()
    refreshOwnedIds()
    const { data, error } = await supabase
      .from('events').select(EVENT_SELECT)
      .or(f.hidden).or(f.discontinued).or(f.status).or(f.mainPage)
      .order('event_date', { ascending: true })
      .limit(FEED_LIMIT)
    if (error) { calendarCache = null; return { events: [], error: error.message || 'Could not load events' } }
    const { feed } = splitMemorial(data || [])
    const covered = await applyPrimaryMedia(supabase, feed.filter(isPubliclyListable))
    return { events: sortChronological(withPeople(covered, await orgs), new Date()), error: '' }
  })()
  return calendarCache
}

// Saved events that are not in the calendar list (hidden since, or a collapsed series row): fetched by id.
export async function loadEventsByIds(ids) {
  const list = [...new Set(ids || [])].filter(Boolean)
  if (!list.length) return []
  const { data } = await supabase.from('events').select(EVENT_SELECT).in('id', list)
  return (data || []).filter(e => e.status !== 'removed' && !e.removed_at)
}
