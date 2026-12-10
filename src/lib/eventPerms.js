// Who may edit an event, as far as the UI is concerned: its owner or an admin (app_admins).
// This only decides whether to SHOW the Edit / cover controls. The database enforces it for real: edit_event,
// set_event_primary_media, update_event and the media RPCs all call he_can_manage(event), so a forged request from anyone
// else is refused (supabase/tests/event_edit_test.sql).
// `owned` = the Set of the signed-in user's event ids (useOwnedIds, src/lib/ownedEvents.js): events.owner_id is private, so feed rows
// don't carry it. A row that does carry it (the My events screen) is judged by it.
export function isOwnEvent(ev, userId, owned) {
  if (!ev || !userId) return false
  if (ev.owner_id) return ev.owner_id === userId
  return !!(owned && ev.id && owned.has(ev.id))
}

export function canManageEvent(ev, { userId = null, isAdmin = false, owned = null } = {}) {
  if (!ev || ev.removed_at || ev.status === 'removed') return false
  if (isAdmin === true) return true
  return isOwnEvent(ev, userId, owned)
}
