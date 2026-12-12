// What the app shows for each submit_flyer answer. Pure (node-tested); the card lives in components/SubmitResult.jsx.
import { formatTime } from './eventTime.js'
import { formatTier } from './tiers.js'

const LABEL = {
  event_date: 'Date', start_time: 'Starts', end_time: 'Ends', venue: 'Venue', venue_address: 'Address', ticket_pricing_tiers: 'Prices',
  status: 'Status', age_restriction: 'Age', ticket_url: 'Ticket link', dress_code: 'Dress code', promoter: 'Promoter', city: 'City',
  state: 'State', description: 'Description', entertainer: 'Entertainers', host: 'Hosts', sponsors: 'Sponsors', genre_tags: 'Genres', ig_tags: 'Instagram',
}

function show(field, v) {
  if (v == null || v === '') return '—'
  if (field === 'start_time' || field === 'end_time') return formatTime(String(v)) || String(v)
  if (field === 'ticket_pricing_tiers') return Array.isArray(v) ? v.map(formatTier).join(', ') || '—' : String(v)
  if (field === 'status') return { active: 'On', cancelled: 'Cancelled', postponed: 'Postponed' }[v] || String(v)
  if (field === 'event_date') return new Date(String(v).slice(0, 10) + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })
  return String(v)
}

// -> [{field, label, before, after, kind: 'change' | 'add'}]
export function diffRows(diff) {
  const rows = []
  for (const d of diff?.material || []) rows.push({ field: d.field, label: LABEL[d.field] || d.field, before: show(d.field, d.before), after: show(d.field, d.after), kind: 'change' })
  for (const d of diff?.additive || []) {
    if (Array.isArray(d.add)) rows.push({ field: d.field, label: LABEL[d.field] || d.field, before: '', after: '+ ' + d.add.join(', '), kind: 'add' })
    else rows.push({ field: d.field, label: LABEL[d.field] || d.field, before: show(d.field, d.before), after: show(d.field, d.after), kind: 'add' })
  }
  return rows
}

// ───────────── one flyer per entertainer ─────────────
// A promoter often posts one flyer per act for the SAME night: same template, same venue, a different artist (and maybe a
// different set time). Those are not duplicates and must not replace each other. A flyer is "another flyer for this event" when
// its diff shows the same night and venue (no date / venue / status change) but a different or extra person, or another time.
const SAME_NIGHT_BREAKERS = new Set(['event_date', 'venue', 'venue_address', 'status'])
const PERSON_FIELDS = new Set(['entertainer', 'host'])
const TIME_FIELDS = new Set(['start_time', 'end_time'])

// -> { sibling: boolean, what: string[] } ; what = plain labels of what this flyer shows differently (e.g. ['Entertainers', 'Starts'])
export function siblingFlyer(diff) {
  const material = Array.isArray(diff?.material) ? diff.material : []
  const additive = Array.isArray(diff?.additive) ? diff.additive : []
  if (material.some(d => SAME_NIGHT_BREAKERS.has(d.field))) return { sibling: false, what: [] }
  const people = additive.filter(d => PERSON_FIELDS.has(d.field) && Array.isArray(d.add) && d.add.length)
  const times = [...material, ...additive].filter(d => TIME_FIELDS.has(d.field))
  const what = [...new Set([...people, ...times].map(d => LABEL[d.field] || d.field))]
  return { sibling: what.length > 0, what }
}

export const OPTION_LABEL = {
  replace_primary: 'Replace main flyer (update details)',
  replace_flyer: 'Replace that flyer with this one',
  add_promo: 'Add to promo flyers',
  add_sibling: 'Add as another flyer for this event',
  new_event: 'It’s a different event: post it separately',
  cancel: 'Cancel',
  reactivate: 'It’s the same event: bring it back and add this flyer',
  open: 'Open the event',
  reread: 'Re-read this flyer',
}

// ───────────── a match that is not showing: cancelled / postponed / hidden / archived ─────────────
// submit_flyer answers {action:'ask', kind:'inactive', inactive:['cancelled'|'postponed'|'hidden'|'archived', ...], can_reactivate, same_flyer, options}.
// Only the owner (cancelled / postponed) or an admin (anything) is offered "reactivate"; everyone else can post a new event or cancel.
const INACTIVE_WORD = { cancelled: 'cancelled', postponed: 'postponed', hidden: 'hidden', archived: 'archived' }
export function inactiveWords(list) {
  const w = (Array.isArray(list) ? list : []).map(x => INACTIVE_WORD[x]).filter(Boolean)
  if (w.length <= 1) return w[0] || ''
  return `${w.slice(0, -1).join(', ')} and ${w[w.length - 1]}`
}
export function describeInactive(res) {
  const ev = res?.event || {}
  const reasons = Array.isArray(res?.inactive) ? res.inactive : []
  const state = inactiveWords(reasons)
  const can = res?.can_reactivate === true
  const sameFlyer = res?.same_flyer === true
  const adminOnly = reasons.includes('hidden') || reasons.includes('archived')
  // The event the flyer matched: named when we may show it ("hidden" events are withheld from people who can't manage them).
  let body = ev.title
    ? `“${ev.title}” is already on the site, but it is ${state || 'not showing'} right now.`
    : `This flyer matches an event that is already on the site, but it is ${state || 'not showing'} right now.`
  if (can) body += sameFlyer ? ' Bring it back to add this flyer to it.' : ' Bring it back and this flyer is added to it, or post this flyer as a new event.'
  else body += adminOnly ? ' Only an admin can bring it back.' : ' Only its owner or an admin can bring it back.'
  if (sameFlyer) body += ' This exact flyer is already on it, so it can’t be posted again as a separate event.'
  return { tone: 'ask', title: 'This event isn’t showing right now', body,
    choices: (res?.options || []).filter(o => o !== 'cancel').map(v => ({ value: v, label: v === 'new_event' ? OPTION_LABEL.new_event : OPTION_LABEL[v] || v })),
    preselect: null, // never preselected: bringing an event back is a real change, so the submitter picks
    cancel: true, links: ev.title ? ['open'] : [] }
}

// What to tell the submitter after reactivate_event succeeded (the flyer is then submitted again, so it goes through the normal flow).
export const reactivatedText = (title) => title ? `Brought back “${title}”.` : 'Event brought back.'

// -> { tone, title, body, choices?: [{value, label}], preselect?, primary?: {label, action}, links: [...] }
export function describeResult(res) {
  const a = res?.action
  const ev = res?.event || {}
  const where = ev.title ? `“${ev.title}”` : 'the event'
  if (a === 'created') return { tone: 'ok', title: 'Posted', body: '', navigate: true }
  if (a === 'added_promo') return { tone: 'ok', title: 'Added to promo flyers', body: `New details were merged into ${where}.`, toast: true, undo: !!res.undo, navigate: true }
  if (a === 'replaced' || a === 'replaced_flyer') return { tone: 'ok', title: 'Flyer replaced', body: res.message || '', toast: true, navigate: true }
  if (a === 'pending') return { tone: 'info', title: 'Sent for approval', body: `${where} belongs to someone else. They'll see your flyer and the changes it brings, and decide.`, links: ['open'] }
  if (a === 'duplicate') {
    const q = res.quality === 'higher' ? ' Your copy is sharper; the owner can swap it in.' : ''
    return { tone: 'info', title: 'Already posted', body: `This flyer is already on ${where}. Nothing was added.${q}`,
      links: (res.options || ['open']).filter(o => o !== 'replace_primary' && o !== 'replace_flyer'),
      choices: [
        ...(res.options || []).filter(o => o === 'replace_primary' || o === 'replace_flyer').map(v => ({ value: v, label: OPTION_LABEL[v] })),
        // a look-alike (the same picture within the dHash threshold, not the same file) can be another act's flyer on the same
        // template: never a dead end. The exact same file (distance 0) has nothing to add.
        ...(Number(res.flyer?.distance) > 0 ? [{ value: 'add_promo', label: 'It’s a different flyer: add it as another flyer for this event' }] : []),
      ] }
  }
  if (a === 'nothing_new') return { tone: 'info', title: 'Nothing new', body: `${where} already has everything on this flyer, so nothing was added.`,
    links: ['open'], choices: (res.options || []).includes('add_promo') ? [{ value: 'add_promo', label: 'Add it to the promo flyers anyway' }] : [] }
  if (a === 'ask' && res.kind === 'inactive') return describeInactive(res)
  if (a === 'ask') {
    const title = { material: 'This flyer changes the details', higher_quality: 'Higher-quality version', updated_version: 'Updated version of a flyer', near_date: 'Same flyer, a day apart' }[res.kind] || 'Choose what to do'
    const body = res.kind === 'higher_quality' ? 'This looks like a higher-quality version. Replace?' : (res.message || '')
    const sib = (res.kind === 'material' || res.kind === 'updated_version') && (res.options || []).includes('add_promo') ? siblingFlyer(res.diff) : { sibling: false }
    if (sib.sibling) {
      // Same night, same venue, a different act or time: most likely one flyer per entertainer. Adding it is the safe default;
      // replacing stays one tap away for a real re-issue of the same flyer.
      const options = (res.options || []).filter(o => o !== 'cancel')
      const ordered = ['add_promo', ...options.filter(o => o !== 'add_promo')]
      return { tone: 'ask', sibling: true, title: 'Another flyer for this event?',
        body: `Same night and venue, but this flyer shows a different ${sib.what.join(' / ').toLowerCase()}. If it is one of several flyers for ${where} (one per entertainer, say), add it.`,
        choices: ordered.map(v => ({ value: v, label: v === 'add_promo' ? OPTION_LABEL.add_sibling : OPTION_LABEL[v] || v })),
        preselect: 'add_promo', cancel: true, links: ['open'] }
    }
    return { tone: 'ask', title, body, choices: (res.options || []).filter(o => o !== 'cancel').map(v => ({ value: v, label: OPTION_LABEL[v] || v })),
      preselect: res.preselect || null, cancel: true, links: ['open'] }
  }
  return { tone: 'error', title: 'Something went wrong', body: res?.message || '' }
}

// files to give back (discard_uploads) when the answer means nothing was saved
export const discardsUpload = (res) => ['duplicate', 'nothing_new'].includes(res?.action)

// /create?event=<id>: what to do with the new flyer for that event. 'auto' lets submit_flyer decide (it still finds
// exact duplicates and asks about changes); the others go straight to that action.
export const TARGET_CHOICES = [
  { value: 'auto', label: 'Let the app decide (recommended)' },
  { value: 'add_promo', label: 'Add to the promo flyers' },
  { value: 'replace_primary', label: 'Replace the main flyer' },
]
export function targetChoice(mode, eventId) {
  if (!eventId || !mode || mode === 'auto') return null
  return TARGET_CHOICES.some(c => c.value === mode) ? { action: mode, event_id: eventId } : null
}
