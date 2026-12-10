// Admin "Hide" and "Archive" (new features of the new site). Pure helpers (no React, no Supabase), node-tested.
//
//   Hidden   = events.is_hidden.        Gone from every public surface, including a direct link and the link preview.
//                                       The event's owner and the admins still see it, with a "Hidden" badge.
//                                       The database enforces it (read policy on events, 20261227000000_admin_hide_archive.sql).
//   Archived = events.is_discontinued.  Off the public listings, search, calendar and sitemap, and noindex, but the page stays
//                                       reachable by direct link: it is kept for the record.
// Both are set only by admins, through admin_set_event_visibility() (admin_event_tools migration), which checks
// he_require_admin() in the database and writes admin_audit_log. The buttons below only decide what to SHOW.

import { isOwnEvent } from './eventPerms.js'

export const isHidden = (ev) => ev?.is_hidden === true && !ev?.removed_at
export const isArchived = (ev) => ev?.is_discontinued === true

// Badges on the event card. `viewer` = { userId, isAdmin }.
//   Hidden:   only the owner and the admins (the public cannot load a hidden event at all).
//   Archived: anyone who opens the link, so visitors who kept the link know it is no longer listed.
export function visibilityBadgesFor(ev, { userId = null, isAdmin = false, owned = null } = {}) {
  const owner = isOwnEvent(ev, userId, owned)
  const insider = isAdmin || owner
  const out = []
  if (insider && isHidden(ev)) out.push({ key: 'hidden', label: 'Hidden', note: 'Hidden by an admin. Only the owner and the admins can see this event.' })
  if (isArchived(ev)) out.push({ key: 'archived', label: 'Archived', note: insider ? 'Archived. It is off the public listings but its link still works.' : 'This event has been archived.' })
  return out
}

// The admin-only buttons in the Edit sheet's Status section. Each is a toggle with its own undo.
// -> [{ key, label, hint, args, confirm }]  args = what admin_set_event_visibility gets besides p_event_id.
export function adminVisibilityActions(ev) {
  if (!ev || ev.removed_at) return []
  const hidden = ev.is_hidden === true
  const archived = ev.is_discontinued === true
  return [
    {
      key: 'hidden', on: hidden, label: hidden ? 'Unhide' : 'Hide',
      hint: hidden ? 'Hidden: only the owner and admins can see it.' : 'Take it off every public page, including its link.',
      args: { p_hidden: !hidden, p_discontinued: null },
    },
    {
      key: 'archived', on: archived, label: archived ? 'Unarchive' : 'Archive',
      hint: archived ? 'Archived: off the public listings; its link still works.' : 'Take it off the public listings but keep it for the record.',
      args: { p_hidden: null, p_discontinued: !archived },
    },
  ]
}

// The event row after a successful admin_set_event_visibility (it returns {is_hidden, is_discontinued, hidden_reason}).
export function applyVisibility(ev, res) {
  if (!res || typeof res !== 'object') return ev
  const next = { ...ev }
  if ('is_hidden' in res) next.is_hidden = res.is_hidden === true
  if ('is_discontinued' in res) next.is_discontinued = res.is_discontinued === true
  if ('hidden_reason' in res) next.hidden_reason = res.hidden_reason
  return next
}

// Status summary line of the Edit form's Status section: "On", "Postponed", "Cancelled", plus " · Hidden" / " · Archived".
export function statusSummaryWithVisibility(base, ev) {
  return [base, isHidden(ev) ? 'Hidden' : null, isArchived(ev) ? 'Archived' : null].filter(Boolean).join(' · ')
}
