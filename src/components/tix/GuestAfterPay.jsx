import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { guestAfter, guestEmail } from '../../lib/ticketApi'

// After a signed-out guest paid (short checkout, user 2026-12-23): no name is asked. The paid ticket page asks whether they would like
// to sign up for $5 off their next event, in place of the old "sign up / sign in & save $5" prompt before payment. Only the guest who
// holds the ticket (the browser with the order's access key) and is not signed in sees it. If Stripe returned no email, it also asks
// for one so the tickets can be emailed.
export default function GuestAfterPay({ viewId, access, user, paid }) {
  const [info, setInfo] = useState(null)
  const [email, setEmail] = useState('')
  const [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState(false)
  const [error, setError] = useState('')
  const [dismissed, setDismissed] = useState(() => { try { return sessionStorage.getItem('he_next_offer_' + viewId) === '1' } catch { return false } })
  useEffect(() => {
    if (!paid || user || !access) return undefined
    let live = true
    guestAfter(viewId, access).then(r => { if (live) setInfo(r) }, () => {})
    return () => { live = false }
  }, [viewId, access, user, paid])
  if (!paid || user || !info?.guest || !info?.paid) return null
  const send = async (e) => {
    e.preventDefault()
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email.trim())) { setError('Enter a valid email.'); return }
    setBusy(true); setError('')
    try { await guestEmail(viewId, email.trim(), access); setSaved(true) } catch (err) { setError(err?.message || 'Could not save your email. Try again.') }
    setBusy(false)
  }
  const dismiss = () => { setDismissed(true); try { sessionStorage.setItem('he_next_offer_' + viewId, '1') } catch { /* private mode */ } }
  const next = typeof window !== 'undefined' ? window.location.pathname : '/'
  return (
    <div className="mx-auto max-w-sm space-y-3 px-0 pb-4">
      {info.needs_email && (
        <form onSubmit={send} className="rounded-[20px] bg-white/[0.04] p-3.5 ring-1 ring-white/10" data-testid="guest-after-email" noValidate>
          {saved ? <p className="text-[14px] text-emerald-300" role="status">Your tickets are on their way to {email.trim()}.</p> : (
            <>
              <p className="text-[14px] font-semibold text-white">Where should we email your tickets?</p>
              <div className="mt-2 flex gap-2">
                <input value={email} onChange={(e) => { setEmail(e.target.value.slice(0, 254)); setError('') }} type="email" inputMode="email" autoComplete="email" placeholder="Email" aria-label="Email for your tickets"
                  className="h-12 min-w-0 flex-1 rounded-2xl bg-white/[0.07] px-4 text-base outline-none ring-1 ring-white/10 placeholder:text-white/40 focus:ring-brand/60" data-testid="guest-after-email-input" />
                <button type="submit" disabled={busy} className="h-12 shrink-0 rounded-2xl bg-brand px-4 text-[15px] font-semibold text-brand-fg disabled:opacity-45" data-testid="guest-after-email-send">Send</button>
              </div>
              {error && <p className="mt-2 text-[13px] text-red-300" role="alert">{error}</p>}
            </>
          )}
        </form>
      )}
      {!dismissed && (
        <section className="rounded-[20px] border border-brand/35 bg-brand/[0.07] p-3.5 text-center" aria-label="Sign up offer" data-testid="guest-next-offer">
          <p className="text-[15px] font-semibold text-white">Would you like to sign up for $5 off your next event?</p>
          <div className="mt-3 flex gap-2">
            <Link to={`/signin?next=${encodeURIComponent(next)}`} className="flex h-12 flex-1 items-center justify-center rounded-2xl bg-brand text-[15px] font-semibold text-brand-fg" data-testid="guest-next-offer-signup">Sign up</Link>
            <button type="button" onClick={dismiss} className="flex h-12 items-center justify-center rounded-2xl px-4 text-[14px] text-white/65 ring-1 ring-white/10" data-testid="guest-next-offer-no">No thanks</button>
          </div>
        </section>
      )}
    </div>
  )
}
