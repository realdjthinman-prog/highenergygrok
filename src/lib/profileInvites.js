// Personal profile invites: pure helpers (copy, code check, links). No React, no Supabase, so node tests can import it.
// Database: supabase/migrations/20270125000000_profile_invites.sql.

export const INVITE_CODE_RE = /^[0-9A-Za-z]{8,16}$/
export const isInviteCode = (c) => INVITE_CODE_RE.test(String(c || ''))
export const invitePath = (code) => '/i/' + encodeURIComponent(String(code || ''))

const CODE_KEY = 'he_profile_invite_code'
// The /i/<code> a visitor opened, kept for this browser tab so the welcome can greet them after sign-in lands elsewhere.
export function rememberInviteCode(code, store = typeof window !== 'undefined' ? window.sessionStorage : null) {
  try { if (isInviteCode(code)) store?.setItem(CODE_KEY, code) } catch { /* private mode */ }
}
export function rememberedInviteCode(store = typeof window !== 'undefined' ? window.sessionStorage : null) {
  try { const c = store?.getItem(CODE_KEY); return isInviteCode(c) ? c : null } catch { return null }
}
export function forgetInviteCode(store = typeof window !== 'undefined' ? window.sessionStorage : null) {
  try { store?.removeItem(CODE_KEY) } catch { /* private mode */ }
}

const clean = (v) => String(v ?? '').replace(/\s+/g, ' ').trim()

// "Hi Aaliyah" / "Hi there" when no name
export const inviteGreeting = (invite) => 'Hi ' + (clean(invite?.display_name) || 'there')
// "Thinman invites you to claim your profile"
export const inviteLine = (invite) => (clean(invite?.inviter_name) || 'Thinman') + ' invites you to claim your profile'

// The coupled free ticket, only when the invite has one.
export function inviteTicket(invite) {
  if (!invite || !invite.has_free_ticket) return null
  const t = invite.free_ticket || {}
  return {
    title: clean(t.event_title || invite.event_title),
    venue: clean(t.event_venue || invite.event_venue),
    date: t.event_date || invite.event_date || null,
    path: typeof t.path === 'string' && /^\/p\/[0-9A-Za-z]{32}$/.test(t.path) ? t.path : null,
    open: t.open !== false,
    claimedByMe: !!t.claimed_by_me,
  }
}
export function ticketTeaser(invite) {
  const t = inviteTicket(invite)
  if (!t) return ''
  return 'You also have a free ticket waiting' + (t.title ? ' for ' + t.title : '') + (t.venue ? ' at ' + t.venue : '')
}

// Link preview card text for /i/<code>. Never includes a phone number (the preview RPC never returns one).
export function invitePreviewCard(preview, code) {
  if (!preview || typeof preview !== 'object') return null
  const name = clean(preview.display_name)
  const inviter = clean(preview.inviter_name) || 'Thinman'
  const title = (name ? 'Hi ' + name + ' · ' : '') + inviter + ' invited you to High Energy'
  const t = inviteTicket(preview)
  const description = inviter + ' invites you to claim your profile' + (preview.vip_badge ? ' and your VIP badge' : '')
    + (t ? '. A free ticket is waiting' + (t.title ? ' for ' + t.title : '') + (t.venue ? ' at ' + t.venue : '') : '') + '.'
  return { title, description, path: invitePath(code), open: invitePath(code) + '?app=1' }
}

// Which welcome to show a signed-in person: the invited one while their invite is unclaimed.
export const invitePending = (invite) => !!invite && !invite.claimed
