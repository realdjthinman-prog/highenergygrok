import { OPT_IN_HINT, OPT_IN_LABEL } from '../lib/emailMarketing'

// "Email me about upcoming High Energy events". Optional and UNCHECKED by default (the opt-in is a separate choice from booking; reminders about an event
// you book are sent anyway). Renders nothing until the e-mail tools are switched on, and for accounts that already opted in. opt = useMarketingOptIn(user, source).
export default function MarketingOptIn({ opt, tone = 'dark', className = '' }) {
  if (!opt?.show) return null
  const text = tone === 'sheet' ? 'text-white/70' : 'text-gray-300'
  return (
    <label className={`flex items-start gap-3 px-1 text-[13.5px] leading-snug ${text} ${className}`} data-testid="marketing-optin">
      <input type="checkbox" checked={opt.checked} onChange={(e) => opt.setChecked(e.target.checked)} className="mt-0.5 h-5 w-5 shrink-0 accent-[hsl(var(--brand))]" data-testid="marketing-optin-box" />
      <span>{OPT_IN_LABEL}<span className="mt-0.5 block text-[12px] text-white/45">{OPT_IN_HINT}</span></span>
    </label>
  )
}
