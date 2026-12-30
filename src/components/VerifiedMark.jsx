// Small gold check for an approved promoter / venue / DJ (public roles from badges_for_user(s)).
// Sized to sit after a name in 10–14px text; it's a mark, not a button. Hovering or focusing explains the check.
import { verifiedExplanation } from '../lib/socialProof'

export default function VerifiedMark({ roles = [], size = 12, className = '' }) {
  const tip = verifiedExplanation(roles)
  return (
    <span
      role="img"
      aria-label={tip}
      title={tip}
      data-testid="verified-mark"
      className={`group relative inline-flex shrink-0 items-center justify-center rounded-full bg-primary align-[-0.15em] text-primary-foreground shadow-[0_0_3px_rgb(232_186_48/0.5)] ${className}`}
      style={{ width: size, height: size }}
    >
      <svg viewBox="0 0 24 24" width={size * 0.72} height={size * 0.72} fill="none" stroke="currentColor" strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M5 12.5l4.5 4.5L19 7.5" />
      </svg>
      <span
        role="tooltip"
        className="pointer-events-none absolute bottom-full left-1/2 z-30 mb-1.5 hidden w-max max-w-[220px] -translate-x-1/2 whitespace-normal rounded-lg border border-white/15 bg-zinc-950/95 px-2.5 py-1.5 text-center text-[11px] font-normal leading-snug text-white shadow-lg group-hover:block"
      >
        {tip}
      </span>
    </span>
  )
}
