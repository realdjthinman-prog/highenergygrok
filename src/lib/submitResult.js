// What the app shows for each submit_flyer answer. Pure (node-tested); the card lives in components/SubmitResult.jsx.
import { formatTime } from './eventTime.js'
import { tierPriceText } from './tiers.js'

const LABEL = {
  event_date: 'Date', start_time: 'Starts', end_time: 'Ends', venue: 'Venue', venue_address: 'Address', ticket_pricing_tiers: 'Prices',
  status: 'Status', age_restriction: 'Age', ticket_url: 'Ticket link', dress_code: 'Dress code', promoter: 'Promoter', city: 'City',
  state: 'State', description: 'Description', entertainer: 'Entertainers', host: 'Hosts', sponsors: 'Sponsors', genre_tags: 'Genres', ig_tags: 'Instagram',
}

function show(field, v) {
  if (v == null || v === '') return '—'
  if (field === 'start_time' || field === 'end_time') return formatTime(String(v)) || String(v)
  if (field === 'ticket_pricing_tiers') return Array.isArray(v) ? v.map(t => `${t.name || t.label || 'Ticket'} ${tierPriceText(t)}`).join(', ') || '—' : String(v)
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

export const OPTION_LABEL = {
  replace_primary: 'Replace main flyer (update details)',
  replace_flyer: 'Replace that flyer with this one',
  add_promo: 'Add to promo flyers',
  new_event: 'It’s a different event: post it separately',
  cancel: 'Cancel',
  open: 'Open the event',
  reread: 'Re-read this flyer',
}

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
      choices: (res.options || []).filter(o => o === 'replace_primary' || o === 'replace_flyer').map(v => ({ value: v, label: OPTION_LABEL[v] })) }
  }
  if (a === 'nothing_new') return { tone: 'info', title: 'Nothing new', body: `${where} already has everything on this flyer, so nothing was added.`,
    links: ['open'], choices: (res.options || []).includes('add_promo') ? [{ value: 'add_promo', label: 'Add it to the promo flyers anyway' }] : [] }
  if (a === 'ask') {
    const title = { material: 'This flyer changes the details', higher_quality: 'Higher-quality version', updated_version: 'Updated version of a flyer', near_date: 'Same flyer, a day apart' }[res.kind] || 'Choose what to do'
    const body = res.kind === 'higher_quality' ? 'This looks like a higher-quality version. Replace?' : (res.message || '')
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
