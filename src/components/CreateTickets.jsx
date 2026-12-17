import { useEffect, useRef, useState } from 'react'
import TicketsBody from './EditTickets'
import FloatSheet from './FloatSheet'
import { TiersSheet } from './EditSheets'
import { useAuth } from '../lib/auth'
import { getPayConfig } from '../lib/rsvpApi'
import { ticketMode } from '../lib/editRows'
import ReserveDefault from './ReserveDefault'
import { DEFAULT_SPOTS } from '../lib/reserveDefault'
import { dropAutoFreeRsvp, hasTier, isBlankNewTier, pruneBlankTiers, withFreeRsvp } from '../lib/tiers'
import { newTierRow } from '../lib/myEvents'

// The Tickets section of Create: the same editor the Edit event screen uses (EditTickets), so Add Link / RSVP/Sell / Price Only, the
// High Energy code, Reserve only (pay at the door) and the per-tier discounts look and work the same in both places.
// Create's own state stays in CreateEvent (ticket_url, tiers, tix); nothing is saved here. The booking choices and Sell tickets are applied
// right after the event is posted (lib/createTickets.js), because the event has no id until then. Sell tickets is admin-only, as in Edit:
// here it is only a switch that is applied after posting.
export default function CreateTickets({ ticketUrl, setTicketUrl, tiers, setTiers, tix, setTix, errors = {}, marks = {}, readLink = false, readTiers = false, eventDate = '' }) {
  const { isAdmin } = useAuth()
  const [cfg, setCfg] = useState(null)
  const [picked, setPicked] = useState(null)
  const [sheet, setSheet] = useState(false)
  const [done, setDone] = useState(false)   // OK tapped on the RSVP / Sell card
  const stash = useRef('') // the link the flyer gave, kept while RSVP/Sell / Price Only is picked, so going back to Add Link brings it back
  useEffect(() => { if (isAdmin) getPayConfig().then(setCfg, () => setCfg({ payments: false })) }, [isAdmin])

  const url = String(ticketUrl ?? '').trim()
  // Sell ON starts the tier list with a $0 Free RSVP tier (same as Edit); Sell OFF takes back only the one Sell added and the host never touched.
  const flip = (v) => {
    const was = tix.sell === true && !url
    setTix(t => ({ ...t, sell: v === true }))
    if (v === true && !was) setTiers(ts => withFreeRsvp(ts, { auto: true }))
    else if (v !== true && was) setTiers(dropAutoFreeRsvp)
  }
  const sell = { isAdmin, cfg, on: tix.sell === true && !url, busy: false, error: '', ready: isAdmin && !!cfg, flip }
  const form = { ticket_url: ticketUrl, tiers, ticket_link_code: tix.ticket_link_code, rsvp_enabled: tix.rsvp_enabled, reserve_pay_later: tix.reserve_pay_later, rsvp_capacity: tix.rsvp_capacity }
  const set = (k, v) => {
    if (k === 'tiers') setTiers(v)
    else if (k === 'ticket_url') setTicketUrl(v)
    else setTix(t => ({ ...t, [k]: v }))
  }
  // No outside ticket link read from the flyer: the RSVP / Sell card. RSVP is the starting choice (a reservation, pay at the door, 30 spots:
  // rsvp_enabled + reserve_pay_later on, Sell off). Seeded once and never over a choice the promoter already made.
  const noLink = !url && !picked
  const seeded = useRef(false)
  useEffect(() => {
    if (!noLink || seeded.current) return
    seeded.current = true
    setTix(t => (t.rsvp_enabled ? t : { ...t, rsvp_enabled: true, reserve_pay_later: true, rsvp_capacity: t.rsvp_capacity || DEFAULT_SPOTS }))
  }, [noLink, setTix])
  // Sell is admin-only (the server's sell action); everyone else sees it greyed with a tiny note.
  const sellNote = !isAdmin ? 'Admin sets this up' : cfg && !cfg.payments ? 'Stripe keys not set' : ''
  const mode = ticketMode({ sell: sell.on, ticket_url: ticketUrl, picked, reserve: tix.rsvp_enabled === true })

  // One blank tier, so choosing Sell always shows where the tier goes (an empty row is dropped again when the editor closes).
  const addBlankTier = () => setTiers(ts => (ts.some(isBlankNewTier) ? ts : [...ts, newTierRow()]))
  const openNewTier = () => { addBlankTier(); setSheet(true) }
  const closeTiers = () => { setTiers(pruneBlankTiers); setSheet(false) }
  const pickMode = (m) => {
    if (m === 'sell') {
      if (sell.isAdmin && cfg?.payments && !sell.on) { sell.flip(true); if (!hasTier(tiers)) addBlankTier() }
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
      {noLink ? <ReserveDefault tiers={tiers} spots={tix.rsvp_capacity ?? ''} setSpots={v => set('rsvp_capacity', v)} sell={sell.on} setSell={v => sell.flip(v)} onAddTier={openNewTier} onAddFree={() => setTiers(ts => withFreeRsvp(ts))} canSell={sell.ready && sell.cfg?.payments === true} sellNote={sellNote}
        done={done} onOk={() => setDone(d => !d)} onTiers={() => setSheet(true)} onLink={() => pickMode('link')} /> : <TicketsBody form={form} set={set} errors={errors} mode={mode} onMode={pickMode} sell={sell} marks={marks} openTiers={() => setSheet(true)} readLink={readLink} readTiers={readTiers} />}
      {sheet && (
        <FloatSheet label="Ticket tiers" onClose={closeTiers} testid="create-sheet-tiers">
          {(close) => <TiersSheet form={{ tiers }} setForm={setForm} setTier={setTier} errors={errors} onDone={close} eventDate={eventDate} />}
        </FloatSheet>
      )}
    </div>
  )
}
