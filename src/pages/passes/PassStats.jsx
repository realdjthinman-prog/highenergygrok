import { useCallback, useEffect, useState } from 'react'
import { useNavigate, useParams, useLocation } from 'react-router-dom'
import { useAuth } from '../../lib/auth'
import { getPassStats, passManage, passPartner, ticketErrorText } from '../../lib/ticketApi'
import { Chip, RoundBtn, Empty, evWhen, Spinner } from '../../components/tix/TixUi'
import { ClaimSignIn } from '../tix/Claim'
import { BackIcon, ClipboardIcon, EyeIcon } from '../../components/Icons'
import { showToast } from '../../lib/toast'
import { dollars, headline, partnerKey, countUnits, UNIT_LABEL, CANCEL_CONFIRM, isCancelled } from '../../lib/passes'
import ShareLinkRow from '../../components/ShareLinkRow'
import { ticketShareLine, passDeal } from '../../lib/ticketShareText'
import { passRef } from '../../lib/shareAttribution'
import GuestCardName from '../../components/tix/GuestCardName'
import { useGuestCards } from '../../lib/accountApi'
import { PROFILES_MOCK } from '../../lib/profileApi'

// /me/passes/stats/<id>: one deal's numbers. The owner (and an admin) sees names, every link and the controls. A partner (the link's person, e.g. Benga) opens the
// stats key the owner shared at /pass-stats?k=...: it is READ ONLY: counts, revenue, and first names only. The server decides what a viewer may see.
const tone = { paid: 'green', comp: 'green', free: 'green', pending: 'amber', refunded: 'red' }

function Bars({ days }) {
  const max = Math.max(1, ...days.map((d) => d.claims))
  return (
    <div className="flex h-24 items-end gap-1" data-testid="claims-by-day">
      {days.length === 0 && <p className="m-auto text-[12.5px] text-white/40">No claims yet</p>}
      {days.map((d) => <div key={d.day} className="flex flex-1 flex-col items-center gap-1"><span className="text-[10px] text-white/60">{d.claims}</span><span className="w-full rounded-t bg-brand" style={{ height: Math.max(4, Math.round((d.claims / max) * 64)) + 'px' }} /><span className="text-[9.5px] text-white/40">{String(d.day).slice(5)}</span></div>)}
    </div>
  )
}

export default function PassStats() {
  const { id } = useParams()
  const nav = useNavigate()
  const [d, setD] = useState(null)
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState('')
  const load = useCallback(() => getPassStats(id).then(setD, (e) => setErr(e.status === 403 || e.status === 404 ? 'forbidden' : 'error')), [id])
  useEffect(() => { load() }, [load])
  // guest cards (user profiles phase 2): the guest's display name and picture for the pass's maker / the event's owner, once the SQL is live
  const cards = useGuestCards('pass', id, PROFILES_MOCK && d ? (d.claims || []).map((x, i) => ({ seat_id: x.seat_id, pass_id: id, unit_no: i + 1 })) : null)
  if (err) return <Empty title={err === 'forbidden' ? 'Not available' : 'Could not open this'}>{err === 'forbidden' ? 'These stats are only for the person who made the link, an admin, or the partner it was shared with.' : 'Check your connection and try again.'}</Empty>
  if (!d) return <div className="page-compact mx-auto py-6" aria-busy="true"><div className="skeleton h-80" /></div>
  const { pass, counts: c, event: ev, claims = [], by_day: days = [], links, units } = d
  const owner = d.role === 'owner'
  const act = async (op) => { setBusy(op); try { await passManage(id, op); await load() } catch (e) { showToast({ text: ticketErrorText(e) }) } setBusy('') }
  const cancel = async () => { if (!window.confirm(CANCEL_CONFIRM)) return; setBusy('cancel'); try { await passManage(id, 'cancel'); showToast({ text: 'Pass canceled', ms: 2500 }); if (window.history.length > 1) nav(-1); else await load() } catch (e) { showToast({ text: ticketErrorText(e) }) } setBusy('') }
  const copy = async (u, msg) => { try { await navigator.clipboard.writeText(u); showToast({ text: msg, ms: 2000 }) } catch { showToast({ text: u }) } }
  const origin = window.location.origin
  const partnerUrl = owner && pass.view_token ? origin + '/pass-stats?k=' + pass.view_token : ''
  const mainLink = (links || []).find((l) => l.kind === 'multi')
  const mainKey = mainLink ? new URL(mainLink.url, window.location.origin).pathname.split('/').pop() : ''
  const u = countUnits(units)
  return (
    <div className="page-compact mx-auto pb-8" data-testid="pass-stats" data-role={d.role}>
      <div className="mb-3 flex items-center gap-3"><RoundBtn icon={BackIcon} label="Back" onClick={() => nav(-1)} /><h1 className="min-w-0 flex-1 truncate font-display text-[22px] font-semibold">{pass.label}</h1>
        {!owner && <Chip tone="grey" icon={EyeIcon}>View only</Chip>}</div>
      <div className="rounded-2xl bg-white/[0.04] p-3.5 ring-1 ring-white/10">
        <div className="flex items-center justify-between gap-2"><span className="font-display text-[15px] font-semibold uppercase">{ev?.title}</span><Chip tone={pass.status === 'open' && !isCancelled(pass) ? 'green' : 'red'}>{isCancelled(pass) ? 'canceled' : pass.status}</Chip></div>
        <p className="text-[12.5px] text-white/55">{ev ? evWhen(ev) : ''} · {pass.tier_name || 'Ticket'} · {headline(pass)} (regular {dollars(pass.face_cents)})</p>
        {mainLink && <button type="button" onClick={() => copy(mainLink.url, 'Link copied')} className="mt-2 flex w-full items-center justify-between rounded-xl bg-black/25 px-3 py-2 ring-1 ring-white/10"><span className="truncate font-mono text-[12.5px] text-brand">{mainLink.url.replace(/^https?:\/\//, '')}</span><ClipboardIcon width="16" height="16" className="text-white/55" /></button>}
        {owner && mainLink && (
          <div className="mt-2.5" data-testid="pass-share">
            <p className="mb-1.5 text-[12px] text-white/50">Share this link. Each button is tracked, so you can see which one brings people.</p>
            <ShareLinkRow path={new URL(mainLink.url, window.location.origin).pathname} text={[pass.label, ev?.title].filter(Boolean).join(' · ')} message={ticketShareLine({ name: mainLink.recipient_name, deal: passDeal(pass) })} campaign={ev?.slug || ev?.title || 'pass'} eventId={ev?.id || null} refCode={passRef(pass.slug || (/^[0-9a-f]{32}$/i.test(mainKey) ? '' : mainKey))} />
          </div>
        )}
      </div>
      <div className="mt-3 grid grid-cols-3 gap-2" data-testid="stat-tiles">
        {[['Opens', pass.opens ?? 0, 'opens'], ['Claims', c.claimed, 'claims'], ['Revenue', dollars(c.collected_cents), 'revenue'], ['Discount', dollars(c.discount_cents), 'discount'], ['Left', Math.max(0, pass.qty - c.claimed), 'left'], ['Scanned', c.scanned, 'scanned']].map(([k, v, t]) => <div key={k} className="rounded-xl bg-white/[0.04] py-2.5 text-center ring-1 ring-white/10" data-testid={'stat-' + t}><p className="font-display text-[22px] font-bold leading-none">{v}</p><p className="mt-1 text-[10.5px] uppercase tracking-wide text-white/45">{k}</p></div>)}
      </div>
      <div className="mt-3 rounded-2xl bg-white/[0.04] p-3.5 ring-1 ring-white/10"><p className="mb-2 text-[13px] font-semibold">Claims per day</p><Bars days={days} /></div>
      {units && units.length > 0 && <p className="mt-3 text-[12.5px] text-white/55">{u.claimedAll} claimed of {units.length}{u.sent ? ' · ' + u.sent + ' sent, waiting' : ''}{u.held ? ' · ' + u.held + ' not sent yet' : ''}</p>}
      <div className="mt-3 rounded-2xl bg-white/[0.04] p-3.5 ring-1 ring-white/10" data-testid="claims-list">
        <p className="mb-2 text-[13px] font-semibold">{owner ? 'Who claimed' : 'Who claimed (first names)'}</p>
        {claims.length === 0 && <p className="text-[12.5px] text-white/40">No claims yet</p>}
        <ul className="divide-y divide-white/10">{claims.map((x) => <li key={x.seat_id} className="flex items-center justify-between gap-2 py-2 text-[13.5px]" data-testid="claim-row"><span className="min-w-0 truncate"><GuestCardName card={cards.bySeat.get(x.seat_id) || null} fallback={x.name || 'Guest'} />{x.via && <span className="text-white/45"> · via {x.via}</span>}</span><span className="flex shrink-0 items-center gap-1.5">{x.entered && <Chip tone="green">In</Chip>}<Chip tone={tone[x.status] || 'grey'}>{x.paid_cents > 0 ? dollars(x.paid_cents) : x.status === 'pending' ? 'Paying' : 'Free'}</Chip></span></li>)}</ul>
      </div>
      {owner && units && units.length > 0 && (
        <div className="mt-3 rounded-2xl bg-white/[0.04] p-3.5 ring-1 ring-white/10"><p className="mb-1 text-[13px] font-semibold">Passes</p>{units.map((x) => <p key={x.no} className="flex items-center justify-between gap-2 py-1 text-[13px]"><span className="flex min-w-0 items-center gap-1 text-white/70">{x.no}. <GuestCardName card={x.name ? cards.byUnit.get(id + ':' + x.no) || null : null} fallback={x.name || '—'} size={16} /></span><Chip tone="grey">{UNIT_LABEL[x.state] || x.state}</Chip></p>)}</div>
      )}
      {owner && (
        <div className="mt-3 space-y-2">
          {partnerUrl && <button type="button" onClick={() => copy(partnerUrl, 'Stats link copied')} className="flex h-12 w-full items-center justify-center gap-2 rounded-2xl bg-white/[0.06] text-[15px] font-semibold ring-1 ring-white/10" data-testid="partner-link"><EyeIcon width="18" height="18" />Copy the read-only stats link for {pass.label}</button>}
          {partnerUrl && pass.partner_linked && <button type="button" disabled={!!busy} onClick={() => act('reset_partner')} className="h-10 w-full text-[13px] text-white/50 underline">Remove the partner’s access</button>}
          <div className="flex gap-2">
            {pass.status === 'open' && !isCancelled(pass) && <button type="button" disabled={!!busy} onClick={() => act('pause')} className="h-11 flex-1 rounded-xl bg-white/[0.08] text-[14px] font-semibold ring-1 ring-white/10">Pause link</button>}
            {pass.status === 'paused' && !isCancelled(pass) && <button type="button" disabled={!!busy} onClick={() => act('resume')} className="h-11 flex-1 rounded-xl bg-white/[0.08] text-[14px] font-semibold ring-1 ring-white/10">Resume link</button>}
            {!['closed', 'expired'].includes(pass.status) && !isCancelled(pass) && <button type="button" disabled={!!busy} onClick={() => { if (window.confirm('Close this pass? Unclaimed passes are released.')) act('close') }} className="h-11 flex-1 rounded-xl bg-red-500/10 text-[14px] font-semibold text-red-300 ring-1 ring-red-400/30">Close</button>}
          </div>
          {!isCancelled(pass) && <button type="button" disabled={!!busy} onClick={cancel} className="h-11 w-full rounded-xl bg-red-500/10 text-[14px] font-semibold text-red-300 ring-1 ring-red-400/30 disabled:opacity-50" data-testid="pass-cancel">Cancel pass and remove it from the list</button>}
          {isCancelled(pass) && <p className="text-center text-[12.5px] text-white/45" data-testid="pass-canceled-note">This pass was canceled. Its links say “This pass has been canceled”.</p>}
        </div>
      )}
      {!owner && <p className="mt-4 text-center text-[11.5px] text-white/35">Read only. Prices and passes can only be changed by the person who made the link.</p>}
    </div>
  )
}

// /pass-stats?k=<32 characters>: the key a promoter shares with their partner. Sign in, the account becomes the deal's read-only partner, and the stats open.
export function PassPartner() {
  const { search, pathname } = useLocation()
  const nav = useNavigate()
  const { ready, user } = useAuth()
  const key = partnerKey(search)
  const [err, setErr] = useState('')
  useEffect(() => {
    if (!ready || !user || !key) return
    let live = true
    passPartner(key).then((r) => { if (live) nav('/me/passes/stats/' + r.pass_id, { replace: true }) }, (e) => { if (live) setErr(e.status === 404 ? 'bad' : ticketErrorText(e)) })
    return () => { live = false }
  }, [ready, user?.id, key]) // eslint-disable-line react-hooks/exhaustive-deps
  if (!key || err === 'bad') return <Empty title="This stats link isn’t valid">Ask the person who made your link to send it again.</Empty>
  if (err) return <Empty title="Could not open the stats">{err}</Empty>
  if (!ready) return <div className="py-16 text-center"><Spinner /></div>
  if (!user) return <div className="mx-auto max-w-sm pt-6"><h1 className="font-display text-[24px] font-semibold">Your link’s stats</h1><p className="text-[13.5px] text-white/55">Sign in to see how your link is doing. You can only look, not change anything.</p><ClaimSignIn next={pathname + search} title="Sign in to see your stats" sub="Counts and revenue, read only" /></div>
  return <div className="py-16 text-center" aria-busy="true"><Spinner /></div>
}
