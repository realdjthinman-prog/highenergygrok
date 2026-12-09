import { useEffect, useState } from 'react'
import { Link, useLocation, useParams } from 'react-router-dom'
import RsvpTicket from '../components/RsvpTicket'
import { getTicket } from '../lib/rsvpApi'

// /ticket/:token - the guest's private ticket. The token is the only key (32 random hex characters), so the page is not indexed.
export default function Ticket() {
  const { token } = useParams()
  const fresh = !!useLocation().state?.fresh
  const [state, setState] = useState({ status: 'loading' })
  useEffect(() => {
    const m = document.createElement('meta'); m.name = 'robots'; m.content = 'noindex, nofollow'; document.head.appendChild(m)
    return () => { m.remove() }
  }, [])
  useEffect(() => {
    let live = true
    setState({ status: 'loading' })
    getTicket(token).then(
      t => { if (live) setState({ status: 'ok', ticket: t }) },
      e => { if (live) setState({ status: e.status === 404 ? 'missing' : 'error' }) },
    )
    return () => { live = false }
  }, [token])
  if (state.status === 'loading') return <div className="mx-auto max-w-sm py-6" aria-busy="true" aria-label="Loading ticket"><div className="skeleton h-96" /></div>
  if (state.status === 'ok') return <RsvpTicket ticket={state.ticket} fresh={fresh} />
  return (
    <section className="mx-auto max-w-sm py-10 text-center" data-testid="ticket-missing">
      <h1 className="font-display text-xl font-bold uppercase tracking-wide">{state.status === 'missing' ? 'Ticket not found' : 'Could not load the ticket'}</h1>
      <p className="mt-2 text-sm text-gray-400">{state.status === 'missing' ? 'Check the link, or use the one you saved when you reserved.' : 'Check your connection and reload the page.'}</p>
      <Link to="/" className="mt-6 inline-flex min-h-[44px] items-center rounded-control bg-brand px-5 font-semibold text-brand-fg">Back to events</Link>
    </section>
  )
}
