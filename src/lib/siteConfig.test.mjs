import assert from 'node:assert/strict'
import {
  SUPPORT_EMAIL,
  SUPPORT_MAILTO,
  REFUND_POLICY_PATH,
  SUPPORT_PATH,
  SECURE_CHECKOUT_LINE,
  stripeCheckoutCustomText,
} from './siteConfig.js'
import { buildTicketEmail } from '../../api/_lib/emailTemplates.js'

assert.equal(SUPPORT_EMAIL, 'support@highenergy.app')
assert.equal(SUPPORT_MAILTO, 'mailto:support@highenergy.app')
assert.equal(REFUND_POLICY_PATH, '/refunds')
assert.equal(SUPPORT_PATH, '/support')
assert.equal(SECURE_CHECKOUT_LINE, 'Secure checkout by Stripe. Card details never touch High Energy.')
assert.ok(!/no fees added/i.test(SECURE_CHECKOUT_LINE), 'never claim no fees added')

const ct = stripeCheckoutCustomText('https://highenergy.app/')
assert.ok(ct?.submit?.message.includes('https://highenergy.app/refunds'), 'Stripe checkout custom_text links to refund policy')
assert.ok(ct?.submit?.message.includes(SUPPORT_EMAIL), 'Stripe checkout custom_text includes support email')
assert.ok(!/no fees added/i.test(ct?.submit?.message || ''), 'Stripe checkout custom_text does not say no fees added')

const mail = buildTicketEmail({
  ev: {
    id: '11111111-1111-1111-1111-111111111111',
    title: 'NYE Ball',
    event_date: '2026-12-31',
    start_time: '21:30',
    venue: 'Club Caribbean',
    venue_address: '12345 Woodward Ave, Detroit, MI',
    event_tz: 'America/Detroit',
  },
  seats: [{ seat_id: '22222222-2222-2222-2222-222222222222', status: 'paid', paid_cents: 2000, tier: { name: 'ADM' }, view_path: '/t/abc12345' }],
  name: 'Alex Morgan',
  now: new Date('2026-12-30T12:00:00Z'),
})

assert.ok(mail.html.includes('Club Caribbean'), 'receipt email HTML includes venue')
assert.ok(mail.html.includes('12345 Woodward Ave, Detroit, MI'), 'receipt email HTML includes venue address')
assert.ok(mail.html.includes('ADM'), 'receipt email HTML includes tier')
assert.ok(mail.html.includes(SUPPORT_EMAIL), 'receipt email HTML includes support contact')
assert.ok(mail.html.includes('https://highenergy.app/refunds'), 'receipt email HTML includes refund policy link')
assert.ok(mail.text.includes(SUPPORT_EMAIL), 'receipt email text includes support contact')
assert.ok(mail.text.includes('https://highenergy.app/refunds'), 'receipt email text includes refund policy link')
assert.ok(!/no fees added/i.test(mail.html), 'receipt email never says no fees added')

console.log('siteConfig.test.mjs: all passed')
