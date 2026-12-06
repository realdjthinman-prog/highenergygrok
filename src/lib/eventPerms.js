// Who may edit an event, as far as the UI is concerned: its owner (events.owner_id) or an admin (app_admins).
// This only decides whether to SHOW the Edit / cover controls. The database enforces it for real: edit_event,
// set_event_primary_media, update_event and the media RPCs all call he_can_manage(event), so a forged request from anyone
// else is refused (supabase/tests/event_edit_test.sql).
export function canManageEvent(ev, { userId = null, isAdmin = false } = {}) {
  if (!ev || ev.removed_at || ev.status === 'removed') return false
  if (isAdmin === true) return true
  return !!userId && !!ev.owner_id && ev.owner_id === userId
}
