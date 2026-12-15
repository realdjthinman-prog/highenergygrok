import { useEffect, useState } from 'react'
import { getMyConsent, recordMarketingConsent } from '../lib/emailApi'
import { OPT_IN_LABEL } from '../lib/emailMarketing'

// Profile: switch promo e-mail on or off. Hidden until the e-mail tools are live. Off unless the person turns it on.
export default function MarketingEmailSetting() {
  const [s, setS] = useState(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  useEffect(() => { let live = true; getMyConsent().then((r) => { if (live) setS(r) }, () => {}); return () => { live = false } }, [])
  if (!s || s.not_ready) return null
  const on = s.opt_in === true
  async function flip() {
    setBusy(true); setErr('')
    const r = await recordMarketingConsent({ optIn: !on, source: 'profile' })
    if (r?.ok) setS((o) => ({ ...o, opt_in: r.marketing_opt_in, unsubscribed: !r.marketing_opt_in && o.opt_in })); else setErr(r?.blocked ? 'This address can’t receive promo e-mail (it bounced or was reported).' : 'Could not save. Try again.')
    setBusy(false)
  }
  return (
    <section className="card space-y-1 p-4" data-testid="marketing-setting">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0"><p className="font-medium">{OPT_IN_LABEL}</p><p className="text-[13px] text-gray-400">Promo e-mails only. Reminders for events you book are separate.</p></div>
        <button type="button" role="switch" aria-checked={on} aria-label={OPT_IN_LABEL} onClick={flip} disabled={busy || s.suppressed} className="touch shrink-0 rounded-full px-1 disabled:opacity-50" data-testid="marketing-switch">
          <span className={`relative block h-6 w-11 rounded-full transition-colors ${on ? 'bg-primary' : 'bg-white/15'}`} aria-hidden="true"><span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white transition-all ${on ? 'left-[22px]' : 'left-0.5'}`} /></span>
        </button>
      </div>
      {s.suppressed && <p className="text-[13px] text-amber-300">This address bounced or was reported, so promo e-mail is off.</p>}
      {err && <p className="text-[13px] text-red-400" role="alert">{err}</p>}
    </section>
  )
}
