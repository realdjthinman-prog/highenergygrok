// "Re-read this flyer": turn a fresh analysis of the event's current main flyer into what reread_flyer() compares.
import { flyerPeople } from './matching.js'
import { cleanTiers } from './tiers.js'
import { withAiFlyer, rereadMark } from './aiFlyer.js'

const str = (v) => (v == null ? null : String(v).trim() || null)
const names = (list) => (Array.isArray(list) ? list.map(e => String((e && typeof e === 'object' ? e.name : e) ?? '').trim()).filter(Boolean) : [])

// analysis json (analyse-flyer) -> { p_event, p_people, p_extracted }. prevAi: the flyer's current AI tag (src/lib/aiFlyer.js), kept or updated.
export function rereadPayload(data, prevAi = null) {
  const d = data || {}
  const promoters = Array.isArray(d.promoters) ? d.promoters : d.promoter ? [d.promoter] : []
  const p_event = {
    title: str(d.title), event_date: str(d.event_date), start_time: str(d.start_time), end_time: str(d.end_time),
    venue: str(d.venue), venue_address: str(d.venue_address), city: str(d.city), state: str(d.state),
    ticket_url: str(d.ticket_url), age_restriction: str(d.age_restriction), dress_code: str(d.dress_code),
    description: str(d.description), promoter: str(names(promoters)[0]),
    ticket_pricing_tiers: cleanTiers(d.ticket_pricing_tiers), // printed tiers only; an empty list is dropped below (never overwrites real prices)
    performers: names(d.entertainers), hosts: names(d.hosts), sponsors: names(d.sponsors),
    genre_tags: Array.isArray(d.genre_tags) ? d.genre_tags : [], ig_tags: Array.isArray(d.ig_tags) ? d.ig_tags : [],
  }
  for (const k of Object.keys(p_event)) if (p_event[k] == null) delete p_event[k]
  if (!p_event.ticket_pricing_tiers?.length) delete p_event.ticket_pricing_tiers
  const p_people = flyerPeople({ entertainers: d.entertainers || [], hosts: d.hosts || [], promoters })
  return { p_event, p_people, p_extracted: withAiFlyer({ event: p_event, people: p_people, ai: d }, rereadMark(prevAi, d)) }
}
