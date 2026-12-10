import { useEffect, useRef, useState } from 'react'
import TicketsBody from './EditTickets'
import FloatSheet from './FloatSheet'
import { TiersSheet } from './EditSheets'
import { useAuth } from '../lib/auth'
import { getPayConfig } from '../lib/rsvpApi'
import { ticketMode } from '../lib/editRows'

// The Tickets section of Create: the same editor the Edit event screen uses (EditTickets), so Link / Sell or Reserve / Prices, the
// High Energy code, Reserve only (pay at the door) and the per-tier discounts look and work the same in both places.
// Create's own state stays in CreateEvent (ticket_url, tiers, tix); nothing is saved here. The booking choices and Sell tickets are applied
// right after the event is posted (lib/createTickets.js), because the event has no id until then. Sell tickets is admin-only, as in Edit:
// here it is only a switch that is applied after posting.
export default function CreateTickets({ ticketUrl, setTicketUrl, tiers, setTiers, tix, setTix, errors = {}, marks = {}, readLink = false, readTiers = false }) {
  const { isAdmin } = useAuth()
  const [cfg, setCfg] = useState(null)
  const [picked, setPicked] = useState(null)
  const [sheet, setSheet] = useState(false)
  const stash = useRef('') // the link the flyer gave, kept while Sell or Reserve / Prices is picked, so going back to Link brings it back
  useEffect(() => { if (isAdmin) getPayConfig().then(setCfg, () => setCfg({ payments: false })) }, [isAdmin])

  const url = String(ticketUrl ?? '').trim()
  const sell = { isAdmin, cfg, on: tix.sell === true && !url, busy: false, error: '', ready: isAdmin && !!cfg, flip: (v) => setTix(t => ({ ...t, sell: v === true })) }
  const form = { ticket_url: ticketUrl, tiers, ticket_link_code: tix.ticket_link_code, rsvp_enabled: tix.rsvp_enabled, reserve_pay_later: tix.reserve_pay_later, rsvp_capacity: tix.rsvp_capacity }
  const set = (k, v) => {
    if (k === 'tiers') setTiers(v)
    else if (k === 'ticket_url') setTicketUrl(v)
    else setTix(t => ({ ...t, [k]: v }))
  }
  const mode = ticketMode({ sell: sell.on, ticket_url: ticketUrl, picked, reserve: tix.rsvp_enabled === true })

  const pickMode = (m) => {
    if (m === 'sell') {
      if (sell.isAdmin && cfg?.payments && !sell.on) sell.flip(true)
      if (url) { stash.current = ticketUrl; setTicketUrl('') }
      // Reserve only (pay at the door) is the starting point; the Reserve switch below turns it off for card-only
      setTix(t => (t.rsvp_enabled ? t : { ...t, rsvp_enabled: true, reserve_pay_later: true }))
      setPicked('sell')
      return
    }
    if (tix.sell) sell.flip(false)
    if (tix.rsvp_enabled) setTix(t => ({ ...t, rsvp_enabled: false }))
    setPicked(m)
    if (m === 'prices' && url) { stash.current = ticketUrl; setTicketUrl('') }
    if (m === 'link' && !url && stash.current) { setTicketUrl(stash.current); stash.current = '' }
  }

  const setTier = (i, k, v) => setTiers(ts => ts.map((t, j) => (j === i ? { ...t, [k]: v } : t)))
  const setForm = (fn) => setTiers(ts => fn({ tiers: ts }).tiers)

  return (
    <div className="overflow-hidden rounded-[1.4rem] bg-white/[0.045] ring-1 ring-white/10" data-testid="create-tickets">
      <TicketsBody form={form} set={set} errors={errors} mode={mode} onMode={pickMode} sell={sell} marks={marks} openTiers={() => setSheet(true)} readLink={readLink} readTiers={readTiers} />
      {sheet && (
        <FloatSheet label="Ticket tiers" onClose={() => setSheet(false)} testid="create-sheet-tiers">
          <TiersSheet form={{ tiers }} setForm={setForm} setTier={setTier} errors={errors} />
        </FloatSheet>
      )}
    </div>
  )
}
