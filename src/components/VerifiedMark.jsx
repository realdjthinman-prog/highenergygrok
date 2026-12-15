// Small gold check for an approved promoter / venue / DJ (public roles from badges_for_user(s)). Sized to sit after a name in
// 10–14px text; it's a mark, not a button. `roles` is used for the accessible label.
export default function VerifiedMark({ roles = [], size = 12, className = '' }) {
  const names = ['promoter', 'venue', 'dj'].filter(r => roles.includes(r)).map(r => (r === 'dj' ? 'DJ' : r))
  const what = names.length > 1 ? names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1] : names[0] || ''
  const label = what ? `Verified ${what}` : 'Verified'
  return (
    <span role="img" aria-label={label} title={label} data-testid="verified-mark"
      className={`inline-flex shrink-0 items-center justify-center rounded-full bg-primary align-[-0.15em] text-primary-foreground shadow-[0_0_6px_rgb(232_186_48/0.45)] ${className}`}
      style={{ width: size, height: size }}>
      <svg viewBox="0 0 24 24" width={size * 0.72} height={size * 0.72} fill="none" stroke="currentColor" strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
    </span>
  )
}
