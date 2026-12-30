import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { REFUND_POLICY_PATH, SUPPORT_EMAIL, SUPPORT_MAILTO } from '../lib/siteConfig'

export default function Support() {
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    const prev = document.title
    document.title = 'Support · High Energy Events'
    return () => { document.title = prev }
  }, [])

  const copyEmail = async () => {
    try {
      await navigator.clipboard.writeText(SUPPORT_EMAIL)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch { /* ignore */ }
  }

  return (
    <main className="mx-auto max-w-2xl px-4 pb-16 pt-8 text-foreground" data-testid="support-page">
      <p className="text-xs font-semibold uppercase tracking-[0.16em] text-brand">High Energy Events</p>
      <h1 className="mt-2 font-display text-3xl font-bold uppercase tracking-wide text-white sm:text-4xl">Support</h1>
      <p className="mt-2 text-sm text-white/60">Need help with a ticket, reservation, or event listing? Reach our team directly.</p>

      <section className="mt-6 rounded-2xl border border-brand/30 bg-brand/[0.06] p-5">
        <p className="text-xs font-semibold uppercase tracking-wider text-brand">Email support</p>
        <div className="mt-2 flex flex-wrap items-center gap-3">
          <a href={SUPPORT_MAILTO} className="font-display text-xl font-bold text-white underline decoration-brand/60 underline-offset-4 hover:text-brand" data-testid="support-email-link">
            {SUPPORT_EMAIL}
          </a>
          <button
            type="button"
            onClick={copyEmail}
            className="rounded-full border border-white/15 bg-white/[0.06] px-3 py-1 text-xs font-semibold text-white/80 hover:border-brand/50 hover:text-white"
          >
            {copied ? 'Copied' : 'Copy email'}
          </button>
        </div>
        <p className="mt-2 text-sm text-white/65">Include your name, checkout email, and event name so we can look up your booking quickly.</p>
      </section>

      <div className="mt-6 space-y-3">
        <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-4">
          <h2 className="text-[15px] font-semibold text-white">Where is my ticket QR code?</h2>
          <p className="mt-1 text-sm leading-relaxed text-white/65">
            Open <Link to="/tickets" className="text-brand underline underline-offset-2">My Tickets</Link> or tap the ticket link in your confirmation email. Live QR codes rotate every 30 seconds for door security.
          </p>
        </div>
        <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-4">
          <h2 className="text-[15px] font-semibold text-white">Can I cancel a reservation?</h2>
          <p className="mt-1 text-sm leading-relaxed text-white/65">
            Yes. Pay-at-door reservations cost nothing to cancel. Open <Link to="/tickets" className="text-brand underline underline-offset-2">My Tickets</Link>, select your reservation, and choose Cancel.
          </p>
        </div>
        <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-4">
          <h2 className="text-[15px] font-semibold text-white">What is the refund policy?</h2>
          <p className="mt-1 text-sm leading-relaxed text-white/65">
            All paid ticket sales are final unless an event is canceled or moved, in which case you receive a full refund including any service fee. Read the full <Link to={REFUND_POLICY_PATH} className="text-brand underline underline-offset-2">Refund Policy</Link>.
          </p>
        </div>
      </div>

      <nav aria-label="Related links" className="mt-8 flex flex-wrap gap-4 border-t border-white/10 pt-5 text-sm text-white/60">
        <Link to={REFUND_POLICY_PATH} className="text-brand hover:underline">Refund Policy</Link>
        <Link to="/tickets" className="hover:text-white">My Tickets</Link>
        <a href="/terms" className="hover:text-white">Terms</a>
        <a href="/privacy" className="hover:text-white">Privacy</a>
        <Link to="/" className="hover:text-white">Browse events</Link>
      </nav>
    </main>
  )
}
