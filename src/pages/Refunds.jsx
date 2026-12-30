import { useEffect } from 'react'
import { Link } from 'react-router-dom'
import { SUPPORT_EMAIL, SUPPORT_MAILTO, SUPPORT_PATH } from '../lib/siteConfig'

export default function Refunds() {
  useEffect(() => {
    const prev = document.title
    document.title = 'Refund Policy · High Energy Events'
    return () => { document.title = prev }
  }, [])

  return (
    <main className="mx-auto max-w-2xl px-4 pb-16 pt-8 text-foreground" data-testid="refunds-page">
      <p className="text-xs font-semibold uppercase tracking-[0.16em] text-brand">High Energy Events</p>
      <h1 className="mt-2 font-display text-3xl font-bold uppercase tracking-wide text-white sm:text-4xl">Refund Policy</h1>
      <p className="mt-2 text-sm text-white/55">Clear terms for online tickets and pay-at-door reservations on highenergy.app.</p>

      <div className="mt-6 space-y-4">
        <section className="rounded-2xl border border-white/10 bg-white/[0.03] p-5">
          <h2 className="font-display text-lg font-semibold uppercase tracking-wide text-white">Paid online tickets</h2>
          <p className="mt-2 text-[15px] leading-relaxed text-white/80">
            All paid ticket sales are final. There are <strong className="text-white">no refunds</strong> unless the event is <strong className="text-white">canceled or moved</strong> to a different date or venue and you cannot attend.
          </p>
        </section>

        <section className="rounded-2xl border border-brand/25 bg-brand/[0.06] p-5">
          <h2 className="font-display text-lg font-semibold uppercase tracking-wide text-brand">Canceled or moved events</h2>
          <p className="mt-2 text-[15px] leading-relaxed text-white/85">
            If an event is canceled or rescheduled/moved and you cannot make the new date or venue, you are eligible for a <strong className="text-white">full refund — including any service fee</strong> — returned to your original payment method.
          </p>
        </section>

        <section className="rounded-2xl border border-white/10 bg-white/[0.03] p-5">
          <h2 className="font-display text-lg font-semibold uppercase tracking-wide text-white">Reservations (pay at door)</h2>
          <p className="mt-2 text-[15px] leading-relaxed text-white/80">
            Reservations have no online charge and <strong className="text-white">cost nothing to cancel</strong>. You can cancel a reservation any time from <Link to="/tickets" className="text-brand underline underline-offset-2">My Tickets</Link> so your spot opens back up.
          </p>
        </section>

        <section className="rounded-2xl border border-white/10 bg-white/[0.03] p-5">
          <h2 className="font-display text-lg font-semibold uppercase tracking-wide text-white">How to request a refund</h2>
          <p className="mt-2 text-[15px] leading-relaxed text-white/80">
            For a canceled or moved event, email <a href={SUPPORT_MAILTO} className="font-semibold text-brand underline underline-offset-2" data-testid="refunds-support-email">{SUPPORT_EMAIL}</a> with your name, the email used at checkout, and the event title. Requests are reviewed and processed by the High Energy team.
          </p>
          <p className="mt-2 text-xs text-white/50">
            Card payments are processed securely by Stripe. Approved refunds are sent back to the original card and typically appear within 5–10 business days depending on your bank.
          </p>
        </section>
      </div>

      <nav aria-label="Related links" className="mt-8 flex flex-wrap gap-4 border-t border-white/10 pt-5 text-sm text-white/60">
        <Link to={SUPPORT_PATH} className="text-brand hover:underline">Support</Link>
        <Link to="/tickets" className="hover:text-white">My Tickets</Link>
        <a href="/terms" className="hover:text-white">Terms</a>
        <a href="/privacy" className="hover:text-white">Privacy</a>
        <Link to="/" className="hover:text-white">Browse events</Link>
      </nav>
    </main>
  )
}
