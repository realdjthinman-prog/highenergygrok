import { Link } from 'react-router-dom'
import { isEligibleForRecapPrompt, recapPromptPath } from '../lib/postEventPrompt'

// In-app prompt shown on past attended tickets inviting the attendee to add photos and a short comment to the event recap.
export default function PostEventRecapPrompt({ ev, className = '' }) {
  if (!isEligibleForRecapPrompt(ev)) return null
  return (
    <div
      className={`rounded-2xl border border-brand/30 bg-brand/[0.07] p-4 ${className}`}
      data-testid="post-event-recap-prompt"
    >
      <p className="font-display text-[15px] font-semibold uppercase tracking-wide text-brand">How was the night?</p>
      <p className="mt-1 text-[13px] leading-snug text-white/75">
        Share your photos or a quick comment from {ev.title || 'this event'} to help build the recap.
      </p>
      <Link
        to={recapPromptPath(ev.id)}
        className="mt-3 inline-flex h-9 items-center rounded-full bg-brand px-4 text-xs font-semibold text-brand-fg hover:brightness-105"
      >
        Add photos &amp; comment
      </Link>
    </div>
  )
}
