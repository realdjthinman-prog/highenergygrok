import { useCallback, useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { getEventPasses, passManage, ticketErrorText } from '../../lib/ticketApi'
import { Chip, RoundBtn, Empty } from '../../components/tix/TixUi'
import { BackIcon, GiftIcon, PlusIcon, LinkIcon, ClipboardIcon, UsersIcon } from '../../components/Icons'
import { showToast } from '../../lib/toast'
import { dollars, headline, UNIT_LABEL, CANCEL_CONFIRM, isCancelled } from '../../lib/passes'
import ShareResults from '../../components/ShareResults'
import GuestCardName from '../../components/tix/GuestCardName'
import { useGuestCards } from '../../lib/accountApi'
import { PROFILES_MOCK } from '../../lib/profileApi'

// /me/events/<id>/passes: the event's passes (a manager sees every one, a promoter theirs). The giveaway meter is the discount given away against the event's
// limit. Each pass shows the chain: who made it, who holds a batch, which guest got which unit and whether they claimed and came in.
const tone = { held: 'grey', sent: 'amber', claimed: 'green', kept: 'gold', paying: 'amber', open: 'grey', expired: 'grey', void: 'red' }

function Tile({ label, value, testid }) { return <div className="rounded-xl bg-white/[0.04] py-2 text-center ring-1 ring-white/10" data-testid={testid}><p className="font-display text-[19px] font-bold leading-none">{value}</p><p className="mt-1 text-[10.5px] uppercase tracking-wide text-white/45">{label}</p></div> }

function PassCard({ p, onChange, cards }) {
  const unitCard = (u) => cards?.byUnit?.get(p.id + ':' + u.no) || null
  const nav = useNavigate()
  const [busy, setBusy] = useState('')
  const c = p.counts || {}
  const act = async (op) => { setBusy(op); try { await passManage(p.id, op); onChange() } catch (e) { showToast({ text: ticketErrorText(e) }) } setBusy('') }
  const cancel = async () => { if (!window.confirm(CANCEL_CONFIRM)) return; setBusy('cancel'); try { await passManage(p.id, 'cancel'); showToast({ text: 'Pass canceled and removed', ms: 2500 }); onChange() } catch (e) { showToast({ text: ticketErrorText(e) }) } setBusy('') }
  const copy = async (u) => { try { await navigator.clipboard.writeText(u); showToast({ text: 'Link copied', ms: 2000 }) } catch { showToast({ text: u }) } }
  const ended = p.status !== 'open'
  return (
    <li className="rounded-2xl bg-white/[0.04] p-3.5 ring-1 ring-white/10" data-testid="pass-row" data-kind={p.kind} data-status={p.status}>
      <div className="flex items-start justify-between gap-2">
        <span className="min-w-0"><span className="block truncate font-display text-[17px] font-semibold uppercase">{p.label}</span><span className="block text-[12.5px] text-white/55">{p.tier_name || 'Ticket'} · {headline(p)}</span></span>
        <span className="flex flex-col items-end gap-1"><Chip tone={p.kind === 'bundle' ? 'gold' : 'grey'} icon={p.kind === 'bundle' ? GiftIcon : p.kind === 'link' ? LinkIcon : UsersIcon}>{p.kind === 'link' ? 'Link' : p.kind === 'bundle' ? 'Batch' : 'Per person'}</Chip>{isCancelled(p) ? <Chip tone="red">Canceled</Chip> : ended && <Chip tone="red">{p.status}</Chip>}</span>
      </div>
      <div className="mt-3 grid grid-cols-5 gap-1.5">
        <Tile label="Issued" value={c.qty ?? p.qty} testid="t-issued" /><Tile label="Held" value={(c.held || 0) + (c.pool || 0)} testid="t-held" /><Tile label="Sent" value={c.sent || 0} testid="t-sent" /><Tile label="Claimed" value={c.claimed || 0} testid="t-claimed" /><Tile label="In" value={c.scanned || 0} testid="t-scanned" />
      </div>
      {p.kind === 'bundle' && (
        <div className="mt-3 rounded-xl bg-black/25 p-2.5 ring-1 ring-white/10" data-testid="pass-chain">
          <p className="text-[12.5px]"><span className="font-semibold text-brand">You</span> → <span className="font-semibold">{p.holder?.name || 'waiting for the holder'}</span>{p.holder?.name ? ' (holds ' + (p.qty) + ')' : ''}</p>
          {(p.units || []).map((u) => (
            <p key={u.no} className="mt-1.5 flex items-center justify-between gap-2 border-t border-white/10 pt-1.5 text-[12.5px]" data-testid="chain-unit"><span className="flex min-w-0 items-center gap-1 text-white/70">{u.no}. <GuestCardName card={u.name ? unitCard(u) : null} fallback={u.name || '—'} size={16} /></span><span className="flex items-center gap-1.5">{u.entered && <Chip tone="green">In</Chip>}<Chip tone={tone[u.state] || 'grey'}>{UNIT_LABEL[u.state] || u.state}</Chip></span></p>
          ))}
        </div>
      )}
      {p.kind === 'person' && (p.units || []).length > 0 && (
        <div className="mt-3 rounded-xl bg-black/25 p-2.5 ring-1 ring-white/10">{p.units.map((u) => <p key={u.no} className="flex items-center justify-between gap-2 py-0.5 text-[12.5px]"><span className="flex min-w-0 items-center gap-1 text-white/70">{u.no}. <GuestCardName card={u.name ? unitCard(u) : null} fallback={u.name || 'Not claimed'} size={16} /></span><Chip tone={tone[u.state] || 'grey'}>{UNIT_LABEL[u.state] || u.state}</Chip></p>)}</div>
      )}
      {p.kind === 'link' && (p.links || []).slice(0, 1).map((l) => <button key={l.token} type="button" onClick={() => copy(l.url)} className="mt-3 flex w-full items-center justify-between gap-2 rounded-xl bg-black/25 px-3 py-2 text-left ring-1 ring-white/10"><span className="truncate font-mono text-[12.5px] text-brand">{l.url.replace(/^https?:\/\//, '')}</span><ClipboardIcon width="16" height="16" className="shrink-0 text-white/55" /></button>)}
      <p className="mt-2 text-[12px] text-white/45">{dollars(c.collected_cents || 0)} collected · {dollars(c.discount_cents || 0)} discount given</p>
      <div className="mt-3 flex gap-2">
        <button type="button" onClick={() => nav('/me/passes/stats/' + p.id)} className="flex h-10 flex-1 items-center justify-center rounded-xl bg-brand text-[14px] font-bold text-brand-fg" data-testid="pass-stats-open">Stats</button>
        {p.status === 'open' && <button type="button" disabled={!!busy} onClick={() => act('pause')} className="h-10 rounded-xl bg-white/[0.08] px-4 text-[14px] font-semibold ring-1 ring-white/10 disabled:opacity-50">Pause</button>}
        {p.status === 'paused' && <button type="button" disabled={!!busy} onClick={() => act('resume')} className="h-10 rounded-xl bg-white/[0.08] px-4 text-[14px] font-semibold ring-1 ring-white/10 disabled:opacity-50">Resume</button>}
        {!['closed', 'expired'].includes(p.status) && <button type="button" disabled={!!busy} onClick={() => { if (window.confirm('Close this pass? Unclaimed passes are released.')) act('close') }} className="h-10 rounded-xl bg-red-500/10 px-4 text-[14px] font-semibold text-red-300 ring-1 ring-red-400/30 disabled:opacity-50">Close</button>}
        {!isCancelled(p) && <button type="button" disabled={!!busy} onClick={cancel} className="h-10 rounded-xl bg-red-500/10 px-4 text-[14px] font-semibold text-red-300 ring-1 ring-red-400/30 disabled:opacity-50" data-testid="pass-cancel">Cancel</button>}
      </div>
    </li>
  )
}

export default function EventPasses() {
  const { id } = useParams()
  const nav = useNavigate()
  const [d, setD] = useState(null)
  const [err, setErr] = useState('')
  const [showCanceled, setShowCanceled] = useState(false)
  const load = useCallback(() => getEventPasses(id).then(setD, (e) => setErr(e.status === 403 ? 'forbidden' : 'error')), [id])
  // guest cards (user profiles phase 2): claimed units show the guest's display name and picture once the SQL is live
  const cards = useGuestCards('passes', id, PROFILES_MOCK && d ? (d.passes || []).flatMap(p => (p.units || []).filter(u => u.name).map(u => ({ seat_id: p.id + ':' + u.no, pass_id: p.id, unit_no: u.no }))) : null)
  useEffect(() => { load() }, [load])
  if (err) return <Empty title={err === 'forbidden' ? 'Not your event' : 'Could not open this'}>{err === 'forbidden' ? 'Only the event’s owner or an admin sees its passes.' : 'Check your connection and try again.'}</Empty>
  if (!d) return <div className="page-compact mx-auto py-6" aria-busy="true"><div className="skeleton h-80" /></div>
  const all = d.passes || []; const canceled = all.filter(isCancelled); const shown = showCanceled ? all : all.filter((p) => !isCancelled(p))
  const g = d.giveaway || {}; const cap = g.cap_cents || 0; const used = g.committed_cents || 0
  const pct = cap ? Math.min(100, Math.round((used * 100) / cap)) : 0
  return (
    <div className="page-compact mx-auto pb-8" data-testid="event-passes">
      <div className="mb-3 flex items-center gap-3"><RoundBtn icon={BackIcon} label="Back" onClick={() => nav(-1)} /><h1 className="flex-1 font-display text-[22px] font-semibold">Passes</h1>
        <Link to={'/me/events/' + id + '/passes/new'} className="inline-flex h-10 items-center gap-1.5 rounded-full bg-brand px-4 text-[14px] font-bold text-brand-fg" data-testid="pass-new-link"><PlusIcon width="16" height="16" />New</Link></div>
      <div className="mb-3 rounded-2xl bg-white/[0.04] p-3.5 ring-1 ring-white/10" data-testid="giveaway-meter">
        <div className="flex items-center justify-between text-[13px]"><span className="font-semibold">Giveaway limit</span><span className="text-white/60">{dollars(used)} of {dollars(cap)}</span></div>
        <div className="mt-2 h-2 overflow-hidden rounded-full bg-white/10"><div className={'h-full rounded-full ' + (pct >= 100 ? 'bg-red-400' : 'bg-brand')} style={{ width: pct + '%' }} /></div>
        <p className="mt-2 text-[12px] text-white/45">Open passes count every unit; a closed or expired pass counts only what was claimed. {d.settings?.one_comp ? 'One free pass per account per event.' : ''}</p>
      </div>
      {all.length === 0 ? <Empty title="No passes yet">Make a pass link with a price for a partner, or a batch for a DJ to hand out.</Empty>
        : shown.length === 0 ? <Empty title="No active passes">Every pass here was canceled.</Empty>
        : <ul className="space-y-3">{shown.map((p) => <PassCard cards={cards} key={p.id} p={p} onChange={load} />)}</ul>}
      {canceled.length > 0 && <button type="button" onClick={() => setShowCanceled((v) => !v)} className="mt-3 w-full text-center text-[12.5px] text-white/45 underline" data-testid="toggle-canceled">{showCanceled ? 'Hide canceled passes' : 'Show ' + canceled.length + ' canceled pass' + (canceled.length === 1 ? '' : 'es')}</button>}
      <div className="mt-3"><ShareResults mode="mine" eventId={id} days={90} title="What your shares brought in" /></div>
    </div>
  )
}
