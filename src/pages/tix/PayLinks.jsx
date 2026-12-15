import { useEffect, useState } from 'react'
import { pt } from '../../lib/pointerCopy'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useAuth } from '../../lib/auth'
import { closeLink, createLink, getLinkPayments, getMyLinks, refundSeats, ticketErrorText } from '../../lib/ticketApi'
import FloatSheet from '../../components/FloatSheet'
import { usd, toCents, initials, payLinkUrl } from '../../lib/ticketEngine'
import { shareLink } from '../../lib/share'
import { copyText } from '../../lib/clipboard'
import { showToast } from '../../lib/toast'
import { Chip, GoldButton, RoundBtn, Stepper, Empty, whenPaid } from '../../components/tix/TixUi'
import { ChevronRightIcon, BackIcon, PlusIcon, ShieldIcon, PencilIcon, NoteIcon, DollarIcon, TicketIcon, UsersIcon, CalendarIcon, ScanIcon, LinkIcon, InfoIcon, InfinityIcon, ShareIcon, ClipboardIcon, BanIcon, CardIcon, RefundIcon, ListIcon } from '../../components/Icons'

// Pay links (invoices), ADMIN ONLY for now (user, 2026-12-09): /admin/pay-links (tix-17), /admin/pay-links/new (tix-16),
// /admin/pay-links/<id> (tix-18). Non-admins get no entry point anywhere (the menu hides it) and this screen says so if typed in.
// All money goes to the platform Stripe (test mode today). Refunds are admin-only.
const AdminBadge = () => <span className="inline-flex items-center gap-1 rounded-full bg-brand/10 px-2 py-0.5 text-[10.5px] font-bold uppercase tracking-wide text-brand ring-1 ring-brand/35"><ShieldIcon width="12" height="12" />Admin</span>
const STATUS = { open: ['Open', 'green'], sold_out: ['Sold out', 'gold'], closed: ['Closed', 'grey'], expired: ['Expired', 'grey'] }

function useAdminGate() {
  const { ready, isAdmin } = useAuth()
  if (!ready) return <div className="skeleton mx-auto mt-6 h-64 max-w-md" />
  if (!isAdmin) return <Empty title="Admins only">Pay links aren’t available on this account.</Empty>
  return null
}

export function PayLinkList() {
  const gate = useAdminGate()
  const nav = useNavigate()
  const [d, setD] = useState(null)
  const [error, setError] = useState('')
  useEffect(() => { if (!gate) getMyLinks().then(setD, e => setError(ticketErrorText(e))) }, [gate === null]) // eslint-disable-line react-hooks/exhaustive-deps
  if (gate) return gate
  const t = d?.totals
  return (
    <div className="page-compact mx-auto pb-8" data-testid="pay-links">
      <div className="mb-4 flex items-center gap-3">
        <RoundBtn icon={BackIcon} label="Back" onClick={() => nav(-1)} />
        <h1 className="flex-1 font-display text-[22px] font-semibold">Pay links</h1>
        <AdminBadge />
        <Link to="/admin/pay-links/new" aria-label="New pay link" className="flex h-11 w-11 items-center justify-center rounded-full bg-brand text-brand-fg" data-testid="pay-link-new"><PlusIcon width="22" height="22" /></Link>
      </div>
      {error && <p className="text-sm text-red-300" role="alert">{error}</p>}
      {!d && !error && <div className="skeleton h-40" />}
      {t && (
        <div className="mb-3 grid grid-cols-3 gap-2">
          {[[CardIcon, usd(t.paid_cents), 'PAID'], [TicketIcon, t.sold, 'SOLD'], [RefundIcon, usd(t.refunded_cents), 'REFUNDED']].map(([I, n, l]) => (
            <div key={l} className="rounded-2xl bg-white/[0.05] p-3 ring-1 ring-white/10"><I width="16" height="16" className="text-brand" /><p className="mt-1 font-display text-[20px] font-bold">{n}</p><p className="text-[10.5px] tracking-wide text-white/45">{l}</p></div>
          ))}
        </div>
      )}
      <ul className="space-y-2.5">
        {(d?.links || []).map(l => {
          const [st, tone] = STATUS[l.status] || STATUS.closed
          const pct = l.quantity_total ? Math.min(100, Math.round(((l.quantity_total - (l.quantity_left ?? 0)) / l.quantity_total) * 100)) : 0
          const dead = l.status === 'closed' || l.status === 'expired'
          return (
            <li key={l.id} className={`rounded-2xl bg-white/[0.04] p-3.5 ring-1 ring-white/10 ${dead ? 'opacity-60' : ''}`} data-testid="pay-link-row">
              <Link to={`/admin/pay-links/${l.id}`} className="block">
                <div className="flex items-start justify-between gap-2"><div className="min-w-0"><p className="truncate text-[16px] font-semibold">{l.title}</p><p className="text-[12px] text-white/45">/pay/{l.slug}</p></div><Chip tone={tone}>{st}</Chip></div>
                <div className="mt-3 flex items-center gap-3"><div className="h-1.5 flex-1 overflow-hidden rounded-full bg-white/10"><div className="h-full rounded-full bg-brand" style={{ width: `${pct}%` }} /></div><span className="text-[12px] text-white/50">{l.paid_count} paid</span><span className="font-bold">{usd(l.paid_cents)}</span></div>
              </Link>
              <div className="mt-3 flex items-center gap-2">
                <IconBtn icon={ClipboardIcon} label="Copy link" onClick={async () => showToast({ text: (await copyText(l.url || payLinkUrl(window.location.origin, l.slug))) ? 'Link copied' : 'Could not copy', ms: 2500 })} />
                <IconBtn icon={ShareIcon} label="Share link" gold onClick={() => shareLink({ title: l.title, url: l.url || payLinkUrl(window.location.origin, l.slug) })} />
                {l.admits_entry && <IconBtn icon={ScanIcon} label="Scan for this link" onClick={() => nav(`/door/link/${l.id}`)} />}
                <span className="flex-1" />
                <CloseBtn link={l} onDone={(nl) => setD(x => ({ ...x, links: x.links.map(y => (y.id === nl.id ? { ...y, ...nl } : y)) }))} />
              </div>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
const IconBtn = ({ icon: I, label, onClick, gold, disabled }) => (
  <button type="button" onClick={onClick} aria-label={label} disabled={disabled} className={`flex h-10 w-10 items-center justify-center rounded-full disabled:opacity-35 ${gold ? 'bg-brand/15 text-brand' : 'bg-white/[0.07] text-white/75'}`}><I width="18" height="18" /></button>
)
function CloseBtn({ link, onDone }) {
  const closed = link.status === 'closed'
  return <IconBtn icon={BanIcon} label={closed ? 'Closed' : 'Close link'} disabled={closed || link.status === 'expired'} onClick={async () => {
    if (!window.confirm(`Close ${link.title}? New payments stop.`)) return
    try { const out = await closeLink(link.id); onDone(out.link) } catch (e) { showToast({ text: ticketErrorText(e) }) }
  }} />
}

export function PayLinkNew() {
  const gate = useAdminGate()
  const nav = useNavigate()
  const [f, setF] = useState({ title: '', description: '', price: '', qty: 1, unlimited: false, max: '2', date: '', admits: false })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [made, setMade] = useState(null)
  if (gate) return gate
  const set = (k, v) => setF(x => ({ ...x, [k]: v }))
  const cents = toCents(f.price)
  const bad = !f.title.trim() ? 'Add a title' : cents === null || cents < 50 ? 'Price must be at least $0.50' : cents > 50000 ? 'Cap $500 per payer' : ''
  const submit = async () => {
    if (bad) { setError(bad); return }
    setBusy(true); setError('')
    try {
      const out = await createLink({ title: f.title.trim(), description: f.description.trim(), price_cents: cents, quantity_total: f.unlimited ? null : f.qty, max_per_payer: Number(f.max) || 1, date: f.date || null, expires_at: null, admits_entry: f.admits, slug: null })
      setMade(out.link)
    } catch (e) { setError(ticketErrorText(e)) }
    setBusy(false)
  }
  if (made) {
    const url = made.url || payLinkUrl(window.location.origin, made.slug)
    return (
      <div className="page-compact mx-auto py-10 text-center" data-testid="pay-link-made">
        <span className="mx-auto flex h-20 w-20 items-center justify-center rounded-full bg-brand text-brand-fg"><LinkIcon width="34" height="34" /></span>
        <h1 className="mt-4 font-display text-[26px] font-semibold">Link ready</h1>
        <p className="mt-1 font-mono text-[13px] text-white/60">/pay/{made.slug}</p>
        <div className="mt-8 space-y-2">
          <GoldButton icon={ShareIcon} onClick={() => shareLink({ title: made.title, url })}>Share</GoldButton>
          <button type="button" onClick={() => nav('/admin/pay-links')} className="flex h-12 w-full items-center justify-center gap-2 rounded-2xl bg-white/[0.06] ring-1 ring-white/10"><ListIcon width="18" height="18" />Pay links</button>
        </div>
      </div>
    )
  }
  const lab = (I, t, extra) => <p className="mb-1.5 flex items-center gap-2 px-0.5 text-[11px] font-medium uppercase tracking-wide text-white/45"><I width="15" height="15" className="text-brand" />{t}{extra}</p>
  const field = 'min-h-[52px] w-full rounded-2xl bg-white/[0.07] px-4 text-[16px] outline-none ring-1 ring-white/10 placeholder:text-white/30 focus:ring-brand/60'
  return (
    <div className="page-compact mx-auto pb-8" data-testid="pay-link-form">
      <div className="mb-4 flex items-center gap-3"><RoundBtn icon={BackIcon} label="Back" onClick={() => nav(-1)} /><h1 className="flex-1 font-display text-[22px] font-semibold">New pay link</h1><AdminBadge /></div>
      <div className="space-y-4">
        <div>{lab(PencilIcon, 'Title')}<input value={f.title} onChange={e => set('title', e.target.value)} maxLength={120} className={field} placeholder="What it’s for" data-testid="pl-title" /></div>
        <div>{lab(NoteIcon, 'Description')}<textarea value={f.description} onChange={e => set('description', e.target.value)} maxLength={1000} rows={3} className={`${field} py-3`} placeholder="Optional" /></div>
        <div className="flex gap-2.5">
          <div className="w-[42%]">{lab(DollarIcon, 'Price')}<div className="relative"><span className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 font-bold text-brand">$</span><input type="number" inputMode="decimal" min="0.5" step="any" value={f.price} onChange={e => set('price', e.target.value)} className={`${field} pl-9 font-bold`} placeholder="0" data-testid="pl-price" /></div></div>
          <div className="flex-1">{lab(TicketIcon, 'Quantity')}
            <div className="flex min-h-[52px] items-center justify-between rounded-2xl bg-white/[0.07] px-2 ring-1 ring-white/10">
              {f.unlimited ? <span className="pl-2 text-white/70">No limit</span> : <Stepper value={f.qty} onChange={v => set('qty', v)} min={1} max={10000} label="quantity" />}
              <button type="button" onClick={() => set('unlimited', !f.unlimited)} aria-pressed={f.unlimited} aria-label="No limit" className={`flex h-9 w-9 items-center justify-center rounded-full ${f.unlimited ? 'bg-brand text-brand-fg' : 'bg-white/10 text-white/60'}`}><InfinityIcon width="18" height="18" /></button>
            </div>
          </div>
        </div>
        <div className="flex gap-2.5">
          <div className="flex-1">{lab(UsersIcon, 'Max per payer')}<input type="number" inputMode="numeric" min="1" max="10" value={f.max} onChange={e => set('max', e.target.value)} className={field} /></div>
          <div className="flex-1">{lab(CalendarIcon, 'Date', <span className="normal-case tracking-normal text-white/30">optional</span>)}<input type="date" value={f.date} onChange={e => set('date', e.target.value)} className={field} /></div>
        </div>
        <label className="flex items-center gap-3 rounded-2xl bg-white/[0.05] px-3.5 py-3 ring-1 ring-white/10">
          <span className="flex h-10 w-10 items-center justify-center rounded-full bg-white/10 text-brand"><ScanIcon width="20" height="20" /></span>
          <span className="flex-1"><span className="block font-semibold">Admit entry</span><span className="block text-[12px] text-white/45">{f.admits ? 'On · QR is scanned at the door' : 'Off · QR is a receipt only'}</span></span>
          <input type="checkbox" role="switch" checked={f.admits} onChange={e => set('admits', e.target.checked)} className="h-6 w-11 accent-[hsl(var(--brand))]" aria-label="Admit entry" />
        </label>
        <p className="flex items-start gap-2 px-1 text-[12px] text-brand/80"><InfoIcon width="15" height="15" className="mt-0.5 shrink-0" />Cap $500 per payer · pays to High Energy Stripe (test)</p>
        {error && <p className="text-center text-sm text-red-300" role="alert">{error}</p>}
        <GoldButton icon={LinkIcon} busy={busy} onClick={submit} data-testid="pl-create">Create link</GoldButton>
      </div>
    </div>
  )
}

export function PayLinkDetail() {
  const gate = useAdminGate()
  const { id } = useParams()
  const nav = useNavigate()
  const [d, setD] = useState(null)
  const [error, setError] = useState('')
  const [refunding, setRefunding] = useState(null)   // the payment being refunded (admin)
  useEffect(() => { if (!gate) getLinkPayments(id).then(setD, e => setError(ticketErrorText(e))) }, [gate === null, id]) // eslint-disable-line react-hooks/exhaustive-deps
  if (gate) return gate
  const l = d?.link
  const paid = (d?.payments || []).filter(p => p.status === 'paid')
  const refunded = (d?.payments || []).filter(p => p.status === 'refunded').length
  const total = paid.reduce((n, p) => n + p.amount_cents, 0)
  const count = paid.reduce((n, p) => n + (p.qty || 1), 0)
  const pct = l?.quantity_total ? Math.min(100, Math.round(((l.quantity_total - (l.quantity_left ?? 0)) / l.quantity_total) * 100)) : 0
  const [st, tone] = STATUS[l?.status] || STATUS.closed
  return (
    <div className="page-compact mx-auto pb-8" data-testid="pay-link-detail">
      <div className="mb-4 flex items-center gap-3"><RoundBtn icon={BackIcon} label="Back" onClick={() => nav('/admin/pay-links')} /><h1 className="min-w-0 flex-1 truncate font-display text-[22px] font-semibold">{l?.title || 'Pay link'}</h1>{l && <Chip tone={tone}>{st}</Chip>}</div>
      {error && <p className="text-sm text-red-300" role="alert">{error}</p>}
      {!d && !error && <div className="skeleton h-40" />}
      {l && (
        <div className="mb-4 rounded-2xl bg-white/[0.05] p-3.5 ring-1 ring-white/10">
          <div className="flex items-center gap-2">
            <div className="flex-1"><p className="font-display text-[30px] font-bold leading-none">{usd(total)}</p><p className="mt-1 text-[12px] text-white/50">{count} paid{refunded ? ` · ${refunded} refunded` : ''}</p></div>
            {l.admits_entry && <IconBtn icon={ScanIcon} label="Scan for this link" gold onClick={() => nav(`/door/link/${l.id}`)} />}
            <IconBtn icon={ShareIcon} label="Share link" onClick={() => shareLink({ title: l.title, url: l.url || payLinkUrl(window.location.origin, l.slug) })} />
            <CloseBtn link={l} onDone={(nl) => setD(x => ({ ...x, link: { ...x.link, ...nl } }))} />
          </div>
          <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-white/10"><div className="h-full rounded-full bg-brand" style={{ width: `${pct}%` }} /></div>
        </div>
      )}
      {d && <p className="mb-2 flex items-center gap-2 px-0.5 text-[11px] font-medium uppercase tracking-wide text-white/45"><ListIcon width="14" height="14" />Payments</p>}
      <ul className="divide-y divide-white/[0.07]">
        {(d?.payments || []).map(p => (
          <li key={p.order_id} className={p.status === 'refunded' ? 'opacity-55' : ''} data-testid="pay-link-payment" data-status={p.status}>
            <button type="button" disabled={p.status !== 'paid'} onClick={() => setRefunding(p)} aria-label={p.status === 'paid' ? `Refund ${p.payer_short}` : undefined} className="flex w-full items-center gap-3 py-2.5 text-left disabled:cursor-default">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white/10 text-[13px] font-bold">{initials(p.payer_short)}</span>
              <span className="min-w-0 flex-1"><span className="block font-semibold">{p.payer_short}</span><span className="block truncate text-[12px] text-white/45">{p.qty} × {usd(l?.price_cents)} · {whenPaid(p.paid_at).replace(/, \d{4}/, '').replace(/ [A-Z]{2,4}$/, '')}</span></span>
              <span className="text-right"><span className={`block font-bold ${p.status === 'refunded' ? 'line-through' : ''}`}>{usd(p.amount_cents)}</span>
                <Chip tone={p.status === 'paid' ? 'green' : p.status === 'confirming' ? 'amber' : 'grey'}>{p.status === 'paid' ? 'Paid' : p.status === 'confirming' ? 'Confirming' : 'Refunded'}</Chip></span>
              {p.status === 'paid' && <ChevronRightIcon width="16" height="16" className="shrink-0 text-white/30" />}
            </button>
          </li>
        ))}
      </ul>
      {d && <p className="mt-6 flex items-center gap-2 rounded-2xl bg-white/[0.04] p-3 text-[12.5px] text-white/50 ring-1 ring-white/10"><RefundIcon width="15" height="15" className="text-brand" />{pt("Tap a paid payment to refund it · admin only")}</p>}
      {refunding && <RefundSheet payment={refunding} link={l} onClose={() => setRefunding(null)} onDone={(status) => { setD(x => ({ ...x, payments: x.payments.map(q => (q.order_id === refunding.order_id ? { ...q, status } : q)) })); setRefunding(null) }} />}
    </div>
  )
}

// Refund one payment (admin only, `refund` with its seat_ids, §6.18): a full refund of every seat in the order. Card payments go back
// through Stripe (it can take a few days to show); a payment collected in person can't be refunded here (409 not_stripe).
function RefundSheet({ payment: p, link, onClose, onDone }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const go = async () => {
    setBusy(true); setError('')
    try {
      const out = await refundSeats(p.seat_ids || [])
      showToast({ text: out.refund_status === 'pending' ? 'Refund started · it can take a few days' : `Refunded ${usd(p.amount_cents)}`, ms: 3500 })
      onDone('refunded')
    } catch (e) { setError(e.code === 'not_stripe' ? 'Collected in person · refund at the venue' : e.code === 'not_paid' ? 'This payment isn’t paid' : ticketErrorText(e)); setBusy(false) }
  }
  return (
    <FloatSheet label="Refund payment" onClose={onClose} testid="refund-sheet">
      {(close) => (
        <div className="pb-1">
          <div className="mb-3 flex items-center gap-3">
            <span className="flex h-11 w-11 items-center justify-center rounded-full bg-red-500/15 text-red-300 ring-1 ring-red-400/40"><RefundIcon width="22" height="22" /></span>
            <p className="font-display text-[19px] font-semibold">Refund {usd(p.amount_cents)}?</p>
          </div>
          <div className="flex items-center gap-3 rounded-2xl bg-white/[0.06] p-3 ring-1 ring-white/10">
            <span className="flex h-10 w-10 items-center justify-center rounded-full bg-white/10 text-[13px] font-bold">{initials(p.payer_short)}</span>
            <span className="min-w-0"><span className="block font-semibold">{p.payer_short}</span><span className="block truncate text-[12px] text-white/50">{p.qty} × {usd(link?.price_cents)} · {link?.title}</span></span>
          </div>
          <ul className="my-3 space-y-2 text-[13.5px] text-white/65">
            <li className="flex items-center gap-2.5"><CardIcon width="16" height="16" className="shrink-0 text-brand" />Goes back to their card through Stripe</li>
            <li className="flex items-center gap-2.5"><BanIcon width="16" height="16" className="shrink-0 text-brand" />Their ticket stops working right away</li>
          </ul>
          {error && <p className="mb-2 text-center text-sm text-red-300" role="alert" data-testid="refund-error">{error}</p>}
          <div className="flex gap-2.5">
            <button type="button" onClick={close} className="flex h-14 flex-1 items-center justify-center rounded-2xl bg-white/[0.08] text-[16px] font-semibold ring-1 ring-white/10">Keep</button>
            <button type="button" onClick={go} disabled={busy} className="flex h-14 flex-[1.4] items-center justify-center gap-2 rounded-2xl bg-red-500/20 text-[16px] font-bold text-red-100 ring-1 ring-red-400/60 disabled:opacity-60" data-testid="refund-confirm"><RefundIcon width="20" height="20" />{busy ? '…' : `Refund ${usd(p.amount_cents)}`}</button>
          </div>
        </div>
      )}
    </FloatSheet>
  )
}
