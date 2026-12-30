// Post-event attendee recap prompt helper (mechanism only; sending is gated behind POST_EVENT_PROMPT_ENABLED).
import { eventStatus } from './eventTime.js'

export const POST_EVENT_PROMPT_WINDOW_MIN_HOURS = 12
export const POST_EVENT_PROMPT_WINDOW_MAX_HOURS = 72

export function postEventPromptEnabled(env = {}) {
  const v = String(env?.POST_EVENT_PROMPT_ENABLED || '').trim().toLowerCase()
  return v === '1' || v === 'true' || v === 'yes'
}

// Returns true when an event has ended and is within the post-event recap prompt window (or eligible for in-app prompt).
export function isEligibleForRecapPrompt(ev, now = new Date()) {
  if (!ev?.id) return false
  if (ev.status === 'cancelled' || ev.status === 'postponed') return false
  if (ev.ended === true) return true
  return eventStatus(ev, now) === 'past'
}

// For scheduled email batches (when enabled): only prompt attendees 12h–72h after the event ended.
export function inEmailPromptWindow(ev, now = new Date()) {
  if (!isEligibleForRecapPrompt(ev, now)) return false
  const endIso = ev.ends_at || ev.starts_at || ev.event_date
  if (!endIso) return false
  const t = new Date(endIso).getTime()
  if (!Number.isFinite(t)) return false
  const hoursAgo = (now.getTime() - t) / 3600000
  return hoursAgo >= POST_EVENT_PROMPT_WINDOW_MIN_HOURS && hoursAgo <= POST_EVENT_PROMPT_WINDOW_MAX_HOURS
}

export function recapPromptPath(eventId) {
  return `/events/${encodeURIComponent(String(eventId || ''))}/recap`
}
