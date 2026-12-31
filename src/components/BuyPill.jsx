// The phone event pill on events that sell tickets online: "Reserve" (owner, Dec 28 2026), with whatever the pill shows today under it
// (the perk or the printed price, or the perk/price flip). Never adds "Free": the text under it is only what the pill already showed.
export default function BuyPill({ label = '', deal = '', price = '' }) {
  const small = 'min-w-0 max-w-full truncate text-center text-[13px] font-bold leading-[1.15] tracking-tight'
  const sub = 'min-w-0 max-w-full truncate text-center text-[12px] font-semibold leading-[1.15] tracking-tight text-white/80'
  return (
    <span className="flex min-w-0 max-w-full flex-col items-center justify-center px-0.5" data-testid="buy-pill">
      <span className={small} data-testid="rsvp-label">Reserve</span>
      {deal ? (
        <span className="deal-flip" data-testid="pill-flip">
          <span className="deal-flip-rotor">
            <span className={`deal-flip-face ${sub}`} data-testid="pill-face-deal">{deal}</span>
            <span className={`deal-flip-face deal-flip-back ${sub}`} aria-hidden="true" data-testid="pill-face-price">{price}</span>
          </span>
        </span>
      ) : label ? <span className={sub} data-testid="buy-price">{label}</span> : null}
    </span>
  )
}
