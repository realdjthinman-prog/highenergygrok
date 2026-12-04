// Prints the exact publish_event arguments Create Event builds (src/lib/matching.js publishPayload) as one JSON object.
// Used by run_local.sh so the restricted publish_event is tested against the real frontend payload, not a hand-written one.
// usage: node frontend_payload.mjs <venue_id> <person_id>
import { publishPayload, initialSelections, flyerPeople } from '../../src/lib/matching.js'
const [venueId, personId] = process.argv.slice(2)
const form = { title: 'Frontend Night', event_date: '2026-12-21', start_time: '22:00', end_time: '03:00', venue: 'Fresh Club', venue_address: '1 New Rd, Reno, NV 89501',
  city: 'Reno', state: 'NV', description: 'From the form', ticket_url: 'https://tickets.example/x', age_restriction: '21+', dress_code: '', category: 'nightlife', promoter: 'Front Crew' }
const people = flyerPeople({ entertainers: ['Mike Jones', 'Frontend New Act'], hosts: ['Host Person'], promoters: ['Front Crew'] })
const matches = {
  venue: { decision: 'link', venue_id: venueId, score: 1, reason: 'address_exact', candidates: [{ id: venueId, name: 'Fresh Club', score: 1 }] },
  people: [{ index: 1, name: 'Mike Jones', role: 'entertainer', decision: 'link', person_id: personId, score: 1, reason: 'exact_name', candidates: [{ id: personId, name: 'Mike Jones', score: 1 }] }],
}
const selections = initialSelections(matches, people)
const event = { title: form.title, description: form.description, flyer_url: 'https://x.supabase.co/storage/v1/object/public/flyers/f.jpg', venue: form.venue,
  venue_address: form.venue_address, event_date: form.event_date, start_time: form.start_time, end_time: form.end_time, raw_date_text: 'SAT DEC 21', event_tz: 'America/Los_Angeles',
  starts_at: '2026-12-22T06:00:00.000Z', ends_at: '2026-12-22T11:00:00.000Z', needs_review: true, ticket_url: form.ticket_url,
  ticket_pricing_tiers: [{ name: 'GA', price: 10, quantity: 100 }], ticketing_mode: 'in_app', status: 'active', promoter: form.promoter, performers: ['Mike Jones', 'Frontend New Act'],
  age_restriction: '21+', dress_code: null, category: 'nightlife', city: 'Reno', state: 'NV', hosts: ['Host Person'], sponsors: null, ig_tags: ['a'], genre_tags: ['house'] }
const args = publishPayload({ event, form, tz: 'America/Los_Angeles', selections, people, original: { ...form, title: 'FRONTEND NIGHT' } })
console.log(JSON.stringify(args))
