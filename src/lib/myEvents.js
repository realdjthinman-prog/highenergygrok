import { formInstants } from './tz.js'

// Fields the owner can edit on My events. Must stay a subset of he_editable_columns() in 20261209000000_auth_ownership.sql.
export const EDIT_FIELDS = [
  { key: 'title', label: 'Title' },
  { key: 'event_date', label: 'Date', type: 'date' },
  { key: 'start_time', label: 'Starts', type: 'time' },
  { key: 'end_time', label: 'Ends', type: 'time' },
  { key: 'venue', label: 'Venue' },
  { key: 'venue_address', label: 'Address' },
  { key: 'city', label: 'City' },
  { key: 'state', label: 'State' },
  { key: 'ticket_url', label: 'Ticket link', type: 'url' },
  { key: 'promoter', label: 'Promoter' },
  { key: 'age_restriction', label: 'Age' },
  { key: 'dress_code', label: 'Dress code' },
  { key: 'category', label: 'Category' },
  { key: 'description', label: 'Description', type: 'textarea' },
]
export const STATUS_CHOICES = [
  { value: 'active', label: 'On' },
  { value: 'postponed', label: 'Postponed' },
  { value: 'cancelled', label: 'Cancelled' },
]

const norm = (v) => (v === undefined || v === null || String(v).trim() === '' ? null : String(v).trim())
const dayOf = (v) => (norm(v) ? String(v).slice(0, 10) : null) // live event_date is a midnight-UTC timestamptz
const timeOf = (v) => (norm(v) ? String(v).slice(0, 5) : null) // db 'HH:MM:SS' vs input 'HH:MM'

export function formFromEvent(ev) {
  const f = {}
  for (const { key, type } of EDIT_FIELDS) f[key] = type === 'time' ? timeOf(ev?.[key]) || '' : type === 'date' ? dayOf(ev?.[key]) || '' : ev?.[key] ?? ''
  f.status = ['active', 'postponed', 'cancelled'].includes(ev?.status) ? ev.status : 'active'
  return f
}

// -> only the changed fields, '' -> null; recomputes starts_at / ends_at when the date or times change.
export function editPatch(ev, form) {
  const patch = {}
  for (const { key, type } of EDIT_FIELDS) {
    const conv = type === 'time' ? timeOf : type === 'date' ? dayOf : norm
    const before = conv(ev?.[key]), after = conv(form[key])
    if (before !== after) patch[key] = after
  }
  if (key_changed(patch, 'title') && !patch.title) delete patch.title // a title can't be blanked
  if ((form.status || 'active') !== (ev?.status || 'active')) patch.status = form.status
  if ('event_date' in patch || 'start_time' in patch || 'end_time' in patch) {
    const date = patch.event_date ?? dayOf(ev?.event_date)
    if (!date) delete patch.event_date
    else {
      const { startsAt, endsAt } = formInstants(date, form.start_time, form.end_time, ev?.event_tz || 'America/Detroit')
      patch.starts_at = startsAt; patch.ends_at = endsAt
    }
  }
  return patch
}
function key_changed(p, k) { return Object.prototype.hasOwnProperty.call(p, k) }

export function ownerState(ev) {
  if (ev?.removed_at || ev?.status === 'removed') return 'removed'
  return ev?.status === 'cancelled' || ev?.status === 'postponed' ? ev.status : 'live'
}
