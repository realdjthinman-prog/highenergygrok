import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import * as I from './profileInvites.js'
import { normalizePhone } from './phoneNumber.js'

assert.ok(I.isInviteCode('Ab3dE6gH9j'))
assert.ok(!I.isInviteCode('short'))
assert.ok(!I.isInviteCode('../../etc'))
assert.equal(I.invitePath('Ab3dE6gH9j'), '/i/Ab3dE6gH9j')

for (const [raw, want] of [['(313) 555-0101', '+13135550101'], ['313-555-0101', '+13135550101'], ['1 313 555 0101', '+13135550101'], ['+1 313 555 0101', '+13135550101']]) {
  assert.equal(normalizePhone(raw).e164, want, raw)
}

assert.equal(I.inviteGreeting({ display_name: 'Aaliyah' }), 'Hi Aaliyah')
assert.equal(I.inviteLine({ inviter_name: 'Thinman' }), 'Thinman invites you to claim your profile')
assert.equal(I.inviteLine({}), 'Thinman invites you to claim your profile')
assert.equal(I.invitePending({ claimed: false }), true)
assert.equal(I.invitePending({ claimed: true }), false)
assert.equal(I.invitePending(null), false)

const nye = { display_name: 'Aaliyah', inviter_name: 'Thinman', vip_badge: true, has_free_ticket: true,
  free_ticket: { event_title: "NEW YEAR'S EVE BALL", event_venue: 'CLUB CARIBBEAN', path: '/p/' + 'a'.repeat(32), open: true } }
assert.equal(I.ticketTeaser(nye), "You also have a free ticket waiting for NEW YEAR'S EVE BALL at CLUB CARIBBEAN")
assert.equal(I.inviteTicket(nye).path, '/p/' + 'a'.repeat(32))
assert.equal(I.inviteTicket({ ...nye, free_ticket: { ...nye.free_ticket, path: 'https://evil' } }).path, null)
assert.equal(I.ticketTeaser({ display_name: 'Marcus', has_free_ticket: false }), '')
const prev = { display_name: 'Aaliyah', inviter_name: 'Thinman', vip_badge: true, has_free_ticket: true, event_title: "NEW YEAR'S EVE BALL", event_venue: 'CLUB CARIBBEAN' }
assert.match(I.ticketTeaser(prev), /CLUB CARIBBEAN/)

const card = I.invitePreviewCard(prev, 'Ab3dE6gH9j')
assert.equal(card.title, 'Hi Aaliyah · Thinman invited you to High Energy')
assert.match(card.description, /VIP badge/)
assert.match(card.description, /free ticket is waiting for NEW YEAR'S EVE BALL at CLUB CARIBBEAN/)
assert.equal(card.path, '/i/Ab3dE6gH9j')
assert.ok(!JSON.stringify(card).includes('3135'))
assert.equal(I.invitePreviewCard(null, 'x'), null)

const mem = new Map(); const store = { getItem: k => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v), removeItem: k => mem.delete(k) }
I.rememberInviteCode('bad code', store); assert.equal(I.rememberedInviteCode(store), null)
I.rememberInviteCode('Ab3dE6gH9j', store); assert.equal(I.rememberedInviteCode(store), 'Ab3dE6gH9j')
I.forgetInviteCode(store); assert.equal(I.rememberedInviteCode(store), null)

const app = readFileSync(new URL('../App.jsx', import.meta.url), 'utf8')
assert.match(app, /path="\/i\/:code" element={<InviteLanding \/>}/)
assert.ok(app.indexOf('path="/i/:code"') < app.indexOf('path="/:kindSeg/:slug"'))
assert.match(readFileSync(new URL('../pages/Profile.jsx', import.meta.url), 'utf8'), /p\.vip_badge && <div className="mt-2"><VipBadge \/><\/div>/)
assert.match(readFileSync(new URL('../components/profile/ProfileGate.jsx', import.meta.url), 'utf8'), /<InviteClaimStep/)
const ui = readFileSync(new URL('../components/profile/InviteWelcome.jsx', import.meta.url), 'utf8')
assert.match(ui, /prefers-reduced-motion/)
assert.match(ui, /Claim my profile/)
assert.match(ui, /invite-claim-ticket/)
assert.match(readFileSync(new URL('../../middleware.js', import.meta.url), 'utf8'), /profileInvitePage\(c, url\.origin\)/)
assert.match(readFileSync(new URL('../pages/InviteLanding.jsx', import.meta.url), 'utf8'), /Claim with your phone number/)

const sql = readFileSync(new URL('../../supabase/migrations/20270125000000_profile_invites.sql', import.meta.url), 'utf8')
const preview = sql.slice(sql.indexOf('function public.get_profile_invite_preview'), sql.indexOf('function public.get_my_pending_invite'))
assert.ok(!/phone/.test(preview.replace(/--.*$/gm, '')), 'preview leaks phone')
assert.match(sql, /revoke all on public\.profile_invites from public, anon, authenticated/)
assert.match(sql, /ph := public\.he_my_phone\(\)/)
assert.equal(sql, readFileSync(new URL('../../supabase/deploy/profile-invites/profile_invites.sql', import.meta.url), 'utf8'))

// SMS link previews (user, 2026-12-19: "No share preview on ticket and invite and vip text message"):
// chat preview pages for /i/, /p/ and /claim/ carry no script redirect, and the invite text ends with the bare link on its own line.
{
  const mw = readFileSync(new URL('../../middleware.js', import.meta.url), 'utf8')
  for (const fn of ['profileInvitePage', 'passPage', 'passTokenPage', 'ticketClaimPage', 'invitePage']) {
    const start = mw.indexOf('export async function ' + fn + '(')
    assert.ok(start > 0, fn)
    const body = mw.slice(start, mw.indexOf('\n}', start))
    assert.match(body, /redirect: false, videoUrl: await previewVideo\(/, fn + ': preview page has no script redirect and a resolved (compact / size-guarded) og:video')
  }
  const asrc = readFileSync(new URL('./adminInvites.js', import.meta.url), 'utf8')
  const fnSrc = asrc.slice(asrc.indexOf('export const inviteUrl'), asrc.indexOf('// Phone-specific Messages link'))
  const inviteMessage = new Function('INVITE_ORIGIN', fnSrc.replace(/export /g, '') + '; return inviteMessage')('https://highenergy.app')
  const m1 = inviteMessage({ display_name: 'Aaliyah', code: 'Ab3dE6gH9j', vip_badge: true, phone_e164: '+13135550101' })
  assert.equal(m1, 'Hey Aaliyah, Thinman invited you to claim your VIP profile on High Energy\nhttps://highenergy.app/i/Ab3dE6gH9j')
  const m2 = inviteMessage({ display_name: 'Aaliyah', code: 'Ab3dE6gH9j', vip_badge: false, free_event_id: 'x' }, "New Year's Eve Ball")
  assert.ok(m2.endsWith("\nhttps://highenergy.app/i/Ab3dE6gH9j"), 'free-ticket invite: link last, nothing after it')
  assert.match(m2, /free ticket for New Year's Eve Ball is waiting too\.\n/)
  const ui = readFileSync(new URL('../pages/AdminInvites.jsx', import.meta.url), 'utf8')
  assert.doesNotMatch(ui, /navigator\.share\(/, 'Text / Share opens Messages directly (sms:), not the share sheet')
  assert.match(ui, /window\.location\.href = smsToHref\(inv\.phone_e164, msg\)/)
}
console.log('profileInvites tests passed')
