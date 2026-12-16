import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Chip } from './TixUi'
import { ArrowInIcon, CheckIcon, ChevronRightIcon, FilterIcon, LockIcon, SearchIcon, InfoIcon, WifiOffIcon, CoinIcon, CloseIcon } from '../Icons'
import { getDoorGuests, manualAdmit as sendManualAdmit, collect, ticketErrorText, DOOR_SIGNED_OUT } from '../../lib/ticketApi'
import { getKv, setKv, delKv } from '../../lib/ticketKeys'
import { useOnline } from './LiveQr'
import { useGuestCards } from '../../lib/accountApi'
import { PROFILES_MOCK } from '../../lib/profileApi'
import { collectOutcome, guestChips, guestFilter, guestView, initials, manualAdmit, manualIdempotencyKey, manualSyncOutcome, usd } from '../../lib/ticketEngine'

// The guest list under the scanner (tix-24) and its offline twin inside the "No connection" panel (tix-33).
// Data: `guests` (API_CONTRACT §6.16) with a name search (?q=). The whole list is cached on the phone after each good load, so the offline
// list still works. Offline manual admits (paid / free / comp only) are queued on the phone and sent when the connection is back.
// A door-link phone (ctx.staff) keeps its own copies, wiped when the host removes the phone, turns the link off or the session ends.
const pre = (ctx) => (ctx.staff ? 'he.tix.door.staff' : 'he.tix.door')
const cacheKey = (ctx) => `${pre(ctx)}.guests.${ctx.eventId || `link.${ctx.linkId}`}`
const queueKey = (ctx) => `${pre(ctx)}.queue.${ctx.eventId || `link.${ctx.linkId}`}`
export async function clearDoorCache(ctx) { await delKv(cacheKey(ctx)); await delKv(queueKey(ctx)) }

export function useDoorGuests(ctx) {
  const [data, setData] = useState({ list: null, counts: null, byTier: [], head: null, cached: false })
  const [q, setQ] = useState('')
  const [queue, setQueue] = useState([])      // [{ seat_id, at, key, refused? }] manual admits waiting to sync / refused
  const [syncing, setSyncing] = useState(false)
  const ctxRef = useRef(ctx); ctxRef.current = ctx
  const load = useCallback(async (query = '') => {
    try {
      const g = await getDoorGuests({ ...ctxRef.current, q: query })
      const next = { list: g.guests || [], counts: g.counts || null, byTier: g.by_tier || [], head: g.event || g.link || null, cached: false }
      setData(next)
      if (!query) await setKv(cacheKey(ctxRef.current), { ...next, saved_at: Date.now() })
      return next
    } catch (e) {
      if (e?.code === 'door_signed_out') { await clearDoorCache(ctxRef.current); setData({ list: [], counts: null, byTier: [], head: null, cached: false, error: e }); setQueue([]); return null }
      const c = await getKv(cacheKey(ctxRef.current))
      if (c) { setData({ ...c, cached: true }); return c }
      setData(d => ({ ...d, list: d.list || [], error: e }))
      return null
    }
  }, [])
  useEffect(() => { const t = setTimeout(() => load(q), q ? 200 : 0); return () => clearTimeout(t) }, [q, ctx.eventId, ctx.linkId]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { getKv(queueKey(ctxRef.current)).then(v => setQueue(Array.isArray(v) ? v : [])) }, [ctx.eventId, ctx.linkId])
  // Queue item: { seat_id, at, key } waiting, or { seat_id, at, key, refused: { code, label, collect } } once the server refused it.
  const save = async (items) => { await setKv(queueKey(ctxRef.current), items); setQueue(items) }
  const patch = async (seatId, fn) => { const items = (await getKv(queueKey(ctxRef.current))) || []; await save(items.map(x => (x.seat_id === seatId ? fn(x) : x)).filter(Boolean)) }
  const flush = useCallback(async () => {
    const items = (await getKv(queueKey(ctxRef.current))) || []
    const todo = items.filter(x => !x.refused)
    if (!todo.length) return
    setSyncing(true)
    let left = items
    for (const it of todo) {
      let out
      try {
        const res = await sendManualAdmit({ seatId: it.seat_id, ...ctxRef.current, at: it.at, idempotencyKey: it.key || manualIdempotencyKey(it.seat_id, it.at) })
        out = manualSyncOutcome(null, res)
      } catch (e) { out = manualSyncOutcome(e) }
      if (out.kind === 'done') left = left.filter(x => x.seat_id !== it.seat_id)
      else if (out.kind === 'refused') left = left.map(x => (x.seat_id === it.seat_id ? { ...x, refused: { code: out.code, label: out.label, collect: out.collect } } : x))
      // retry: stays queued as it is
    }
    await save(left); setSyncing(false)
    load(q)
  }, [load, q]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (navigator.onLine !== false) flush(); const on = () => flush(); window.addEventListener('online', on); return () => window.removeEventListener('online', on) }, [flush])   // also sync what was left queued from an earlier visit
  const admitOffline = useCallback(async (g) => {
    const at = Date.now()
    const cur = ((await getKv(queueKey(ctxRef.current))) || []).filter(x => x.seat_id !== g.seat_id)
    await save([...cur, { seat_id: g.seat_id, at, key: manualIdempotencyKey(g.seat_id, at) }])
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const dismissRefused = useCallback((g) => patch(g.seat_id, () => null), []) // eslint-disable-line react-hooks/exhaustive-deps
  // 409 not_paid: the guest owes. "Collected in person" marks the seat paid at the venue and admits it (needs no scan).
  const collectRefused = useCallback(async (g) => {
    if (navigator.onLine === false) throw Object.assign(new Error('offline'), { code: 'network', status: 0 })   // never queued
    try { await collect({ seatId: g.seat_id }) } catch (e) { if (collectOutcome(e).kind !== 'done') throw e }   // 409 already_paid = already collected: done
    await patch(g.seat_id, () => null)
    load(q)
  }, [load, q]) // eslint-disable-line react-hooks/exhaustive-deps
  // guest cards (user profiles phase 2): the guest's own display name and approved picture, for owners / admins once the SQL is live
  // a door phone signed out anywhere (any call answered 401 door_signed_out): the saved list and queue go at once
  useEffect(() => {
    if (!ctx.staff) return undefined
    const off = () => { clearDoorCache(ctxRef.current); setData({ list: [], counts: null, byTier: [], head: null, cached: false }); setQueue([]) }
    window.addEventListener(DOOR_SIGNED_OUT, off); return () => window.removeEventListener(DOOR_SIGNED_OUT, off)
  }, [ctx.staff])
  // guest cards (profile names / photos) are for the host only, never a door phone
  const cards = useGuestCards(ctx.staff ? null : ctx.eventId ? 'event' : 'pay_link', ctx.staff ? null : ctx.eventId || ctx.linkId, PROFILES_MOCK && !ctx.staff ? (data.list || []).map(g => ({ seat_id: g.seat_id })) : null)
  return { ...data, cards, q, setQ, queue, syncing, flush, admitOffline, dismissRefused, collectRefused, reload: () => load(q) }
}

// the name a row shows: the guest's display name when they set one, else the ticket's name (today's text)
const ticketName = (g) => g.holder_short || g.name
const cardOf = (gl, g) => gl?.cards?.bySeat?.get(g.seat_id) || null
function GuestName({ g, card, className }) {
  const shown = card?.name || ticketName(g)
  return <span className={className}>{shown}</span>
}
const Avatar = ({ g, badge, card }) => (
  <span className="relative flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-white/10 text-[14px] font-bold">
    {card?.avatar ? <img src={card.avatar} alt="" className="h-11 w-11 rounded-full object-cover" loading="lazy" /> : initials(card?.name || ticketName(g))}
    {badge && <span className="absolute -bottom-0.5 -right-0.5 flex h-[18px] w-[18px] items-center justify-center rounded-full bg-emerald-400 text-emerald-950 ring-2 ring-[#15130d]"><ArrowInIcon width="11" height="11" strokeWidth="3" /></span>}
  </span>
)
const tierTone = (n) => (/vip/i.test(n || '') ? 'gold' : 'gold')

// Search + filter + chips + rows (online: tap a row for the details).
export function GuestList({ gl, tz }) {
  const [chip, setChip] = useState('all')
  const [tier, setTier] = useState('')
  const [tiersOpen, setTiersOpen] = useState(false)
  const [open, setOpen] = useState('')
  const list = gl.list
  const chips = useMemo(() => guestChips(list, gl.q ? null : gl.counts), [list, gl.counts, gl.q])
  const rows = useMemo(() => guestFilter(list, chip, '', tier), [list, chip, tier])   // the name search is the server's (?q=)
  const tiers = gl.byTier.map(t => t.tier_name).filter(Boolean)
  const refusedItems = gl.queue.filter(x => x.refused)
  return (
    <div data-testid="guest-list">
      {refusedItems.length > 0 && (
        <div className="mb-3 rounded-2xl bg-red-500/10 p-3 ring-1 ring-red-300/30" data-testid="refused-box">
          <p className="mb-1 flex items-center gap-1.5 text-[12px] font-semibold uppercase tracking-wide text-red-200"><WifiOffIcon width="14" height="14" />Offline admits not accepted</p>
          <ul className="divide-y divide-white/10">
            {refusedItems.map(it => {
              const g = (gl.list || []).find(x => x.seat_id === it.seat_id) || { seat_id: it.seat_id }
              return (
                <li key={it.seat_id} className="flex items-center gap-3 py-2" data-testid="refused-row" data-code={it.refused.code}>
                  <span className="min-w-0 flex-1 truncate text-[15px] font-semibold">{g.holder_short || g.name || 'Guest'}</span>
                  <RefusedActions g={g} no={it.refused} gl={gl} />
                </li>
              )
            })}
          </ul>
        </div>
      )}
      <div className="flex gap-2">
        <label className="relative min-w-0 flex-1">
          <SearchIcon width="19" height="19" className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-white/55" />
          <input value={gl.q} onChange={e => gl.setQ(e.target.value)} placeholder="Name" aria-label="Search guests by name" autoCapitalize="words" data-testid="guest-search"
            className="h-12 w-full rounded-2xl bg-white/[0.07] pl-11 pr-3 text-base outline-none ring-1 ring-white/10 placeholder:text-white/40 focus:ring-brand/60" />
        </label>
        <button type="button" onClick={() => setTiersOpen(o => !o)} aria-label="Filter by ticket type" aria-pressed={tiersOpen || !!tier} data-testid="guest-filter"
          className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl ring-1 ${tier ? 'bg-brand/15 text-brand ring-brand/50' : 'bg-white/[0.07] text-white/80 ring-white/10'}`}><FilterIcon width="20" height="20" /></button>
      </div>
      {tiersOpen && tiers.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-2" data-testid="guest-tiers">
          <button type="button" onClick={() => setTier('')} className={`rounded-full px-3.5 py-1.5 text-[13px] font-semibold ring-1 ${!tier ? 'bg-brand text-brand-fg ring-brand' : 'bg-white/[0.07] text-white/75 ring-white/10'}`}>Any</button>
          {tiers.map(t => <button key={t} type="button" onClick={() => setTier(t)} className={`rounded-full px-3.5 py-1.5 text-[13px] font-semibold ring-1 ${tier === t ? 'bg-brand text-brand-fg ring-brand' : 'bg-white/[0.07] text-white/75 ring-white/10'}`}>{t}</button>)}
        </div>
      )}
      <div className="mt-3 flex gap-2 overflow-x-auto pb-0.5" role="tablist" aria-label="Guests" data-testid="guest-chips">
        {chips.map(c => (
          <button key={c.id} type="button" role="tab" aria-selected={chip === c.id} onClick={() => setChip(c.id)} data-testid={`guest-chip-${c.id}`}
            className={`h-9 shrink-0 whitespace-nowrap rounded-full px-4 text-[14px] font-semibold ${chip === c.id ? 'bg-brand text-brand-fg' : 'bg-white/[0.08] text-white/75'}`}>{c.label} · {c.n}</button>
        ))}
      </div>
      {gl.cached && <p className="mt-2 flex items-center gap-1.5 text-[12px] text-white/50"><WifiOffIcon width="13" height="13" />Saved list · reconnect to refresh</p>}
      {list === null ? <div className="skeleton mt-3 h-40" /> : (
        <ul className="mt-1 divide-y divide-white/[0.07]">
          {rows.map(g => {
            const v = guestView(g, tz)
            return (
              <li key={g.seat_id} data-testid="guest-row" data-kind={v.kind}>
                <button type="button" onClick={() => setOpen(o => (o === g.seat_id ? '' : g.seat_id))} className="flex w-full items-center gap-3 py-3 text-left" aria-expanded={open === g.seat_id}>
                  <Avatar g={g} badge={v.inside} card={cardOf(gl, g)} />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-2"><GuestName g={g} card={cardOf(gl, g)} className="truncate text-[17px] font-semibold" />{g.tier_name && <Chip tone={tierTone(g.tier_name)}>{g.tier_name}</Chip>}</span>
                    <span className="mt-1 block"><Chip tone={v.tone}>{v.text}</Chip></span>
                  </span>
                  <ChevronRightIcon width="18" height="18" className={`shrink-0 text-white/35 transition ${open === g.seat_id ? 'rotate-90' : ''}`} />
                </button>
                {open === g.seat_id && (
                  <p className="-mt-1 mb-3 ml-14 text-[12.5px] text-white/55" data-testid="guest-detail">
                    {cardOf(gl, g)?.name && cardOf(gl, g).name !== ticketName(g) ? <>Name on ticket: {ticketName(g)} · </> : null}Ticket {g.seat_label}{Number(g.price_cents) > 0 ? ` · ${usd(g.price_cents)}${Number(g.discount_cents) > 0 ? ` − ${usd(g.discount_cents)} off` : ''}` : ''}{g.paid_via ? ` · ${g.paid_via === 'in_person' ? 'collected in person' : 'card'}` : ''}
                  </p>
                )}
              </li>
            )
          })}
          {!rows.length && <li className="py-8 text-center text-sm text-white/50">{gl.q ? 'No one by that name' : 'No guests here'}</li>}
        </ul>
      )}
    </div>
  )
}

// The offline panel's list (tix-33): name search on the saved list, Admit for paid / free / comp, a lock for the rest.
export function OfflineGuests({ gl, tz }) {
  const [q, setQ] = useState('')
  const rows = useMemo(() => guestFilter(gl.list, 'all', q).filter(g => g.entry?.state !== 'in').slice(0, 40), [gl.list, q])
  const queued = new Set(gl.queue.filter(x => !x.refused).map(x => x.seat_id))
  const refused = new Map(gl.queue.filter(x => x.refused).map(x => [x.seat_id, x.refused]))
  return (
    <div className="mt-4 flex flex-1 flex-col" data-testid="offline-guests">
      <label className="relative block">
        <SearchIcon width="19" height="19" className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-white/55" />
        <input value={q} onChange={e => setQ(e.target.value)} placeholder="Search guest list" aria-label="Search the saved guest list" data-testid="offline-search"
          className="h-12 w-full rounded-2xl bg-white/[0.08] pl-11 pr-3 text-base outline-none ring-1 ring-white/10 placeholder:text-white/45 focus:ring-white/30" />
      </label>
      {gl.list === null ? <div className="skeleton mt-3 h-24" /> : (
        <ul className="mt-2 divide-y divide-white/10">
          {rows.map(g => {
            const m = manualAdmit(g)
            const v = guestView(g, tz)
            const done = queued.has(g.seat_id)
            const no = refused.get(g.seat_id)
            return (
              <li key={g.seat_id} className="flex items-center gap-3 py-3" data-testid="offline-row" data-admit={m.ok ? '1' : '0'}>
                <Avatar g={g} card={cardOf(gl, g)} />
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-2"><GuestName g={g} card={cardOf(gl, g)} className="truncate text-[17px] font-semibold" />{g.tier_name && <Chip>{g.tier_name}</Chip>}</span>
                  <span className="mt-1 block"><Chip tone={v.tone}>{v.text}</Chip></span>
                </span>
                {no ? <RefusedActions g={g} no={no} gl={gl} />
                  : done ? <span className="flex h-11 items-center gap-1.5 rounded-2xl bg-emerald-400/15 px-3 text-[14px] font-bold text-emerald-300 ring-1 ring-emerald-400/30" data-testid="offline-admitted"><CheckIcon width="17" height="17" />Admitted</span>
                  : m.ok ? <button type="button" onClick={() => gl.admitOffline(g)} className="flex h-11 items-center gap-1.5 rounded-2xl bg-brand px-4 text-[16px] font-bold text-brand-fg" data-testid="offline-admit"><CheckIcon width="18" height="18" />Admit</button>
                  : <span className="flex h-11 items-center gap-1.5 rounded-2xl bg-white/[0.07] px-3 text-[14px] font-semibold text-white/40" data-testid="offline-locked"><LockIcon width="15" height="15" />{m.lock}</span>}
              </li>
            )
          })}
          {!rows.length && <li className="py-6 text-center text-sm text-white/55">{gl.list.length ? 'No one by that name' : 'No saved guest list · open the door once online'}</li>}
        </ul>
      )}
      <p className="mt-auto flex items-start gap-2 pt-3 text-[12.5px] text-white/55"><InfoIcon width="15" height="15" className="mt-0.5 shrink-0" /><span>Manual admits: paid, free, comp only · syncs when online{gl.queue.filter(x => !x.refused).length ? ` · ${gl.queue.filter(x => !x.refused).length} waiting` : ''}{gl.queue.some(x => x.refused) ? ` · ${gl.queue.filter(x => x.refused).length} refused` : ''}</span></p>
    </div>
  )
}

// A queued offline admit the server refused when it synced (v1.2 §6.9): the reason, and for 409 not_paid a "Collected in person" button.
function RefusedActions({ g, no, gl }) {
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const online = useOnline()
  const go = async () => { setBusy(true); setErr(''); try { await gl.collectRefused(g) } catch (e) { setErr(collectOutcome(e).kind === 'offline' ? 'Needs a connection' : ticketErrorText(e)) } setBusy(false) }
  return (
    <span className="flex shrink-0 flex-col items-end gap-1" data-testid="offline-refused" data-code={no.code}>
      {no.collect
        ? <button type="button" onClick={go} disabled={busy || !online} className="flex h-11 items-center gap-1.5 rounded-2xl bg-brand px-3 text-[14px] font-bold text-brand-fg disabled:opacity-60" data-testid="offline-collect"><CoinIcon width="17" height="17" />Collected in person</button>
        : <button type="button" onClick={() => gl.dismissRefused(g)} className="flex h-11 items-center gap-1.5 rounded-2xl bg-red-500/15 px-3 text-[14px] font-semibold text-red-200 ring-1 ring-red-300/30" data-testid="offline-refused-dismiss" aria-label={`Dismiss: ${no.label}`}><CloseIcon width="16" height="16" />{no.label}</button>}
      {no.collect && <span className="text-[11px] text-red-200">{online ? no.label : `${no.label} · needs a connection`}</span>}
      {err && <span className="text-[11px] text-red-300" role="alert">{err}</span>}
    </span>
  )
}
