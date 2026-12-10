// Small "Sold out" label on a ticket tier that is full (tiers[i].sold_out from the server). No counts, ever.
export default function SoldOutChip({ className = '' }) {
  return <span className={`shrink-0 rounded-full bg-white/10 px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-white/60 ${className}`} data-testid="tier-sold-out">Sold out</span>
}
