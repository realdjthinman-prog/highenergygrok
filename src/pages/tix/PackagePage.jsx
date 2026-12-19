import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useAuth } from '../../lib/auth'
import { getMyPackages, transferSeat, revokeSeat, partyLabel, ticketErrorText } from '../../lib/ticketApi'
import { sharePayload } from '../../lib/ticketEngine'
import { shareLink } from '../../lib/share'
import { linkOnlyUrl } from '../../lib/passes'
import { showToast } from '../../lib/toast'
import { Chip, GoldButton, GhostButton, RoundBtn, Empty, evWhen, timeIn } from '../../components/tix/TixUi'
import LiveQr from '../../components/tix/LiveQr'
import { PackageSteps, PackageFlyer } from '../../components/tix/PackageParts'
import { birthdayShareUrl } from '../../lib/partyFlyer'
import { BackIcon, GiftIcon, CheckIcon, ShareIcon, LockIcon, UsersIcon, UndoIcon } from '../../components/Icons'
import GuestCardName from '../../components/tix/GuestCardName'
import { useGuestCards } from '../../lib/accountApi'
import { PROFILES_MOCK } from '../../lib/profileApi'
import { STAGE_LABEL, dayLabel, packageOverdue, firstName, possessive, packageOccasionOf, PACKAGE_TYPES } from '../../lib/partyPackage'

// /me/packages/<id>: the host's page for one Birthday Package. Confirmation with the QR for entry 1 and the status of the flyer, the invites
// (one link per entry; the guest claims it on /claim/<token> and gets their own QR), the flyer approval, and once approved the digital flyer
// with Download and Share. The package comes from GET /api/rsvp/party-mine (only this account's own bookings).
function SeatRow({ pkg, seat, onChange, card = null }) {
  const [busy, setBusy] = useState('')
  const [label, setLabel] = useState(seat.label || '')
  const host = seat.seat_no === 1
  const open = pkg.stage === 'processing' || pkg.stage === 'flyer_review' || pkg.stage === 'live'
  const share = async () => {
    setBusy('share')
    try {
      const out = await transferSeat(seat.seat_id)
      const p = sharePayload(out, { seat_label: seat.seat_no + ' of ' + pkg.seats.length, event: pkg.event })
      const how = await shareLink({ url: linkOnlyUrl(p.url) })   // link only: just the invite's claim link
      if (how === 'copied') showToast({ text: 'Invite link copied', ms: 3000 })
      await onChange()
    } catch (e) { showToast({ text: ticketErrorText(e) }) }
    setBusy('')
  }
  const revoke = async () => {
    setBusy('revoke')
    try { await revokeSeat(seat.seat_id); showToast({ text: 'Invite cancelled. The entry is back with you', ms: 3000 }); await onChange() } catch (e) { showToast({ text: ticketErrorText(e) }) }
    setBusy('')
  }
  const save = async () => {
    const v = label.trim()
    if (v === (seat.label || '')) return
    try { await partyLabel(pkg.id, seat.seat_no, v); await onChange() } catch (e) { showToast({ text: ticketErrorText(e) }) }
  }
  const name = host ? 'You (host)' : seat.state === 'claimed' ? (seat.claimed_name || 'Claimed') : seat.label || 'Not named yet'
  return (
    <li className="rounded-2xl bg-white/[0.04] p-3 ring-1 ring-white/10" data-testid="package-seat" data-state={host ? 'host' : seat.state}>
      <div className="flex items-center gap-2.5">
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-white/10 text-[14px] font-bold tabular-nums">{seat.seat_no}</span>
        <span className="min-w-0 flex-1"><span className="block truncate text-[15px] font-semibold">{!host && seat.state === 'claimed' ? <GuestCardName card={card} fallback={name} size={18} /> : name}</span>
          <span className="mt-0.5 flex items-center gap-1.5">
            {host ? <Chip tone="gold">Yours · QR above</Chip> : seat.state === 'claimed' ? <Chip tone="green" icon={CheckIcon}>Claimed</Chip> : seat.state === 'offered' ? <Chip tone="amber">Sent · waiting</Chip> : <Chip tone="grey">Not sent</Chip>}
            {seat.entered && <Chip tone="green">Entered</Chip>}</span></span>
        {!host && open && seat.state === 'mine' && <button type="button" onClick={share} disabled={!!busy} className="flex h-10 items-center gap-1.5 rounded-full bg-brand px-3.5 text-[14px] font-bold text-brand-fg disabled:opacity-60" data-testid="package-seat-share"><ShareIcon width="16" height="16" />Share invite</button>}
        {!host && open && seat.state === 'offered' && <span className="flex flex-col items-end gap-1"><button type="button" onClick={share} disabled={!!busy} className="flex h-9 items-center gap-1.5 rounded-full bg-white/10 px-3 text-[13px] font-semibold" data-testid="package-seat-reshare"><ShareIcon width="15" height="15" />Share again</button>
          <button type="button" onClick={revoke} disabled={!!busy} className="flex items-center gap-1 text-[12px] text-white/50 underline" data-testid="package-seat-revoke"><UndoIcon width="12" height="12" />Revoke</button></span>}
        {!host && seat.state === 'claimed' && <LockIcon width="16" height="16" className="shrink-0 text-white/40" aria-label="Claimed, can’t be sent again" />}
      </div>
      {!host && open && seat.state === 'mine' && <input value={label} onChange={(e) => setLabel(e.target.value.slice(0, 40))} onBlur={save} placeholder="Name this entry (optional)" aria-label={'Name for entry ' + seat.seat_no} className="mt-2 h-10 w-full rounded-xl bg-white/[0.06] px-3 text-[14px] text-white outline-none ring-1 ring-white/10 placeholder:text-white/35 focus:ring-brand/60" />}
    </li>
  )
}

export default function PackagePage() {
  const { id } = useParams()
  const nav = useNavigate()
  const { user } = useAuth()
  const [sp] = useSearchParams()
  const [pkg, setPkg] = useState(undefined)   // undefined loading, null not found
  const [error, setError] = useState('')
  const tries = useRef(0)
  const load = useCallback(async () => {
    try { const r = await getMyPackages(); const p = (r.packages || []).find((x) => x.id === id) || null; setPkg(p); return p } catch (e) { setError(ticketErrorText(e)); setPkg((x) => (x === undefined ? null : x)); return null }
  }, [id])
  useEffect(() => { if (user) load() }, [user, load])
  // back from Stripe (?paid=1): the webhook may be a few seconds behind, so look again until the booking moves past "waiting for payment"
  useEffect(() => {
    if (sp.get('paid') !== '1' || !pkg || pkg.stage !== 'awaiting_payment' || tries.current >= 10) return undefined
    const t = setTimeout(() => { tries.current += 1; load() }, 3000)
    return () => clearTimeout(t)
  }, [sp, pkg, load])
  // guest cards (user profiles phase 2): claimed entries show the guest's display name and picture once the SQL is live
  const cards = useGuestCards('package', pkg?.id || null, PROFILES_MOCK && pkg ? (pkg.seats || []).filter(x => x.state === 'claimed').map(x => ({ seat_id: x.seat_id })) : null)
  if (pkg === undefined) return <div className="mx-auto max-w-sm py-6" aria-busy="true"><div className="skeleton h-96" /></div>
  if (!pkg) return <Empty title="Booking not found">{error || 'This package is not on your account.'}</Empty>
  const ev = pkg.event || {}
  const first = firstName(pkg.honoree_name)
  const mine1 = (pkg.seats || []).find((s) => s.seat_no === 1)
  const paid = ['processing', 'flyer_review', 'live'].includes(pkg.stage)
  return (
    <div className="mx-auto max-w-sm space-y-3 pb-8" data-testid="package-page" data-stage={pkg.stage}>
      <div className="flex items-center gap-3">
        <RoundBtn icon={BackIcon} label="Back" onClick={() => nav(-1)} />
        <h1 className="min-w-0 flex-1 truncate font-display text-[20px] font-semibold uppercase">{first ? possessive(first) + ' ' + packageOccasionOf(pkg) : PACKAGE_TYPES[packageOccasionOf(pkg)].label}</h1>
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-brand text-brand-fg"><GiftIcon width="20" height="20" /></span>
      </div>
      <section className="rounded-[22px] border border-brand/25 bg-brand/[0.04] p-4 text-center" data-testid="package-confirmation">
        <span className={'mx-auto flex h-11 w-11 items-center justify-center rounded-full ' + (paid ? 'bg-brand text-brand-fg' : 'bg-white/10 text-white/70')}><CheckIcon width="22" height="22" /></span>
        <p className="mt-2 font-display text-[22px] font-bold uppercase">{paid ? 'Booked' : pkg.stage === 'awaiting_payment' ? 'Waiting for payment' : STAGE_LABEL[pkg.stage]}</p>
        <p className="font-display text-[15px] font-semibold uppercase text-brand">{ev.title}</p>
        <p className="text-[13px] text-white/60">{[evWhen(ev), ev.venue].filter(Boolean).join(' · ')}</p>
        <div className="mt-2 flex flex-wrap justify-center gap-1.5"><Chip tone="grey" icon={UsersIcon}>{(pkg.seats || []).length} entries</Chip>{pkg.honoree_name && <Chip tone="gold" icon={GiftIcon}>{pkg.honoree_name}</Chip>}</div>
        {paid && mine1?.view_id && <div className="mt-4 flex flex-col items-center" data-testid="package-qr"><LiveQr seat={{ seat_id: mine1.seat_id, view_id: mine1.view_id, seat_label: '1 of ' + pkg.seats.length }} size="h-[224px] w-[224px]" compact /><p className="mt-2 text-[12.5px] text-white/55">Your entry · 1 of {pkg.seats.length}. The other {pkg.seats.length - 1} you can send as invites</p></div>}
        {pkg.stage === 'awaiting_payment' && <p className="mt-3 text-[13px] text-white/55">If you just paid, this updates in a few seconds.</p>}
      </section>
      {pkg.stage !== 'cancelled' && pkg.stage !== 'refunded' && <PackageSteps pkg={pkg} />}
      {packageOverdue(pkg) && <p className="rounded-2xl bg-amber-400/10 px-3.5 py-2.5 text-[13px] text-amber-200 ring-1 ring-amber-400/30">Your flyer is taking longer than planned. The promoter has been reminded. It was due {dayLabel(pkg.due_by)}.</p>}
      <PackageFlyer pkg={pkg} onChange={(p) => p && setPkg(p)} />
      {pkg.stage === 'live' && pkg.share_slug && <PackagePromoCard pkg={pkg} />}
      {paid && (pkg.seats || []).length > 1 && (
        <section data-testid="package-invites">
          <h2 className="mb-1 font-display text-[16px] font-semibold uppercase">Share invites</h2>
          <p className="mb-2 text-[13px] leading-snug text-white/55">Every link holds <b>one</b> entry. The guest adds their name to claim it and gets their own QR. Links work until the night starts. A claimed entry can’t be sent again.</p>
          <ul className="space-y-2">{pkg.seats.map((s) => <SeatRow key={s.seat_id} pkg={pkg} seat={s} onChange={load} card={cards.bySeat.get(s.seat_id) || null} />)}</ul>
        </section>
      )}
      <div className="flex gap-2.5">
        <Link to={'/?focus=' + ev.id} className="flex h-12 flex-1 items-center justify-center rounded-2xl bg-white/[0.06] text-[15px] font-semibold ring-1 ring-white/10">Event page</Link>
        <Link to="/tickets" className="flex h-12 flex-1 items-center justify-center rounded-2xl bg-white/[0.06] text-[15px] font-semibold ring-1 ring-white/10">My Tickets</Link>
      </div>
    </div>
  )
}

function PackagePromoCard({ pkg }) {
  const url = birthdayShareUrl(pkg)
  const b = pkg.bucket || {}
  const total = Number(b.total ?? (pkg.seats || []).length ?? pkg.guests ?? 0)
  const claimed = Number(b.claimed ?? 0)
  const invited = Number(b.invited ?? 0)
  const host = Number(b.host ?? 1)
  const remaining = Number(b.remaining ?? Math.max(0, total - host - claimed - invited))
  const entered = Number(b.entered ?? 0)
  const opens = Number(pkg.share_opens ?? 0)
  const copy = async () => {
    try { await navigator.clipboard.writeText(url); showToast({ text: 'Event link copied', ms: 2500 }) } catch { showToast({ text: url, ms: 3500 }) }
  }
  return (
    <section className="space-y-3 rounded-[22px] border border-white/10 bg-white/[0.03] p-4" data-testid="package-promo-card">
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-display text-[16px] font-semibold uppercase">Your event link &amp; bucket</h2>
        <Chip tone="gold" icon={UsersIcon}>{total} max</Chip>
      </div>
      <div className="flex items-center gap-2 rounded-xl bg-white/[0.05] px-3 py-2 ring-1 ring-white/10">
        <span className="min-w-0 flex-1 truncate font-mono text-[12.5px] text-brand">{url.replace(/^https?:\/\//, '')}</span>
        <button type="button" onClick={copy} className="shrink-0 rounded-lg bg-brand px-2.5 py-1 text-[12px] font-bold text-brand-fg" data-testid="package-promo-copy">Copy</button>
        <Link to={'/' + pkg.share_slug} className="shrink-0 rounded-lg bg-white/10 px-2.5 py-1 text-[12px] font-semibold text-white">Open</Link>
      </div>
      <div className="grid grid-cols-3 gap-2 text-center">
        <div className="rounded-xl bg-white/[0.04] px-2 py-2"><p className="font-display text-[18px] font-bold text-white">{opens}</p><p className="text-[11px] text-white/55">Link opens</p></div>
        <div className="rounded-xl bg-white/[0.04] px-2 py-2"><p className="font-display text-[18px] font-bold text-brand">{host + claimed}/{total}</p><p className="text-[11px] text-white/55">Bucket used</p></div>
        <div className="rounded-xl bg-white/[0.04] px-2 py-2"><p className="font-display text-[18px] font-bold text-white">{entered}</p><p className="text-[11px] text-white/55">Checked in</p></div>
      </div>
      <p className="text-[12.5px] leading-snug text-white/55">
        {host} host · {claimed} claimed · {invited} invited · {remaining} left to send. Your package bucket is capped at {total} entries; other guests can reserve their own tickets for {pkg.event?.title || 'this event'} through your link.
      </p>
    </section>
  )
}
