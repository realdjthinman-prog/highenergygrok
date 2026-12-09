import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Chip } from './TixUi'
import { ArrowInIcon, CheckIcon, ChevronRightIcon, FilterIcon, LockIcon, SearchIcon, InfoIcon, WifiOffIcon } from '../Icons'
import { getDoorGuests, manualAdmit as sendManualAdmit } from '../../lib/ticketApi'
import { getKv, setKv } from '../../lib/ticketKeys'
import { guestChips, guestFilter, guestView, initials, manualAdmit, usd } from '../../lib/ticketEngine'

// The guest list under the scanner (tix-24) and its offline twin inside the "No connection" panel (tix-33).
// Data: `guests` (API_CONTRACT §6.16) with a name search (?q=). The whole list is cached on the phone after each good load, so the offline
// list still works. Offline manual admits (paid / free / comp only) are queued on the phone and sent when the connection is back.
const cacheKey = (ctx) => `he.tix.door.guests.${ctx.eventId || `link.${ctx.linkId}`}`
const queueKey = (ctx) => `he.tix.door.queue.${ctx.eventId || `link.${ctx.linkId}`}`

export function useDoorGuests(ctx) {
  const [data, setData] = useState({ list: null, counts: null, byTier: [], head: null, cached: false })
  const [q, setQ] = useState('')
  const [queue, setQueue] = useState([])      // [{ seat_id, at }] manual admits waiting to sync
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
      const c = await getKv(cacheKey(ctxRef.current))
      if (c) { setData({ ...c, cached: true }); return c }
      setData(d => ({ ...d, list: d.list || [], error: e }))
      return null
    }
  }, [])
  useEffect(() => { const t = setTimeout(() => load(q), q ? 200 : 0); return () => clearTimeout(t) }, [q, ctx.eventId, ctx.linkId]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { getKv(queueKey(ctxRef.current)).then(v => setQueue(Array.isArray(v) ? v : [])) }, [ctx.eventId, ctx.linkId])
  const flush = useCallback(async () => {
    const items = (await getKv(queueKey(ctxRef.current))) || []
    if (!items.length) return
    setSyncing(true)
    const left = []
    for (const it of items) {
      try { await sendManualAdmit({ seatId: it.seat_id, ...ctxRef.current, at: it.at }) } catch (e) { if (e.code === 'network' || e.code === 'engine_pending') left.push(it) }   // a real refusal (409 …) is dropped
    }
    await setKv(queueKey(ctxRef.current), left); setQueue(left); setSyncing(false)
    if (!left.length) load(q)
  }, [load, q])
  useEffect(() => { const on = () => flush(); window.addEventListener('online', on); return () => window.removeEventListener('online', on) }, [flush])
  const admitOffline = useCallback(async (g) => {
    const item = { seat_id: g.seat_id, at: Date.now() }
    const cur = ((await getKv(queueKey(ctxRef.current))) || []).filter(x => x.seat_id !== g.seat_id)
    const next = [...cur, item]
    await setKv(queueKey(ctxRef.current), next); setQueue(next)
  }, [])
  return { ...data, q, setQ, queue, syncing, flush, admitOffline, reload: () => load(q) }
}

const Avatar = ({ g, badge }) => (
  <span className="relative flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-white/10 text-[14px] font-bold">
    {initials(g.holder_short || g.name)}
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
  return (
    <div data-testid="guest-list">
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
                  <Avatar g={g} badge={v.inside} />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-2"><span className="truncate text-[17px] font-semibold">{g.holder_short || g.name}</span>{g.tier_name && <Chip tone={tierTone(g.tier_name)}>{g.tier_name}</Chip>}</span>
                    <span className="mt-1 block"><Chip tone={v.tone}>{v.text}</Chip></span>
                  </span>
                  <ChevronRightIcon width="18" height="18" className={`shrink-0 text-white/35 transition ${open === g.seat_id ? 'rotate-90' : ''}`} />
                </button>
                {open === g.seat_id && (
                  <p className="-mt-1 mb-3 ml-14 text-[12.5px] text-white/55" data-testid="guest-detail">
                    Ticket {g.seat_label}{Number(g.price_cents) > 0 ? ` · ${usd(g.price_cents)}${Number(g.discount_cents) > 0 ? ` − ${usd(g.discount_cents)} off` : ''}` : ''}{g.paid_via ? ` · ${g.paid_via === 'in_person' ? 'collected in person' : 'card'}` : ''}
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
  const queued = new Set(gl.queue.map(x => x.seat_id))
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
            return (
              <li key={g.seat_id} className="flex items-center gap-3 py-3" data-testid="offline-row" data-admit={m.ok ? '1' : '0'}>
                <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-white/10 text-[14px] font-bold">{initials(g.holder_short || g.name)}</span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-2"><span className="truncate text-[17px] font-semibold">{g.holder_short || g.name}</span>{g.tier_name && <Chip>{g.tier_name}</Chip>}</span>
                  <span className="mt-1 block"><Chip tone={v.tone}>{v.text}</Chip></span>
                </span>
                {done ? <span className="flex h-11 items-center gap-1.5 rounded-2xl bg-emerald-400/15 px-3 text-[14px] font-bold text-emerald-300 ring-1 ring-emerald-400/30" data-testid="offline-admitted"><CheckIcon width="17" height="17" />Admitted</span>
                  : m.ok ? <button type="button" onClick={() => gl.admitOffline(g)} className="flex h-11 items-center gap-1.5 rounded-2xl bg-brand px-4 text-[16px] font-bold text-brand-fg" data-testid="offline-admit"><CheckIcon width="18" height="18" />Admit</button>
                  : <span className="flex h-11 items-center gap-1.5 rounded-2xl bg-white/[0.07] px-3 text-[14px] font-semibold text-white/40" data-testid="offline-locked"><LockIcon width="15" height="15" />{m.lock}</span>}
              </li>
            )
          })}
          {!rows.length && <li className="py-6 text-center text-sm text-white/55">{gl.list.length ? 'No one by that name' : 'No saved guest list · open the door once online'}</li>}
        </ul>
      )}
      <p className="mt-auto flex items-start gap-2 pt-3 text-[12.5px] text-white/55"><InfoIcon width="15" height="15" className="mt-0.5 shrink-0" /><span>Manual admits: paid, free, comp only · syncs when online{gl.queue.length ? ` · ${gl.queue.length} waiting` : ''}</span></p>
    </div>
  )
}
