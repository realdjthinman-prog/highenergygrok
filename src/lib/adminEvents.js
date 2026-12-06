// Pure helpers for the admin "All events" tab, the lineup editor and the cancel/postpone reason. No React, no Supabase.

export const ADMIN_PAGE_SIZE = 25
export const ADMIN_FILTERS = [
  { value: 'all', label: 'All' },
  { value: 'live', label: 'Live' },
  { value: 'hidden', label: 'Hidden' },
  { value: 'discontinued', label: 'Discontinued' },
  { value: 'cancelled', label: 'Cancelled / postponed' },
  { value: 'removed', label: 'Removed' },
  { value: 'no_owner', label: 'No owner' },
]
export const LINEUP_ROLES = [
  { value: 'entertainer', label: 'Performer' },
  { value: 'host', label: 'Host' },
  { value: 'promoter', label: 'Promoter' },
  { value: 'sponsor', label: 'Sponsor' },
]
export const roleLabel = (r) => LINEUP_ROLES.find(x => x.value === r)?.label || r || ''

const pad = (n) => String(n).padStart(2, '0')
const validDay = (y, m, d) => {
  const t = new Date(Date.UTC(y, m - 1, d))
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d
}
// "2026-12-19" or "12/19/2026" (US order, as the app shows dates) -> "2026-12-19"; anything else -> null.
export function parseDay(s) {
  const v = String(s ?? '').trim()
  let m = v.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/)
  if (m) { const [y, mo, d] = [+m[1], +m[2], +m[3]]; return validDay(y, mo, d) ? `${y}-${pad(mo)}-${pad(d)}` : null }
  m = v.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/)
  if (m) { const [mo, d, y] = [+m[1], +m[2], +m[3]]; return validDay(y, mo, d) ? `${y}-${pad(mo)}-${pad(d)}` : null }
  return null
}
// The search box: a date searches by day, anything else searches title / venue / address.
export function adminSearchArgs(text, filter = 'all', page = 0, size = ADMIN_PAGE_SIZE) {
  const day = parseDay(text)
  const q = day ? null : (String(text ?? '').trim() || null)
  return { p_query: q, p_day: day, p_filter: filter || 'all', p_limit: size, p_offset: Math.max(0, page) * size }
}
export function pageInfo(total, page, size = ADMIN_PAGE_SIZE) {
  const pages = Math.max(1, Math.ceil((Number(total) || 0) / size))
  const p = Math.min(Math.max(0, page), pages - 1)
  const from = total ? p * size + 1 : 0
  const to = Math.min(total || 0, (p + 1) * size)
  return { page: p, pages, from, to, hasPrev: p > 0, hasNext: p < pages - 1, label: total ? `${from}–${to} of ${total}` : 'No events' }
}
// Admin badges next to the status badge.
export function visibilityBadges(ev) {
  const out = []
  if (ev?.is_hidden && !ev?.removed_at) out.push('Hidden')
  if (ev?.is_discontinued) out.push('Discontinued')
  if (!ev?.owner_id) out.push('No owner')
  return out
}
// Move one item in a list (lineup reorder). Out-of-range moves return the list unchanged.
export function moveItem(list, from, to) {
  if (from === to || from < 0 || to < 0 || from >= list.length || to >= list.length) return list.slice()
  const out = list.slice(); const [x] = out.splice(from, 1); out.splice(to, 0, x); return out
}
// Lineup rows grouped by role in display order (billing order, then name).
export function groupLineup(rows) {
  const by = new Map(LINEUP_ROLES.map(r => [r.value, []]))
  for (const r of rows || []) { if (!by.has(r.role)) by.set(r.role, []); by.get(r.role).push(r) }
  for (const list of by.values()) list.sort((a, b) => (a.billing_order ?? 1e9) - (b.billing_order ?? 1e9) || String(a.raw_name || a.name).localeCompare(String(b.raw_name || b.name)))
  return [...by.entries()].filter(([, l]) => l.length).map(([role, list]) => ({ role, label: roleLabel(role), list }))
}
