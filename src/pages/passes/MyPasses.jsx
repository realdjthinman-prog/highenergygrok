import { useCallback, useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../../lib/auth'
import { accountPrefill, accountBookingName } from '../../lib/rsvp'
import { requireContact } from '../../lib/phoneAuth'
import { getMyPasses, passSend, passTakeback, passKeep, ticketErrorText } from '../../lib/ticketApi'
import { Chip, RoundBtn, Empty, evWhen } from '../../components/tix/TixUi'
import { BackIcon, SendIcon, UndoIcon, QrIcon, ShareIcon, TicketIcon } from '../../components/Icons'
import FlyerImage from '../../components/FlyerImage'
import { flyerSrc } from '../../lib/flyer'
import { shareLink } from '../../lib/share'
import { showToast } from '../../lib/toast'
import { headline, countUnits, UNIT_LABEL } from '../../lib/passes'
import { ticketSharePayload, passDeal, cleanRecipientName } from '../../lib/ticketShareText'

// /me/passes: the batches someone handed you to give out. Each pass goes to ONE guest: Send makes a link for that guest (they sign in and claim it, and it can't be
// forwarded again), Take back cancels an unclaimed send, Keep one for me puts it in My Tickets. The price was locked by whoever made the batch.
const tone = { held: 'grey', sent: 'amber', claimed: 'green', kept: 'gold', paying: 'amber', expired: 'grey', void: 'red' }

function Unit({ u, batch, onChange }) {
  const nav = useNavigate()
  const { user } = useAuth()
  const [busy, setBusy] = useState('')
  const [recipient, setRecipient] = useState('')   // optional name for this guest
  const deal = passDeal(batch.pass || batch)
  const send = async () => {
    setBusy('send')
    try {
      const want = cleanRecipientName(recipient)
      const r = await passSend(u.seat_id, want || undefined)
      onChange()
      const how = await shareLink(ticketSharePayload({ name: want || r.recipient_name, deal, url: r.share?.url || r.url }))
      if (how === 'copied') showToast({ text: 'Link copied. Paste it to your guest.', ms: 3000 })
    } catch (e) { showToast({ text: ticketErrorText(e) }) }
    setBusy('')
  }
  const again = async () => { const how = await shareLink(ticketSharePayload({ name: u.recipient_name, deal, url: u.url })); if (how === 'copied') showToast({ text: 'Link copied', ms: 2000 }) }
  const back = async () => { setBusy('back'); try { await passTakeback(u.seat_id); onChange() } catch (e) { showToast({ text: ticketErrorText(e) }) } setBusy('') }
  const keep = async () => {
    if (!requireContact(user)) return
    setBusy('keep')
    try {
      const r = await passKeep({ seatId: u.seat_id, name: accountBookingName(user), email: accountPrefill(user).email })
      onChange()
      if (r?.state === 'pay' && r.seat?.view_path) nav(r.seat.view_path)
      else showToast({ text: 'Added to your tickets', ms: 2500 })
    } catch (e) { showToast({ text: ticketErrorText(e) }) }
    setBusy('')
  }
  const btn = 'flex h-10 items-center justify-center gap-1.5 rounded-xl px-3.5 text-[14px] font-semibold disabled:opacity-50'
  return (
    <li className="border-t border-white/10 py-2.5 first:border-t-0" data-testid="my-unit" data-state={u.state}>
    <div className="flex items-center gap-3">
      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-white/10 text-[13px] font-bold">{u.no}</span>
      <span className="min-w-0 flex-1"><span className="block truncate text-[14.5px] font-semibold">{u.name || (u.state === 'kept' ? 'For you' : 'Pass ' + u.no)}</span><span className="mt-0.5 flex items-center gap-1.5"><Chip tone={tone[u.state] || 'grey'}>{UNIT_LABEL[u.state] || u.state}</Chip>{u.entered && <Chip tone="green">In</Chip>}</span></span>
      {u.state === 'held' && <span className="flex gap-1.5"><button type="button" disabled={!!busy} onClick={keep} className={btn + ' bg-white/[0.08] ring-1 ring-white/10'} data-testid="unit-keep">Keep</button><button type="button" disabled={!!busy} onClick={send} className={btn + ' bg-brand font-bold text-brand-fg'} data-testid="unit-send"><SendIcon width="16" height="16" />Send</button></span>}
      {u.state === 'sent' && <span className="flex gap-1.5"><button type="button" disabled={!!busy} onClick={back} aria-label="Take back" className={btn + ' bg-white/[0.08] ring-1 ring-white/10'} data-testid="unit-takeback"><UndoIcon width="16" height="16" />Take back</button>{u.url && <button type="button" onClick={again} aria-label="Share again" className={btn + ' bg-brand text-brand-fg'}><ShareIcon width="16" height="16" /></button>}</span>}
      {u.state === 'kept' && u.view_path && <button type="button" onClick={() => nav(u.view_path)} className={btn + ' bg-brand font-bold text-brand-fg'}><QrIcon width="16" height="16" />Ticket</button>}
    </div>
    {u.state === 'held' && <input value={recipient} onChange={(e) => setRecipient(e.target.value.slice(0, 60))} placeholder="Recipient name (optional)" aria-label={'Recipient name for pass ' + u.no + ' (optional)'} data-testid="unit-recipient" className="mt-2 h-10 w-full rounded-xl bg-white/[0.07] px-3 text-[15px] outline-none ring-1 ring-white/10 focus:ring-brand/60" />}
    {u.state === 'sent' && u.recipient_name && <p className="mt-1 pl-11 text-[12px] text-white/50">For {u.recipient_name}</p>}
    </li>
  )
}

export function BatchPassCard({ batch: b, onChange, embedded = false }) {
  const c = countUnits(b.units)
  const ev = b.event || {}
  return (
    <section className={embedded ? 'rounded-2xl bg-black/25 p-3 ring-1 ring-white/10' : 'mb-4 rounded-2xl bg-white/[0.04] p-3.5 ring-1 ring-white/10'} data-testid="my-batch">
      {embedded ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-[13px] font-semibold text-white/80">Passes to hand out{b.pass.label ? ' · ' + b.pass.label : ''}</span>
          <span className="flex flex-wrap gap-1.5"><Chip>{b.pass.tier_name || 'Ticket'}</Chip><Chip tone="green">{headline(b.pass)}</Chip></span>
        </div>
      ) : (
        <div className="flex gap-3">
          {ev.flyer_url && <span className="block h-16 w-12 shrink-0 overflow-hidden rounded-lg"><FlyerImage src={flyerSrc(ev.flyer_url, { w: 140 })} alt="" className="h-full w-full object-cover" /></span>}
          <div className="min-w-0"><p className="truncate font-display text-[16px] font-semibold uppercase">{ev.title}</p><p className="text-[12.5px] text-brand">{evWhen(ev)}</p><p className="mt-1 flex flex-wrap gap-1.5"><Chip>{b.pass.tier_name || 'Ticket'}</Chip><Chip tone="green">{headline(b.pass)}</Chip></p></div>
        </div>
      )}
      <div className="mt-3 grid grid-cols-4 gap-1.5 text-center">
        {[['Passes', b.units.length], ['Not sent', c.held], ['Sent', c.sent], ['Claimed', c.claimedAll]].map(([k, v]) => <div key={k} className="rounded-xl bg-black/25 py-1.5"><p className="font-display text-[18px] font-bold leading-none">{v}</p><p className="mt-0.5 text-[10px] uppercase tracking-wide text-white/45">{k}</p></div>)}
      </div>
      <p className="mt-2.5 flex items-start gap-1.5 text-[12px] text-white/45"><TicketIcon width="13" height="13" className="mt-0.5 shrink-0" />Send each pass to one guest (single claim, can’t be reshared), or Keep passes on your phone to scan guests in with you at the door.</p>
      <ul className="mt-1">{b.units.map((u) => <Unit key={u.seat_id} u={u} batch={b} onChange={onChange} />)}</ul>
    </section>
  )
}

export default function MyPasses() {
  const [d, setD] = useState(null)
  const [err, setErr] = useState('')
  const nav = useNavigate()
  const load = useCallback(() => getMyPasses().then(setD, () => setErr('error')), [])
  useEffect(() => { load() }, [load])
  if (err) return <Empty title="Could not open My passes">Check your connection and try again.</Empty>
  if (!d) return <div className="page-compact mx-auto py-6" aria-busy="true"><div className="skeleton h-72" /></div>
  const batches = d.batches || []
  return (
    <div className="page-compact mx-auto pb-8" data-testid="my-passes">
      <div className="mb-3 flex items-center gap-3"><RoundBtn icon={BackIcon} label="Back" onClick={() => nav(-1)} /><h1 className="flex-1 font-display text-[22px] font-semibold">My passes</h1></div>
      {batches.length === 0 ? <Empty title="No passes to give out">When a promoter hands you a batch of passes, they show up here.</Empty> : batches.map((b) => <BatchPassCard key={b.pass.id} batch={b} onChange={load} />)}
    </div>
  )
}
