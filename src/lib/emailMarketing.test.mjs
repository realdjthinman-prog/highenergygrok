import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
const src = (f) => readFileSync(new URL('../../' + f, import.meta.url), 'utf8')
import { OPT_IN_LABEL, optInView, audienceFilter, defaultSubject, sendBlocker, sendLabel, maskEmail, drainAll, statusTone } from './emailMarketing.js'

// the box: hidden until the e-mail tools are live, hidden once opted in or bounced; the wording is the one the user asked for
assert.equal(OPT_IN_LABEL, 'Email me about upcoming High Energy events')
assert.equal(optInView(undefined).show, false, 'still loading')
assert.equal(optInView({ not_ready: true }).show, false, 'the database update is not applied: no box that would do nothing')
assert.equal(optInView({ opt_in: true }).show, false); assert.equal(optInView({ suppressed: true }).show, false)
assert.equal(optInView({ opt_in: false, unsubscribed: true }).show, true, 'someone who unsubscribed may choose again')
assert.equal(optInView({ opt_in: false }).show, true)

assert.deepEqual(audienceFilter({}), { mode: 'past', event_ids: [], series_ids: [], exclude_rsvped: true }, 'people already RSVP’d are left out by default')
assert.deepEqual(audienceFilter({ mode: 'everyone', excludeRsvped: false }), { mode: 'everyone', event_ids: [], series_ids: [], exclude_rsvped: false })
assert.equal(defaultSubject({ title: ' Afro Plus Dancehall ', event_date: '2027-01-07' }, (d) => 'Thu, Jan 7'), 'Afro Plus Dancehall · Thu, Jan 7'); assert.equal(defaultSubject({ title: 'X' }), 'X')
const ok = { eventId: 'e', subject: 'S', count: 4, hasAddress: true, resend: true, busy: false, pastEmpty: false }
assert.equal(sendBlocker(ok), null)
assert.match(sendBlocker({ ...ok, hasAddress: false }), /mailing address/); assert.match(sendBlocker({ ...ok, resend: false }), /RESEND_API_KEY/)
assert.match(sendBlocker({ ...ok, count: 0 }), /Nobody/); assert.match(sendBlocker({ ...ok, count: null }), /Counting/); assert.match(sendBlocker({ ...ok, subject: ' ' }), /subject/); assert.match(sendBlocker({ ...ok, eventId: '' }), /Pick the event/)
assert.match(sendBlocker({ ...ok, pastEmpty: true }), /past event/); assert.equal(sendBlocker({ ...ok, busy: true }), 'Working…')
assert.equal(sendLabel(1), 'Send to 1 person'); assert.equal(sendLabel(12), 'Send to 12 people')
assert.equal(maskEmail('ada.lovelace@example.com'), 'ad…@example.com'); assert.equal(maskEmail('ab@x.co'), 'ab@x.co'); assert.equal(maskEmail('weird'), 'weird')
assert.equal(statusTone('delivered'), 'text-primary'); assert.equal(statusTone('bounced'), 'text-red-400'); assert.equal(statusTone('skipped'), 'text-gray-400')

// the send loop: batch after batch until none is left; a batch that makes no progress ends it (the daily run finishes it); never loops forever
{
  const seen = []
  const batches = [{ claimed: 50, sent: 50, failed: 0, remaining: 70 }, { claimed: 20, sent: 18, failed: 2, remaining: 0 }]
  const r = await drainAll('c1', { sent: 50, failed: 0, remaining: 70 }, { drain: async () => batches.shift(), onProgress: (p) => seen.push(p) })
  assert.deepEqual(r, { sent: 118, failed: 2, remaining: 0, stalled: false }); assert.equal(seen.at(-1).remaining, 0)
  const stuck = await drainAll('c1', { sent: 0, failed: 0, remaining: 5 }, { drain: async () => ({ claimed: 5, sent: 0, failed: 0, retry: 5, remaining: 5 }) })
  assert.equal(stuck.stalled, true); assert.equal(stuck.remaining, 5)
  let calls = 0
  await drainAll('c1', { remaining: 9 }, { drain: async () => { calls++; return { claimed: 1, sent: 1, remaining: 9 } } }); assert.equal(calls, 60, 'capped')
  assert.deepEqual(await drainAll('c1', { sent: 3, remaining: 0 }, { drain: async () => { throw new Error('no call needed') } }), { sent: 3, failed: 0, remaining: 0, stalled: false })
}
// wiring: the box is never pre-ticked, and every booking / sign-up surface has it
assert.match(src('src/lib/useMarketingOptIn.js'), /useState\(false\)/, 'checked starts false')
assert.doesNotMatch(src('src/components/MarketingOptIn.jsx') + src('src/components/SignInPanel.jsx'), /defaultChecked|useState\(true\)/)
assert.match(src('src/components/SignInPanel.jsx'), /useState\(false\) \/\/ "Email me about upcoming/)
for (const f of ['src/components/ReserveSheet.jsx', 'src/components/tix/TierPickerSheet.jsx', 'src/pages/tix/Claim.jsx', 'src/pages/passes/PassLink.jsx', 'src/components/ContactPrompt.jsx']) assert.match(src(f), /<MarketingOptIn /, f)
assert.match(src('src/components/ReserveSheet.jsx'), /opt\.record\(email\.trim\(\), 'rsvp'\)/)
assert.match(src('src/App.jsx'), /path="\/email\/unsubscribe"/); assert.match(src('src/App.jsx'), /path="\/admin\/email"/)
console.log('src/lib/emailMarketing: ok')
