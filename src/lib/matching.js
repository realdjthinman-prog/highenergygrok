// Venue / people matching on the Create Event page.
//
// analyse-flyer returns `matches` from the match_entities RPC (migration 20261205000000_matching_on_he_schema.sql):
//   venue:  {decision: link|choose|new, venue_id, score, reason, candidates[{id,name,address,city,score,reason}],
//            default?, options?[{id,name,address,city}], confirm?, address_conflict?{saved, flyer}}
//   people: [{index, name, role, type, decision: link|choose|new, person_id, score, reason, candidates[{id,name,score,reason}],
//            default?, options?[{id,name,score}]}]
// Each entity becomes a "selection" the user can override, and publishPayload() turns the form + selections into the
// four arguments of publish_event(p_event, p_venue, p_people, p_corrections), which writes everything in ONE transaction.

import { assignIgTags } from './igTagMatch.js'

export const NEW = 'new' // selection.choice when the user wants a new venue / person

// People in billing order, the same order analyse-flyer sends to match_entities: entertainers, hosts, promoters.
// (Sponsors are brands; they stay in events.sponsors and are not matched.)
export function flyerPeople({ entertainers = [], hosts = [], promoters = [] } = {}) {
  const out = []
  const add = (list, role) => {
    for (const e of list || []) {
      const name = String((e && typeof e === 'object' ? e.name : e) ?? '').trim()
      const type = e && typeof e === 'object' && e.type ? String(e.type) : null
      if (name) out.push({ name, role, type })
    }
  }
  add(entertainers, 'entertainer')
  add(hosts, 'host')
  add(promoters, 'promoter')
  return out
}

// Every saved record the user could pick for one entity (options first, then the other candidates), de-duplicated.
export function choicesOf(m) {
  const seen = new Set()
  const out = []
  for (const c of [...(m?.options || []), ...(m?.candidates || [])]) {
    if (!c?.id || seen.has(c.id)) continue
    seen.add(c.id)
    out.push(c)
  }
  return out
}

// Starting selection for one entity. choice = saved id | NEW | '' ('' = the user still has to pick: a 'choose' result).
function initial(m) {
  if (!m) return { decision: 'new', reason: 'not_matched', choice: NEW, auto: NEW, choices: [] }
  const choices = choicesOf(m)
  const linked = m.decision === 'link' ? (m.venue_id || m.person_id || null) : null
  if (linked && !choices.some(c => c.id === linked)) choices.unshift({ id: linked, name: 'Saved record' })
  const auto = linked || (m.decision === 'choose' ? '' : NEW)
  return {
    decision: m.decision || 'new',
    reason: m.reason || null,
    score: typeof m.score === 'number' ? m.score : null,
    confirm: !!m.confirm,
    addressConflict: m.address_conflict || null,
    choices,
    auto, // what the matcher decided ('' for choose)
    choice: auto,
  }
}

// venue: selection or null; people: one selection per flyerPeople() entry (matched by position, name as a guard).
export function initialSelections(matches, people) {
  const venue = matches?.venue ? initial(matches.venue) : null
  const rows = Array.isArray(matches?.people) ? matches.people : []
  const sels = people.map((p, i) => {
    const m = rows.find(r => r?.index === i + 1 && String(r?.name ?? '').trim() === p.name) ||
      rows.find(r => String(r?.name ?? '').trim() === p.name && r?.role === p.role) || null
    return { ...p, ...initial(m) }
  })
  return { venue, people: sels }
}

export const nameOf = (sel, id) => sel?.choices?.find(c => c.id === id)?.name || null

// Entities still waiting for the user to pick (a 'choose' result left untouched).
export function unresolved(selections) {
  const out = []
  if (selections?.venue && selections.venue.choice === '') out.push('the venue')
  for (const p of selections?.people || []) if (p.choice === '') out.push(p.name)
  return out
}

// AI output vs what is published: one entry per changed field (publish_event writes one flyer_corrections row).
export const CORRECTION_FIELDS = ['title', 'event_date', 'start_time', 'end_time', 'venue', 'venue_address', 'city', 'state',
  'description', 'ticket_url', 'age_restriction', 'dress_code', 'category']

export function corrections(original, form) {
  if (!original) return []
  const out = []
  for (const f of CORRECTION_FIELDS) {
    const a = String(original[f] ?? '')
    const b = String(form[f] ?? '')
    if (a !== b) out.push({ field: f, original: original[f] ?? null, corrected: form[f] ?? null, entity_type: f.startsWith('venue') || f === 'city' || f === 'state' ? 'venue' : 'event' })
  }
  return out
}

// publish_event arguments. `event` = the events row exactly as the old direct insert built it.
// igTags: the flyer's Instagram tags (ig_tags). A tag that clearly belongs to one DJ / promoter / host is sent as that
// person's instagram, and one that belongs to the venue as venue.instagram, so publish_event saves it on the record.
export function publishPayload({ event, form, tz, selections, people, original, igTags = null }) {
  const tagMatch = Array.isArray(igTags) && igTags.length ? assignIgTags({ tags: igTags, names: people || [], venue: form?.venue || '' }) : null
  const v = selections?.venue
  const hasVenue = !!(String(form.venue || '').trim() || String(form.venue_address || '').trim())
  let p_venue = null
  if (hasVenue) {
    p_venue = {
      name: form.venue || null,
      address: form.venue_address || null,
      city: form.city || null,
      state: form.state || null,
      timezone: tz || null,
    }
    if (v && v.choice && v.choice !== NEW) {
      p_venue.venue_id = v.choice
      if (v.useFlyerAddress) p_venue.use_flyer_address = true
    } else if (v && v.choice === NEW && v.auto !== NEW) {
      p_venue.create_new = true // the user overrode a match: do not let the server's address guard re-link it
    }
    if (form?.venue_instagram) p_venue.instagram = form.venue_instagram
    else if (tagMatch?.venue) p_venue.instagram = tagMatch.venue
  }
  const sels = selections?.people || []
  const p_people = (people || []).map((p, i) => {
    const s = sels[i] && sels[i].name === p.name ? sels[i] : null
    const row = { name: p.name, role: p.role }
    if (p.type) row.type = p.type
    if (p.instagram) row.instagram = p.instagram
    else if (tagMatch?.people.has(i)) row.instagram = tagMatch.people.get(i)
    if (s && s.choice && s.choice !== NEW) row.person_id = s.choice
    else if (s && s.choice === NEW && s.auto !== NEW) row.force_new = true
    return row
  })
  return { p_event: event, p_venue, p_people, p_corrections: corrections(original, form) }
}

// Short label for the reason codes match_entities returns.
const REASONS = {
  address_exact: 'same address', address_relaxed: 'same address', place_id: 'same map place', name_and_near_address: 'same name, nearby address',
  name_match_different_address: 'same name, different address', name_only: 'same name', name_city: 'same name and city', instagram: 'same Instagram', exact_name: 'same name',
  exact_alias: 'known alias', trigram: 'similar name', single_candidate_role_match: 'similar name, same role',
  tie: 'several close matches', role_mismatch: 'similar name, different role', no_match: 'no saved match', empty_name: 'no name', empty_venue: 'no venue on flyer',
}
export const reasonLabel = r => REASONS[r] || (r ? String(r).replace(/_/g, ' ') : '')
