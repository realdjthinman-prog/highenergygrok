// Smoked-glass "Animated" pill shown on flyers with custom motion enabled (Frame 2).
import { isMotionEnabled } from '../lib/motionPlan'
import { eventMedia } from '../lib/flyerMedia'

export default function AnimatedFlyerBadge({ ev, className = '' }) {
  const media = eventMedia(ev)
  const animated = isMotionEnabled(ev) || media.type !== 'image'
  if (!animated) return null
  return (
    <span
      data-testid="animated-flyer-badge"
      className={`pointer-events-none inline-flex items-center gap-1 rounded-full bg-black/70 px-2.5 py-1 text-[11px] font-semibold tracking-tight text-white/95 ring-1 ring-white/20 backdrop-blur-md ${className}`}
    >
      <svg viewBox="0 0 24 24" width="12" height="12" fill="currentColor" className="text-brand" aria-hidden="true">
        <path d="M12 2l2.1 6.2L20.5 10l-6.4 1.8L12 18l-2.1-6.2L3.5 10l6.4-1.8L12 2z" />
      </svg>
      <span>Animated</span>
    </span>
  )
}
