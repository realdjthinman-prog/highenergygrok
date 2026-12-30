import { useEffect, useState } from 'react'
import { useParams } from 'react-router-dom'
import { getLink, payLink, ticketErrorText } from '../../lib/ticketApi'
import { usd } from '../../lib/ticketEngine'
import { unitFeeCents, feeConfig } from '../../lib/buyerFee'
import { EMAIL_RE } from '../../lib/rsvp'
import { Stepper, GoldButton, Empty } from '../../components/tix/TixUi'
import { ZapIcon, UserIcon, CoinIcon, CalendarIcon, MailIcon, CardIcon, QrIcon } from '../../components/Icons'
import { formatShortDate } from '../../lib/eventTime'
import { showToast } from '../../lib/toast'
import { beginCheckout as adBeginCheckout } from '../../lib/adAttr'

// /pay/<slug> (tix-19): a pay link (invoice). Anyone can pay with just an email, no account, and there is no reserve. Stripe sends the
// payer back to /t/<view_id>?paid=1#a=<access_key>, which is the receipt plus the QR (email sending isn't set up yet, so nothing is sent).
const DEAD = { sold_out: ['Sold out', 'All of these have been paid for.'], closed: ['Closed', 'This link no longer takes payments.'], expired: ['Expired', 'This link has ended.'] }
export default function PayPage() {
  const { slug } = useParams()
  const [d, setD] = useState(null)
  const [error, setError] = useState('')
  const [qty, setQty] = useState(1)
  const [email, setEmail] = useState('')
  const [busy, setBusy] = useState(false)
  const [payErr, setPayErr] = useState('')
  useEffect(() => { const m = document.createElement('meta'); m.name = 'robots'; m.content = 'noindex, nofollow'; document.head.appendChild(m); return () => m.remove() }, [])
  useEffect(() => { getLink(slug).then(setD, e => setError(e.status === 404 ? 'missing' : ticketErrorText(e))) }, [slug])
  if (error === 'missing') return <Empty title="Link not found">Check the link you were sent.</Empty>
  if (error) return <Empty title="Could not load">{error}</Empty>
  if (!d) return <div className="mx-auto max-w-sm py-6"><div className="skeleton h-96" /></div>
  const l = d.link
  const max = Math.max(1, Math.min(l.max_per_payer || 10, l.quantity_left ?? 10))
  const subtotal = l.price_cents * qty
  const fee = unitFeeCents(l.price_cents, feeConfig(d.buyer_fee)) * qty   // buyer service fee: online card payment
  const total = subtotal + fee
  const okEmail = EMAIL_RE.test(email.trim())
  const go = async () => {
    if (!okEmail) { setPayErr('Enter your email'); return }
    setBusy(true); setPayErr('')
    try {
      const attr = adBeginCheckout({ value: total / 100, kind: 'pay_link' })   // no-op unless the Pixel is configured
      const out = await payLink({ slug, qty, email: email.trim(), attr })
      if (out.checkout_url) { window.location.assign(out.checkout_url); return }
      showToast({ text: 'Checkout opens here once card payments are live', ms: 3000 })
    } catch (e) { setPayErr(ticketErrorText(e)) }
    setBusy(false)
  }
  const dead = DEAD[l.status]
  return (
    <div className="mx-auto max-w-sm pb-10" data-testid="pay-page" data-status={l.status}>
      <div className="mb-5 flex items-center justify-between">
        <span className="flex items-center gap-1.5 font-display text-[16px] font-bold tracking-wide text-brand"><ZapIcon width="19" height="19" />HIGH ENERGY</span>
        <span className="inline-flex items-center gap-1.5 rounded-full bg-white/[0.07] px-3 py-1.5 text-[12.5px] text-white/65 ring-1 ring-white/10"><UserIcon width="14" height="14" />No account needed</span>
      </div>
      <div className="rounded-[24px] border border-white/10 p-4" style={{ background: 'linear-gradient(180deg, rgb(38 31 15 / .7), rgb(14 13 10) 70%)' }}>
        <p className="flex items-center gap-2 text-[11.5px] font-medium uppercase tracking-wide text-white/50"><CoinIcon width="16" height="16" className="text-brand" />Pay link · via High Energy</p>
        <h1 className="mt-2 font-display text-[28px] font-bold leading-tight">{l.title}</h1>
        {l.description && <p className="mt-1.5 whitespace-pre-line text-[15px] text-white/65">{l.description}</p>}
        <div className="mt-3 flex flex-wrap gap-2">
          {l.date && <span className="inline-flex items-center gap-1.5 rounded-full bg-white/[0.08] px-2.5 py-1 text-[12.5px] font-semibold ring-1 ring-white/10"><CalendarIcon width="13" height="13" />{formatShortDate(l.date)?.replace(',', '')}</span>}
          {l.quantity_left != null && l.status === 'open' && <span className="rounded-full bg-brand/15 px-2.5 py-1 text-[12.5px] font-semibold text-brand ring-1 ring-brand/35">{l.quantity_left} left</span>}
        </div>
        {dead ? (
          <div className="mt-5 rounded-2xl bg-white/[0.05] p-4 text-center ring-1 ring-white/10" data-testid="pay-dead"><p className="font-display text-[20px] font-semibold">{dead[0]}</p><p className="text-[13px] text-white/55">{dead[1]}</p></div>
        ) : (
          <>
            <div className="mt-4 flex items-center gap-3 rounded-2xl bg-white/[0.05] px-4 py-3 ring-1 ring-white/10">
              <span className="flex-1"><span className="block font-display text-[26px] font-bold text-brand">{usd(l.price_cents)}</span><span className="text-[12px] text-white/45">each · max {max}</span></span>
              <Stepper value={qty} onChange={setQty} min={1} max={max} label="quantity" />
            </div>
            <div className="relative -mx-4 my-4 border-t border-dashed border-white/20" aria-hidden="true"><span className="absolute -left-3 -top-3 h-6 w-6 rounded-full bg-ink" /><span className="absolute -right-3 -top-3 h-6 w-6 rounded-full bg-ink" /></div>
            {fee > 0 && <div className="mb-1.5 space-y-1 px-1 text-[13.5px]" data-testid="pay-fee-rows"><div className="flex justify-between"><span className="text-white/55">Subtotal</span><span className="text-white/80">{usd(subtotal)}</span></div><div className="flex justify-between"><span className="text-white/55">Service fee</span><span className="text-white/80" data-testid="pay-service-fee">{usd(fee)}</span></div></div>}
            <div className="flex items-center justify-between px-1"><span className="text-white/60">Total</span><span className="font-display text-[28px] font-bold" data-testid="pay-total">{usd(total)}</span></div>
            <label className="mt-3 flex min-h-[56px] items-center gap-3 rounded-2xl bg-white/[0.07] px-4 ring-1 ring-white/10 focus-within:ring-brand/60">
              <MailIcon width="20" height="20" className="text-white/50" />
              <input type="email" inputMode="email" autoComplete="email" value={email} onChange={e => setEmail(e.target.value)} placeholder="Email" aria-label="Email" maxLength={254} className="min-w-0 flex-1 bg-transparent text-[16px] outline-none placeholder:text-white/35" data-testid="pay-email" />
            </label>
            <p className="mt-1.5 px-1 text-[12px] text-white/45">For your receipt · it opens right after you pay</p>
            {payErr && <p className="mt-2 text-center text-sm text-red-300" role="alert">{payErr}</p>}
            <GoldButton icon={CardIcon} busy={busy} onClick={go} className="mt-4" data-testid="pay-go">Pay {usd(total)}</GoldButton>
            <p className="mt-3 flex items-center justify-center gap-2 text-[12.5px] text-white/50"><QrIcon width="15" height="15" className="text-brand" />Your QR is the ticket and the receipt</p>
          </>
        )}
      </div>
    </div>
  )
}
