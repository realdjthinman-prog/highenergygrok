// Creator flow polish: the "you're approved" card, the first-event checklist and the per-event stats line on /me/events.
// Pure helpers (tested in creatorPolish.test.mjs). The screens that use them: Profile, CreateGate, MyEvents.

// The notification the database writes when an admin reviews an access request (admin_review_role_request).
export const APPROVAL_KIND = 'role_request_reviewed'

/** 'approved' | 'declined' | null for one notification row. Declined titles all say "not approved". */
export function approvalTone(note) {
  if (!note || note.kind !== APPROVAL_KIND) return null
  const t = String(note.title || '')
  return /not approved/i.test(t) ? 'declined' : 'approved'
}

/** The newest unread review note (approved first would hide a later decision, so: just the newest). null when there is none. */
export function pickApprovalNote(rows) {
  const list = (Array.isArray(rows) ? rows : []).filter((n) => n && n.kind === APPROVAL_KIND && !n.read_at)
  list.sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')))
  return list[0] || null
}

/** Copy and call to action for the card. canCreate = the account can post right now (my_access().can_create). */
export function approvalCard(note, { canCreate = false } = {}) {
  const tone = approvalTone(note)
  if (!tone) return null
  if (tone === 'declined') return { tone, heading: 'Update on your request', body: note.title, cta: { label: 'See what to do next', to: '/create' } }
  return {
    tone, heading: canCreate ? "You're approved" : 'Request reviewed', body: note.title,
    cta: canCreate ? { label: 'Post your first event', to: '/create' } : { label: 'Open Profile', to: '/profile' },
  }
}

// ---- Profile "Posting access" row ----------------------------------------------------------------------------------------
/** A verified DJ (role dj) who cannot post events yet: a DJ page does not unlock posting, so say that instead of a bare "Request". */
export function isDjOnly(roles) {
  const r = Array.isArray(roles) ? roles : []
  return r.includes('dj') && !r.includes('promoter') && !r.includes('venue')
}
export function postingRow({ roles, canCreate, pending, denied }) {
  if (canCreate) return null
  const link = pending ? 'Pending' : denied ? 'Request again' : 'Request'
  if (isDjOnly(roles)) return { title: 'Throwing your own party?', hint: 'Your DJ page is verified. Posting events is a separate access: ask for promoter or venue.', link }
  return { title: 'Posting access', hint: null, link }
}

// ---- first-event checklist -------------------------------------------------------------------------------------------------
export const STARTER_KEY = 'he_creator_starter_dismissed'
const live = (ev) => ev && ev.status !== 'removed' && !ev.removed_at
const has = (v) => (Array.isArray(v) ? v.length > 0 : !!v)

/** Which of the four steps are done, from the creator's real events (my_events() rows) and event-stats answers (by event id). */
export function starterSteps(events, stats = {}) {
  const mine = (Array.isArray(events) ? events : []).filter(live)
  const st = Object.values(stats || {})
  const steps = [
    { id: 'post', label: 'Post your first event', done: mine.length > 0, to: '/create' },
    { id: 'categories', label: 'Set event categories & genres', done: mine.some((e) => has(e.genres) || has(e.occasions) || has(e.themes)), hint: 'Open an event, then Edit, then Details.' },
    { id: 'booking', label: 'Turn on Free RSVP or add a ticket link', done: mine.some((e) => e.rsvp_enabled === true || e.sell_tickets === true || has(e.ticket_url)), hint: 'Edit, then Tickets.' },
    { id: 'door', label: 'Open your door link or share pass links', done: st.some((s) => s && (s.door === true || (s.passes || 0) > 0)), hint: 'Edit, then Guests (door link) or Pass links.' },
  ]
  return { steps, done: steps.filter((s) => s.done).length, total: steps.length, complete: steps.every((s) => s.done) }
}

/** Show the checklist? Creators only (admins too while they have one event or none), not dismissed, not finished. */
export function showStarter({ canCreate, isAdmin, eventCount, dismissed, complete }) {
  if (!canCreate || dismissed || complete) return false
  return !isAdmin || eventCount <= 1
}

export function readDismissed(store) { try { return store?.getItem(STARTER_KEY) === '1' } catch { return false } }
export function writeDismissed(store) { try { store?.setItem(STARTER_KEY, '1') } catch { /* private mode */ } }

// ---- stats line ----------------------------------------------------------------------------------------------------------------
/** The chips for one event row: guests (RSVPs or tickets), checked in, pass claims. [] when there is nothing to show or the numbers are unavailable. */
export function statChips(stat, ev = {}) {
  if (!stat) return []
  const out = []
  if (stat.guests > 0) out.push({ id: 'guests', n: stat.guests, label: ev.sell_tickets ? (stat.guests === 1 ? 'ticket' : 'tickets') : (stat.guests === 1 ? 'RSVP' : 'RSVPs') })
  if (stat.checked_in > 0) out.push({ id: 'in', n: stat.checked_in, label: 'checked in' })
  if (stat.pass_claims > 0) out.push({ id: 'claims', n: stat.pass_claims, label: stat.pass_claims === 1 ? 'pass claim' : 'pass claims' })
  return out
}

/** The events worth asking about: live, taking RSVPs or sales, newest first, at most 25 (the API's limit). */
export function statIds(events) {
  return (Array.isArray(events) ? events : []).filter((e) => live(e) && (e.rsvp_enabled === true || e.sell_tickets === true)).slice(0, 25).map((e) => e.id)
}
