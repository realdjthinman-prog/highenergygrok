import { useEffect, useState } from 'react'
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom'
import RsvpTicket from '../components/RsvpTicket'
import { getTicket, syncTicket, cancelCheckout } from '../lib/rsvpApi'
import { myTicketsStore } from '../lib/myTicketsStore'
import { useAuth } from '../lib/auth'
import { CardIcon } from '../components/Icons'
import { engineOn } from '../lib/ticketApi'
import { metaPixel } from '../lib/metaPixel'
import { tiktokPixel } from '../lib/tiktokPixel'

const POLL_MS = 2000, POLL_FOR_MS = 90000

// /ticket/:token - the guest's private ticket. The token is the only key (32 random hex characters), so the page is not indexed.
// Stripe sends a paying guest back here: ?paid=1 waits (spinner) until the payment is confirmed, ?checkout=cancel releases the held spots
// and goes back to the event's reserve sheet.
export default function Ticket() {
  const { token } = useParams()
  const loc = useLocation()
  const nav = useNavigate()
  const { user, ready } = useAuth()
  const fresh = !!loc.state?.fresh
  const params = new URLSearchParams(loc.search)
  const canceled = params.get('checkout') === 'cancel'
  const [state, setState] = useState({ status: 'loading' })
  useEffect(() => {
    const m = document.createElement('meta'); m.name = 'robots'; m.content = 'noindex, nofollow'; document.head.appendChild(m)
    return () => { m.remove() }
  }, [])

  // left the Stripe page: release the hold, back to the event
  useEffect(() => {
    if (!canceled || !ready) return
    if (!user) { nav('/', { replace: true }); return }
    let live = true
    cancelCheckout(token).then(
      out => { if (live) nav(out?.pay_status === 'paid' ? `/ticket/${token}?paid=1` : `/?focus=${encodeURIComponent(out?.event_id || '')}&reserve=1`, { replace: true }) },
      () => { if (live) nav('/', { replace: true }) },
    )
    return () => { live = false }
  }, [canceled, ready, user, token, nav])

  useEffect(() => {
    if (canceled) return
    let live = true, timer = 0
    const started = Date.now()
    setState({ status: 'loading' })
    const load = (sync) => (sync ? syncTicket(token) : getTicket(token)).then(
      t => {
        if (!live) return
        // ticket engine: an old /ticket/<token> link with exactly one seat opens that seat's /t page (API_CONTRACT §5)
        if (engineOn() && Array.isArray(t.view_ids) && t.view_ids.length === 1 && t.pay_status !== 'pending') { nav(`/t/${t.view_ids[0]}`, { replace: true }); return }
        const waiting = t.pay_status === 'pending'
        setState({ status: 'ok', ticket: t, waiting, slow: waiting && Date.now() - started > 20000 })
        if (waiting && Date.now() - started < POLL_FOR_MS) timer = setTimeout(() => load(true), POLL_MS)
        if (t.pay_status === 'paid' && user) myTicketsStore.attach(user.id, { force: true })
      },
      e => { if (live) setState({ status: e.status === 404 ? 'missing' : 'error' }) },
    )
    load(params.get('paid') === '1')
    return () => { live = false; clearTimeout(timer) }
  }, [token, canceled]) // eslint-disable-line react-hooks/exhaustive-deps

  // Meta Pixel Purchase (legacy RSVP checkout): once the ticket is paid on the return from Stripe; same event id as the server's (&sid=). No-op unless configured.
  useEffect(() => {
    if (state.status !== 'ok' || state.waiting || state.ticket?.pay_status !== 'paid' || params.get('paid') !== '1') return
    { metaPixel.purchase({ sid: params.get('sid'), cents: params.get('pv'), currency: params.get('pc'), eventId: state.ticket?.event?.id || state.ticket?.event_id, title: state.ticket?.event?.title }); tiktokPixel.purchase({ sid: params.get('sid'), cents: params.get('pv'), currency: params.get('pc'), eventId: state.ticket?.event?.id || state.ticket?.event_id, title: state.ticket?.event?.title }) }
  }, [state]) // eslint-disable-line react-hooks/exhaustive-deps

  if (canceled || state.status === 'loading') return <div className="mx-auto max-w-sm py-6" aria-busy="true" aria-label="Loading ticket"><div className="skeleton h-96" /></div>
  if (state.status === 'ok' && state.waiting) {
    return (
      <section className="mx-auto flex max-w-sm flex-col items-center py-16 text-center" data-testid="pay-pending" role="status" aria-label="Confirming payment">
        <span className="relative flex h-20 w-20 items-center justify-center">
          <span className="absolute inset-0 animate-spin rounded-full border-4 border-primary/20 border-t-primary" aria-hidden="true" />
          <CardIcon width="30" height="30" className="text-primary" />
        </span>
        {state.slow && <p className="mt-5 text-sm text-gray-400">Still confirming…</p>}
      </section>
    )
  }
  if (state.status === 'ok') return <RsvpTicket ticket={state.ticket} fresh={fresh || (params.get('paid') === '1' && state.ticket.pay_status === 'paid')} />
  return (
    <section className="mx-auto max-w-sm py-10 text-center" data-testid="ticket-missing">
      <h1 className="font-display text-xl font-bold uppercase tracking-wide">{state.status === 'missing' ? 'Ticket not found' : 'Could not load the ticket'}</h1>
      <p className="mt-2 text-sm text-gray-400">{state.status === 'missing' ? 'Check the link, or use the one you saved when you reserved.' : 'Check your connection and reload the page.'}</p>
      <Link to="/" className="mt-6 inline-flex min-h-[44px] items-center rounded-control bg-brand px-5 font-semibold text-brand-fg">Back to events</Link>
    </section>
  )
}
