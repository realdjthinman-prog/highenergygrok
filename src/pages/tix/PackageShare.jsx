import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { getPartyShare, engineOn } from '../../lib/ticketApi'
import { loadEventById } from '../../lib/events'
import { useAuth } from '../../lib/auth'
import { flyerSrc } from '../../lib/flyer'
import { firstName, possessive, packageOccasionOf } from '../../lib/partyPackage'
import { eventTitle } from '../../lib/text'
import { ticketAction } from '../../lib/ticketAction'
import { useMyTickets } from '../../lib/myTicketsStore'
import { heldFor, paidFor } from '../../lib/rsvp'
import { trackAction } from '../../lib/trackAction'
import { RoundBtn, GoldButton, evWhen, Empty } from '../../components/tix/TixUi'
import FlyerImage from '../../components/FlyerImage'
import TierPickerSheet from '../../components/tix/TierPickerSheet'
import ReserveSheet from '../../components/ReserveSheet'
import SignInSheet from '../../components/SignInSheet'
import SiteMark from '../../components/SiteMark'
import { CloseIcon, GiftIcon, MapPinIcon, TicketIcon, CheckIcon, CalendarIcon } from '../../components/Icons'

// highenergy.app/<share_slug> (e.g. /miracles-birthday): a birthday package host's personal event link.
// Shows her approved birthday flyer and lets guests reserve their own tickets for the associated event
// without issuing extra seats from her package's fixed ticket bucket.
export default function PackageShare({ slug, fallback = null }) {
  const { user } = useAuth()
  const myTickets = useMyTickets()
  const [info, setInfo] = useState(null)
  const [fullEv, setFullEv] = useState(null)
  const [err, setErr] = useState('')
  const [reserveOpen, setReserveOpen] = useState(false)
  const [signInOpen, setSignInOpen] = useState(false)

  useEffect(() => {
    let live = true
    setInfo(null); setFullEv(null); setErr('')
    getPartyShare(slug).then(
      (r) => {
        if (!live) return
        setInfo(r)
        if (r?.event_id) loadEventById(r.event_id).then((res) => { if (live && res?.ev) setFullEv(res.ev) }, () => {})
      },
      (e) => { if (live) setErr(e?.code === 'not_found' || e?.status === 404 ? 'not_found' : 'error') }
    )
    return () => { live = false }
  }, [slug])

  const openReserve = useCallback(() => {
    const eid = fullEv?.id || info?.event_id
    if (eid) trackAction('reserve_tap', { eventId: eid, channel: 'birthday_share' })
    if (!user) { setSignInOpen(true); return }
    setReserveOpen(true)
  }, [user, fullEv, info])

  if (err === 'not_found' && fallback) return fallback
  if (err === 'not_found') return <Empty title="This link isn’t valid">Check the link you were sent, or ask the host for a new one.</Empty>
  if (err) return <Empty title="Could not open the link">Check your connection and try again.</Empty>
  if (!info) return <div className="mx-auto max-w-sm py-6" aria-busy="true"><div className="skeleton h-96" /></div>

  const ev = fullEv || info.event || {}
  const first = firstName(info.honoree_first)
  const occ = packageOccasionOf(info)
  const heading = first ? possessive(first) + ' ' + occ : occ === 'celebration' ? 'Celebration' : 'Birthday party'
  const title = eventTitle(ev)
  const act = fullEv ? ticketAction(fullEv, typeof window !== 'undefined' ? window.location.origin : '') : { mode: 'rsvp', show: true, rsvp: true }
  const booked = user && ev.id ? heldFor(myTickets.list, ev.id) : 0
  const paid = booked > 0 && ev.id ? paidFor(myTickets.list, ev.id) : false
  const ended = !!info.event?.ended
  const canReserve = !ended && !!fullEv && (act.mode === 'rsvp' || act.rsvp)

  return (
    <div className="mx-auto max-w-sm space-y-4 pb-10" data-testid="package-share-page" data-slug={info.share_slug}>
      <div className="relative overflow-hidden rounded-3xl border border-brand/30 bg-zinc-900 shadow-[0_18px_48px_rgb(0_0_0/0.55)]">
        {info.flyer_url && (
          <FlyerImage src={flyerSrc(info.flyer_url, { w: 960 })} alt={heading + ' flyer'} className="block w-full h-auto" />
        )}
        <div className="absolute left-3 top-3"><RoundBtn icon={CloseIcon} label="Close" to="/" /></div>
        <span className="absolute bottom-3 left-3 inline-flex items-center gap-1.5 rounded-full bg-brand px-3 py-1.5 text-[13px] font-bold text-brand-fg shadow">
          <GiftIcon width="14" height="14" />{heading}
        </span>
      </div>

      <section className="space-y-3 rounded-[22px] border border-white/10 bg-white/[0.03] p-4">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11.5px] font-semibold uppercase tracking-wider text-brand">Celebrating at</span>
          <SiteMark />
        </div>
        <h1 className="font-display text-[22px] font-bold uppercase leading-tight text-white">{title}</h1>
        <div className="space-y-1.5 text-[13.5px] text-white/75">
          {ev.event_date && (
            <p className="flex items-center gap-2"><CalendarIcon width="15" height="15" className="shrink-0 text-brand" /><span>{evWhen(ev)}</span></p>
          )}
          {(ev.venue || ev.venue_address) && (
            <p className="flex items-center gap-2"><MapPinIcon width="15" height="15" className="shrink-0 text-brand" /><span className="truncate">{[ev.venue, ev.venue_address].filter(Boolean).join(' · ')}</span></p>
          )}
        </div>

        <div className="pt-1 space-y-2">
          {canReserve ? (
            booked > 0 ? (
              <GoldButton icon={CheckIcon} onClick={openReserve} data-testid="share-reserve-btn">
                {booked === 1 ? 'Booked · 1 ticket' : 'Booked · ' + booked + ' tickets'}{paid ? ' · paid' : ''} · Reserve more
              </GoldButton>
            ) : (
              <GoldButton icon={TicketIcon} onClick={openReserve} data-testid="share-reserve-btn">
                {act.pillText ? 'Reserve · ' + act.pillText : 'Reserve tickets'}
              </GoldButton>
            )
          ) : (
            <Link to={'/?focus=' + encodeURIComponent(info.event_id)} className="flex h-12 w-full items-center justify-center gap-2 rounded-2xl bg-brand text-[15px] font-bold text-brand-fg" data-testid="share-event-btn">
              <TicketIcon width="18" height="18" />{ended ? 'View event' : 'Reserve on event page'}
            </Link>
          )}
          <Link to={'/?focus=' + encodeURIComponent(info.event_id)} className="flex h-11 w-full items-center justify-center rounded-2xl bg-white/[0.06] text-[14px] font-semibold text-white/85 ring-1 ring-white/10">
            Full event details
          </Link>
        </div>
      </section>

      {reserveOpen && user && fullEv && (
        engineOn()
          ? <TierPickerSheet ev={fullEv} onClose={() => setReserveOpen(false)} />
          : <ReserveSheet ev={fullEv} onClose={() => setReserveOpen(false)} />
      )}
      {signInOpen && !user && <SignInSheet onClose={() => setSignInOpen(false)} />}
    </div>
  )
}
