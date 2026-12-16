import { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { supabase } from '../../lib/supabase'
import { useAuth } from '../../lib/auth'
import { getEventPackages, partyPhotoUrl, partyFlyerSend, partyCancel, ticketErrorText } from '../../lib/ticketApi'
import { uploadFlyerMedia } from '../../lib/flyerMediaBrowser'
import { Chip, RoundBtn, Empty } from '../../components/tix/TixUi'
import FlyerImage from '../../components/FlyerImage'
import { flyerSrc } from '../../lib/flyer'
import { showToast } from '../../lib/toast'
import { BackIcon, GiftIcon, DownloadIcon, SendIcon, ImageIcon, UsersIcon, ClockIcon, TrashIcon } from '../../components/Icons'
import { packageTiers, packageOf, perNightOf, packageCutoff, dayLabel, noteOf, STAGE_LABEL } from '../../lib/partyPackage'
import { usd } from '../../lib/ticketEngine'
import { evWhen } from '../../components/tix/TixUi'

// /me/events/<id>/packages (mockup 05): the promoter's list of Birthday Package bookings for one event. Sold / left / revenue, the tabs
// All · New · In review · Closed, and per booking: the guest's photo (a 5 minute private link: thumbnail and a full-size Download), the
// due date (red when overdue), what the host asked for, and the finished flyer: upload it here and send it for the host's approval.
// Only the event's owner or an admin gets data (the API checks he_can_manage).
const TABS = [['all', 'All'], ['processing', 'New'], ['flyer_review', 'In review'], ['closed', 'Closed']]
const inTab = (p, tab) => tab === 'all' || (tab === 'closed' ? ['live', 'cancelled', 'refunded'].includes(p.stage) : p.stage === tab)

function Thumb({ p }) {
  const [src, setSrc] = useState('')
  useEffect(() => {
    if (!p.has_photo) return undefined
    let live = true
    partyPhotoUrl(p.id, 'thumb').then((r) => { if (live) setSrc(r.url) }, () => {})
    return () => { live = false }
  }, [p.id, p.has_photo])
  return <span className="flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-white/10 text-white/40">{src ? <img src={src} alt="" className="h-full w-full object-cover" /> : <ImageIcon width="22" height="22" />}</span>
}

function Row({ p, onChange, noteLabel = 'Note' }) {
  const { user } = useAuth()
  const [busy, setBusy] = useState('')
  const file = useRef(null)
  const download = async () => {
    setBusy('dl')
    try { const r = await partyPhotoUrl(p.id, 'orig'); window.location.assign(r.url) } catch (e) { showToast({ text: ticketErrorText(e) }) }
    setBusy('')
  }
  const upload = async (f) => {
    if (!f) return
    setBusy('up')
    try {
      const up = await uploadFlyerMedia(supabase, f, { kind: 'image' }, { userId: user?.id || '' })
      const out = await partyFlyerSend(p.id, up.flyer_url)
      onChange(out.package || { ...p, stage: 'flyer_review' })
      showToast({ text: 'Sent to ' + (p.buyer?.name || 'the host') + ' for approval', ms: 3500 })
    } catch (e) { showToast({ text: e?.code ? ticketErrorText(e) : e?.message || 'Could not send the flyer' }) }
    setBusy('')
  }
  const cancel = async () => {
    if (!window.confirm('Cancel this booking? The guest is not refunded automatically.')) return
    setBusy('cancel')
    try { const out = await partyCancel(p.id); onChange(out.package || { ...p, stage: 'cancelled' }) } catch (e) { showToast({ text: ticketErrorText(e) }) }
    setBusy('')
  }
  const open = p.stage === 'processing' || p.stage === 'flyer_review'
  return (
    <li className="rounded-2xl bg-white/[0.04] p-3 ring-1 ring-white/10" data-testid="package-admin-row" data-stage={p.stage}>
      <div className="flex items-start gap-3">
        <Thumb p={p} />
        <span className="min-w-0 flex-1">
          <span className="block truncate font-display text-[16px] font-semibold uppercase">{p.honoree_name || 'Birthday'}</span>
          <span className="block truncate text-[12.5px] text-white/55">booked by {p.buyer?.name || 'a guest'}{p.honoree_birthday ? ' · birthday ' + p.honoree_birthday : ''}</span>
          <span className="mt-1 flex flex-wrap items-center gap-1.5">
            <Chip tone={p.overdue ? 'red' : p.stage === 'live' ? 'green' : p.stage === 'flyer_review' ? 'gold' : p.stage === 'processing' ? 'amber' : 'grey'} icon={p.overdue ? ClockIcon : undefined}>{p.overdue ? 'Overdue' : STAGE_LABEL[p.stage]}</Chip>
            {p.stage === 'processing' && p.due_by && <Chip tone={p.overdue ? 'red' : 'grey'}>Due {dayLabel(p.due_by)}</Chip>}
            <Chip tone="grey" icon={UsersIcon}>{(p.seats || []).length}</Chip>
            <Chip tone="green">{usd(p.amount_cents)}</Chip>
          </span>
        </span>
      </div>
      {p.note && <div className="mt-2 rounded-xl bg-brand/[0.07] px-3 py-2 ring-1 ring-brand/25" data-testid="package-admin-note"><p className="text-[11.5px] font-semibold text-brand">{noteLabel}</p><p className="mt-0.5 break-words text-[14px] leading-snug text-white/90">{p.note}</p></div>}
      {(p.seats || []).some((s) => s.label) && <p className="mt-2 text-[12.5px] leading-snug text-white/60">Party: {(p.seats || []).filter((s) => s.label).map((s) => s.label).join(', ')}.</p>}
      {!p.consent && <p className="mt-1 text-[12px] text-amber-300">No photo consent on this booking.</p>}
      {p.host_note && p.stage === 'processing' && <p className="mt-1 rounded-lg bg-amber-400/10 px-2.5 py-1.5 text-[12.5px] text-amber-200">The host asked for a change: {p.host_note}</p>}
      <div className="mt-2.5 flex flex-wrap gap-2">
        {p.has_photo ? <button type="button" onClick={download} disabled={busy === 'dl'} className="flex h-10 items-center gap-1.5 rounded-xl bg-brand px-3.5 text-[14px] font-bold text-brand-fg disabled:opacity-60" data-testid="package-photo-download"><DownloadIcon width="16" height="16" />Photo</button> : <span className="flex h-10 items-center text-[12.5px] text-white/40">Photo deleted</span>}
        {open && <>
          <button type="button" onClick={() => file.current?.click()} disabled={busy === 'up'} className="flex h-10 items-center gap-1.5 rounded-xl bg-white/[0.08] px-3.5 text-[14px] font-semibold ring-1 ring-brand/40 text-brand disabled:opacity-60" data-testid="package-flyer-upload"><SendIcon width="16" height="16" />{busy === 'up' ? 'Sending…' : p.stage === 'flyer_review' ? 'Send a new flyer' : 'Upload finished flyer'}</button>
          <input ref={file} type="file" accept="image/*" className="hidden" onChange={(e) => { upload(e.target.files?.[0]); e.target.value = '' }} />
          <button type="button" onClick={cancel} disabled={!!busy} aria-label="Cancel booking" className="ml-auto flex h-10 w-10 items-center justify-center rounded-xl bg-red-500/10 text-red-300 disabled:opacity-60"><TrashIcon width="16" height="16" /></button>
        </>}
      </div>
      {p.flyer?.url && (p.stage === 'flyer_review' || p.stage === 'live') && <div className="mt-2.5 flex items-center gap-2.5 rounded-xl bg-white/[0.04] p-2"><span className="block h-12 w-10 shrink-0 overflow-hidden rounded-md"><FlyerImage src={flyerSrc(p.flyer.url, { w: 160 })} alt="" className="h-full w-full object-cover" /></span><span className="text-[12.5px] text-white/60">{p.stage === 'live' ? 'Approved by the host. Live on the event page' : 'Waiting for the host to approve'}</span></div>}
    </li>
  )
}

export default function EventPackages() {
  const { id } = useParams()
  const nav = useNavigate()
  const { ready, user } = useAuth()
  const [ev, setEv] = useState(null)
  const [rows, setRows] = useState(null)
  const [error, setError] = useState('')
  const [tab, setTab] = useState('all')
  const load = useCallback(() => getEventPackages(id).then((r) => setRows(r.packages || []), (e) => { setError(e.status === 403 ? 'Only the event owner or an admin can see these.' : ticketErrorText(e)); setRows([]) }), [id])
  useEffect(() => { if (user) { load(); supabase.from('events').select('id, title, event_date, start_time, flyer_url, ticket_pricing_tiers').eq('id', id).limit(1).then(({ data }) => setEv(data?.[0] || null), () => {}) } }, [user, id, load])
  if (!ready) return <div className="skeleton mx-auto mt-6 h-64 max-w-md" />
  const swap = (p) => setRows((l) => (l || []).map((x) => (x.id === p.id ? { ...x, ...p, buyer: x.buyer, note: x.note, consent: x.consent } : x)))
  const tiers = packageTiers(typeof ev?.ticket_pricing_tiers === 'string' ? JSON.parse(ev.ticket_pricing_tiers) : ev?.ticket_pricing_tiers)
  const live = (rows || []).filter((p) => p.stage !== 'cancelled' && p.stage !== 'refunded')
  const noteLabelOf = (tierId) => { const t = tiers.find((x) => x.id === tierId); return t ? noteOf(packageOf(t)).label : 'Note' }   // the question the guest answered
  const cap = tiers.reduce((n, t) => n + (perNightOf(t) || 0), 0)
  const revenue = live.reduce((n, p) => n + (p.amount_cents || 0), 0)
  const count = (k) => (rows || []).filter((p) => inTab(p, k)).length
  const shown = (rows || []).filter((p) => inTab(p, tab))
  return (
    <div className="page-compact mx-auto pb-8" data-testid="event-packages">
      <div className="mb-3 flex items-center gap-3">
        <RoundBtn icon={BackIcon} label="Back" onClick={() => nav(-1)} />
        <h1 className="flex-1 font-display text-[22px] font-semibold">Birthday packages</h1>
        <span className="inline-flex items-center gap-1 rounded-full bg-brand/10 px-2 py-0.5 text-[10.5px] font-bold uppercase tracking-wide text-brand ring-1 ring-brand/35"><GiftIcon width="12" height="12" />Promoter</span>
      </div>
      {ev && <div className="mb-3 rounded-2xl bg-white/[0.04] p-3 ring-1 ring-white/10"><p className="font-display text-[16px] font-semibold uppercase">{ev.title}</p><p className="text-[12.5px] text-white/55">{evWhen(ev)}</p>
        {tiers.length > 0 && <p className="mt-1.5 flex items-center gap-1.5 text-[12.5px] text-brand"><ClockIcon width="14" height="14" />Bookings close {dayLabel(packageCutoff(ev.event_date))}. Each flyer is due 2 business days after booking.</p>}</div>}
      <div className="mb-3 grid grid-cols-3 gap-2 text-center" data-testid="package-stats">
        <div className="rounded-xl bg-white/[0.04] py-2 ring-1 ring-white/10"><p className="text-[11px] text-white/50">Sold</p><p className="font-display text-[20px] font-bold">{live.length}{cap ? <span className="text-[13px] font-normal text-white/45"> of {cap}</span> : null}</p></div>
        <div className="rounded-xl bg-white/[0.04] py-2 ring-1 ring-white/10"><p className="text-[11px] text-white/50">Left</p><p className="font-display text-[20px] font-bold">{cap ? Math.max(0, cap - live.length) : '·'}</p></div>
        <div className="rounded-xl bg-white/[0.04] py-2 ring-1 ring-white/10"><p className="text-[11px] text-white/50">Revenue</p><p className="font-display text-[20px] font-bold">{usd(revenue)}</p></div>
      </div>
      <div className="mb-3 grid grid-cols-4 gap-1 rounded-full bg-white/[0.06] p-1" role="tablist">
        {TABS.map(([k, label]) => <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={'flex h-10 items-center justify-center gap-1 rounded-full text-[13px] font-semibold ' + (tab === k ? 'bg-brand text-brand-fg' : 'text-white/70')}>{label}{count(k) > 0 && <span className={'min-w-[18px] rounded-full px-1 text-[11px] leading-[18px] ' + (tab === k ? 'bg-black/20' : 'bg-white/10')}>{count(k)}</span>}</button>)}
      </div>
      {error && <p className="mb-2 text-sm text-red-300" role="alert">{error}</p>}
      {!rows && !error && <div className="skeleton h-40" />}
      {rows && !shown.length && !error && <p className="py-8 text-center text-sm text-white/45">Nothing here</p>}
      <ul className="space-y-2">{shown.map((p) => <Row key={p.id} p={p} onChange={swap} noteLabel={noteLabelOf(p.tier_id)} />)}</ul>
      <p className="mt-4 text-center text-[11.5px] leading-snug text-white/40">Photos are private to the booking, the event owner and admins. They are deleted 90 days after the night.</p>
    </div>
  )
}
