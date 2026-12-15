// The reminder and campaign e-mails (api/_lib/emailTemplates.js): pure rendering.
import assert from 'node:assert/strict'
import { buildCampaignEmail, buildReminderEmail, googleCalendarUrl, whenWord, withUtm, ADDRESS_PLACEHOLDER, icsFor } from './emailTemplates.js'

const EV = { id: 'eeeeeeee-0000-4000-8000-000000000001', title: 'Afro Plus <Dancehall>', flyer_url: 'https://cdn.example/f.jpg', venue: 'Club Test', venue_address: '1 Main St, Detroit', event_date: '2027-01-07', start_time: '21:00:00', end_time: '02:00:00', event_tz: 'America/Detroit', rsvp_enabled: true, sell_tickets: false }
const NOW = new Date('2027-01-06T20:00:00Z')

assert.equal(withUtm('https://highenergy.app/e/1', 'Jan Re-Invite!'), 'https://highenergy.app/e/1?utm_source=email&utm_medium=email&utm_campaign=jan-re-invite')
assert.equal(whenWord(EV, NOW), 'tomorrow'); assert.equal(whenWord(EV, new Date('2027-01-07T16:00:00Z')), 'today'); assert.equal(whenWord(EV, new Date('2027-01-01T16:00:00Z')), 'Thu, Jan 7')

// reminder
{
  const m = buildReminderEmail({ ev: EV, guest: { name: 'Ada Lovelace', ticket_path: '/ticket/' + 'a'.repeat(32) }, address: '1 Main St, Detroit, MI', now: NOW })
  assert.equal(m.subject, 'Reminder: Afro Plus <Dancehall> is tomorrow')
  for (const must of ['Thu, Jan 7', '9 PM – 2 AM', 'Club Test', '1 Main St, Detroit', 'https://highenergy.app/ticket/' + 'a'.repeat(32), 'cdn.example/f.jpg', 'Add to Google Calendar', 'email-ics?event_id=' + EV.id, 'Hi Ada']) assert.ok(m.html.includes(must) || m.text.includes(must), must)
  assert.ok(!m.html.includes('<Dancehall>'), 'the title is escaped'); assert.ok(!/unsubscribe/i.test(m.html), 'a reminder about the guest’s own booking is not a marketing e-mail')
  assert.match(m.text, /Your ticket and QR code: /); assert.ok(m.html.includes('color-scheme'))
  assert.match(buildReminderEmail({ ev: { ...EV, flyer_url: 'javascript:alert(1)' }, guest: {}, now: NOW }).html, /^(?![\s\S]*javascript:)/, 'only http(s) flyers are used')
  assert.match(buildReminderEmail({ ev: EV, guest: {}, now: NOW }).html, /highenergy\.app\/tickets/, 'no ticket path: the My Tickets page')
}
// campaign
{
  const m = buildCampaignEmail({ ev: EV, subject: '', message: 'Doors at 9 <script>x<\/script>', campaign: 'Jan re-invite', unsubUrl: 'https://highenergy.app/email/unsubscribe?t=T', oneClickUrl: 'https://highenergy.app/api/rsvp/email-unsub?t=T', address: '1 Main St, Detroit, MI 48201', now: NOW })
  assert.equal(m.subject, 'Afro Plus <Dancehall> · Thu, Jan 7 · 9 PM – 2 AM')
  assert.match(m.html, /utm_source=email&amp;utm_medium=email&amp;utm_campaign=jan-re-invite/); assert.ok(m.link.includes('utm_source=email')); assert.match(m.html, />RSVP now</)
  assert.ok(m.html.includes('https://highenergy.app/email/unsubscribe?t=T')); assert.ok(m.html.includes('1 Main St, Detroit, MI 48201')); assert.equal(m.hasAddress, true)
  assert.ok(!m.html.includes('<script>'), 'the admin’s message is escaped'); assert.match(m.html, /&lt;script&gt;/)
  assert.deepEqual(m.headers, { 'List-Unsubscribe': '<https://highenergy.app/api/rsvp/email-unsub?t=T>', 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' })
  assert.match(m.text, /Unsubscribe: https:\/\/highenergy\.app\/email\/unsubscribe\?t=T/); assert.match(m.text, /RSVP now: https:\/\/highenergy\.app\/e\//)
  const sell = buildCampaignEmail({ ev: { ...EV, sell_tickets: true }, now: NOW }); assert.match(sell.html, />Get tickets</)
  const none = buildCampaignEmail({ ev: { ...EV, rsvp_enabled: false }, now: NOW }); assert.match(none.html, />See the details</)
  const noAddr = buildCampaignEmail({ ev: EV, unsubUrl: 'u', now: NOW }); assert.equal(noAddr.hasAddress, false); assert.ok(noAddr.html.includes('Your mailing address')); assert.ok(noAddr.text.includes(ADDRESS_PLACEHOLDER))
  const test = buildCampaignEmail({ ev: EV, subject: 'Hi', unsubUrl: 'u', oneClickUrl: 'https://x/u', address: 'a', test: true, now: NOW }); assert.equal(test.subject, '[TEST] Hi'); assert.equal(test.headers, undefined)
}
// calendar
{
  const g = googleCalendarUrl(EV)
  assert.ok(g.startsWith('https://calendar.google.com/calendar/render?action=TEMPLATE')); assert.ok(g.includes('dates=20270107T210000/20270108T020000'), 'overnight events end the next day'); assert.ok(g.includes('ctz=America%2FDetroit'))
  assert.ok(googleCalendarUrl({ ...EV, start_time: null }).includes('dates=20270107/20270108'), 'no start time: all day')
  assert.match(icsFor(EV, NOW), /DTSTART:20270107T210000[\s\S]*DTEND:20270108T020000/)
}
console.log('api/_lib/emailTemplates: ok')
