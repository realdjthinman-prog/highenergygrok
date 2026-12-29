// Loads the stored Instagram handles of each event's DJs / entertainers, promoters and venue, for tagging them in the
// site's own Instagram / Facebook posts. Service role (server only). Any failure leaves the cards unchanged, so a post
// never fails because handles could not be read.
import { personSocials, venueSocials } from '../../src/lib/entitySocials.js'

async function restGet(ctx, supabaseUrl, path) {
  const key = ctx.env?.SUPABASE_SERVICE_ROLE_KEY
  if (!key) return null
  const r = await ctx.fetch(supabaseUrl + '/rest/v1/' + path, { headers: { apikey: key, Authorization: 'Bearer ' + key } })
  if (!r.ok) return null
  return r.json()
}

const uuid = (s) => /^[0-9a-f-]{36}$/i.test(String(s || ''))

// cards: social cards ({ id, ... }). -> same cards with social_handles = { entertainers: [], promoters: [], venue: '' }
export async function attachSocialHandles(cards, ctx, supabaseUrl) {
  const list = Array.isArray(cards) ? cards : []
  const ids = list.map(c => c?.id).filter(uuid)
  if (!ids.length) return list
  try {
    const inList = '(' + ids.join(',') + ')'
    const [people, events] = await Promise.all([
      restGet(ctx, supabaseUrl, 'event_people?select=event_id,role,billing_order,people(ig_handle,socials)&status=eq.confirmed&role=in.(entertainer,promoter)&event_id=in.' + inList + '&order=billing_order.asc.nullslast'),
      restGet(ctx, supabaseUrl, 'events?select=id,venue_id,venues(socials)&id=in.' + inList),
    ])
    if (!Array.isArray(people) && !Array.isArray(events)) return list
    const byEvent = new Map()
    for (const r of Array.isArray(people) ? people : []) {
      const ig = personSocials(r.people).instagram
      if (!ig) continue
      const e = byEvent.get(r.event_id) || { entertainers: [], promoters: [], venue: '' }
      if (r.role === 'promoter') e.promoters.push(ig); else e.entertainers.push(ig)
      byEvent.set(r.event_id, e)
    }
    for (const r of Array.isArray(events) ? events : []) {
      const ig = venueSocials(r.venues).instagram
      if (!ig) continue
      const e = byEvent.get(r.id) || { entertainers: [], promoters: [], venue: '' }
      e.venue = ig
      byEvent.set(r.id, e)
    }
    return list.map(c => (byEvent.has(c?.id) ? { ...c, social_handles: byEvent.get(c.id) } : c))
  } catch (e) {
    ctx.log?.({ social_handles_failed: String(e?.message || e).slice(0, 200) })
    return list
  }
}
