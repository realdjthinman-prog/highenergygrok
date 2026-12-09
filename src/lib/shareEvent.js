import { shareLink } from './share'

// Share the event page (an "event reminder"): used by the share icon on free seats and on pay-at-the-door reservations.
// Returns what shareLink returns: 'shared' | 'copied' | 'cancelled'.
export function shareEventLink(ev) {
  const origin = typeof window !== 'undefined' ? window.location.origin : ''
  return shareLink({ title: ev?.title, url: `${origin}/e/${ev?.id}` })
}
