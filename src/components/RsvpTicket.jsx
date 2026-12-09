import { useState } from 'react'
import QrCode from './QrCode'
import { ticketUrl, perkText } from '../lib/rsvp'
import { formatDateRange, formatTimeRange } from '../lib/eventTime'
import { eventTitle } from '../lib/text'

// The private ticket: event facts as the flyer gave them, who it is for, the QR code (it holds the ticket link), and the link itself.
// Used by the /ticket/:token page. No price anywhere.
export default function RsvpTicket({ ticket, fresh = false }) {
  const [copied, setCopied] = useState(false)
  const ev = ticket.event || {}
  const origin = typeof window !== 'undefined' ? window.location.origin : ''
  const url = ticketUrl(origin, ticket.token)
  const when = [formatDateRange(ev), formatTimeRange(ev.start_time, ev.end_time)].filter(Boolean).join(' · ')
  const where = [ev.venue, ev.venue_address].filter(Boolean).join(' · ')   // live events has no city / state column
  const off = ev.status === 'cancelled' || ev.status === 'postponed'
  async function copy() {
    try { await navigator.clipboard.writeText(url); setCopied(true); setTimeout(() => setCopied(false), 2000) } catch { /* the link is shown, they can select it */ }
  }
  return (
    <section className="mx-auto max-w-sm py-6 text-center" data-testid="rsvp-ticket">
      {fresh && <p className="mb-4 rounded-control bg-primary/15 p-3 text-sm font-semibold text-primary" role="status" data-testid="rsvp-fresh">You’re on the list.</p>}
      <div className="card p-5">
        <h1 className="font-display text-xl font-bold uppercase tracking-wide break-words">{eventTitle(ev)}</h1>
        {when && <p className="mt-1 text-sm text-foreground">{when}</p>}
        {where && <p className="text-sm text-muted-foreground">{where}</p>}
        {off && <p className="mt-2 text-sm font-semibold text-red-300" role="status">This event has been {ev.status}.</p>}
        <div className="my-5 flex justify-center"><QrCode text={url} label={`Ticket for ${ticket.name}`} /></div>
        <p className="text-lg font-semibold break-words" data-testid="rsvp-name">{ticket.name}</p>
        <p className="text-sm text-muted-foreground">{ticket.party_size === 1 ? '1 guest' : `${ticket.party_size} guests`}</p>
        {perkText(ev.rsvp_perk) && <p className="mt-2 text-xs text-muted-foreground" data-testid="rsvp-perk">Reservation perk: {perkText(ev.rsvp_perk)}</p>}
        {ticket.checked_in_at && <p className="mt-3 inline-block rounded-full bg-primary/15 px-3 py-1 text-sm font-semibold text-primary" data-testid="rsvp-checked-in">Checked in</p>}
      </div>
      <p className="mt-4 text-sm text-gray-300">Screenshot this page or bookmark the link. Show the code at the door.</p>
      <p className="mt-1 text-xs text-gray-400">No email is sent. This link is private: anyone who has it can use your ticket.</p>
      <div className="mt-3 flex items-center gap-2 rounded-control bg-raised p-2 text-left">
        <span className="min-w-0 flex-1 truncate text-xs text-gray-300" data-testid="rsvp-link">{url}</span>
        <button type="button" onClick={copy} className="touch shrink-0 rounded-control bg-brand px-3 text-sm font-semibold text-brand-fg">{copied ? 'Copied' : 'Copy'}</button>
      </div>
    </section>
  )
}
