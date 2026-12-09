import { useCallback, useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import RsvpScanner, { canScan } from '../../components/RsvpScanner'
import DoorResult from '../../components/tix/DoorResult'
import FloatSheet from '../../components/FloatSheet'
import { RoundBtn, Chip } from '../../components/tix/TixUi'
import { BackIcon, UsersIcon, ScanIcon, ArrowInIcon, RefreshIcon, CardIcon, HandIcon, SearchIcon, CheckIcon } from '../../components/Icons'
import { admit, collect, getDoorGuests, refuse, scan, undoEntry, ticketErrorText } from '../../lib/ticketApi'
import { usd } from '../../lib/ticketEngine'

// /door/<event_id> (and /door/link/<link_id> for a pay link that admits entry): the host's door screen (tix-11..14). Header with the
// counts IN · RE-ENTRIES · PAID · RESERVED (no OUT: there is no in/out scanning, API_CONTRACT §6.16), the camera, then one big result card.
// Every scan goes to `scan`; a re-scan of someone inside is the amber "Already inside" with Admit / Refuse (unlimited re-entry);
// an unpaid seat is red "Owes $X" with Collected in person (`collect`). Old /ticket/<token> QRs go to `scan` too (legacy_code).
// TODO(tix-20+): the full guest list screen is still being drawn; GuestsSheet below is the minimal hook for it.
export default function Door() {
  const { id, linkId } = useParams()
  const nav = useNavigate()
  const ctx = linkId ? { linkId } : { eventId: id }
  const [head, setHead] = useState(null)
  const [counts, setCounts] = useState(null)
  const [result, setResult] = useState(null)
  const [lastQr, setLastQr] = useState('')
  const [busy, setBusy] = useState('')
  const [typed, setTyped] = useState('')
  const [guests, setGuests] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    getDoorGuests(ctx).then(g => { setHead(g.event || null); setCounts(g.counts || null) }, e => setError(e.status === 403 ? 'You can’t scan for this event' : ticketErrorText(e)))
  }, [id, linkId]) // eslint-disable-line react-hooks/exhaustive-deps
  const show = (r) => { setResult(r); if (r?.counts) setCounts(r.counts) }
  const run = useCallback(async (key, fn) => {
    setBusy(key)
    try { show(await fn()) } catch (e) {
      if (e.code === 'network') show({ result: 'offline' })
      else if (e.code === 'engine_pending') show({ result: 'engine_pending' })
      else if (e.body?.result) show(e.body)
      else show({ result: 'not_found', title: ticketErrorText(e) })
    }
    setBusy('')
  }, [])
  const onCode = useCallback((text) => { if (result) return; setLastQr(text); run('scan', () => scan({ qr: text, ...ctx })) }, [result, run, id, linkId]) // eslint-disable-line react-hooks/exhaustive-deps
  const seatId = result?.seat?.seat_id
  const next = () => setResult(null)
  const title = head?.title || result?.context?.title || 'Door'
  const tiles = [
    ['in', 'IN', ArrowInIcon, 'text-emerald-300'], ['reentries', 'RE-ENTRIES', RefreshIcon, 'text-white'],
    ['paid', 'PAID', CardIcon, 'text-white'], ['reserved', 'RESERVED', HandIcon, 'text-amber-300'],
  ]
  return (
    <div className="mx-auto max-w-md pb-6" data-testid="door">
      <div className="mb-3 flex items-center gap-3">
        <RoundBtn icon={BackIcon} label="Back" onClick={() => nav(-1)} />
        <div className="min-w-0 flex-1"><p className="truncate font-display text-[16px] font-semibold uppercase leading-tight">{title}</p><p className="flex items-center gap-1 text-[11.5px] text-white/50"><ScanIcon width="12" height="12" />Door</p></div>
        <RoundBtn icon={UsersIcon} label="Guest list" onClick={() => setGuests(true)} testid="door-guests" />
      </div>
      <div className="grid grid-cols-4 gap-1.5" data-testid="door-counts">
        {tiles.map(([k, l, I, c]) => (
          <div key={k} className="rounded-xl bg-white/[0.06] px-1 py-2 text-center ring-1 ring-white/10">
            <p className={`flex items-center justify-center gap-1 font-display text-[18px] font-bold tabular-nums ${c}`}><I width="14" height="14" />{counts ? counts[k] ?? 0 : '–'}</p>
            <p className="text-[9.5px] font-medium tracking-wide text-white/45">{l}</p>
          </div>
        ))}
      </div>
      {error && <p className="mt-3 text-center text-sm text-red-300" role="alert">{error}</p>}
      {!result && (
        <>
          <div className="relative mx-auto mt-4 aspect-square w-full max-w-[300px] overflow-hidden rounded-3xl bg-black/60">
            {canScan() && <RsvpScanner bare onCode={onCode} paused={!!busy} />}
            <div className="pointer-events-none absolute inset-[22%]" aria-hidden="true">
              {['left-0 top-0 border-l-[3px] border-t-[3px] rounded-tl-xl', 'right-0 top-0 border-r-[3px] border-t-[3px] rounded-tr-xl', 'bottom-0 left-0 border-b-[3px] border-l-[3px] rounded-bl-xl', 'bottom-0 right-0 border-b-[3px] border-r-[3px] rounded-br-xl']
                .map(c => <span key={c} className={`absolute h-10 w-10 border-white/80 ${c}`} />)}
            </div>
            {busy === 'scan' && <span className="absolute inset-0 flex items-center justify-center bg-black/40"><span className="h-8 w-8 animate-spin rounded-full border-2 border-white/20 border-t-brand" /></span>}
          </div>
          <form className="mt-3 flex gap-2" onSubmit={(e) => { e.preventDefault(); if (typed.trim()) { onCode(typed.trim()); setTyped('') } }}>
            <input value={typed} onChange={e => setTyped(e.target.value)} placeholder="Ticket code or link" aria-label="Ticket code or link" autoCapitalize="none" autoCorrect="off" data-testid="door-code"
              className="min-h-[44px] min-w-0 flex-1 rounded-full bg-white/[0.07] px-4 text-base outline-none ring-1 ring-white/10 placeholder:text-white/35 focus:ring-brand/60" />
            <button type="submit" aria-label="Check code" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-brand text-brand-fg"><CheckIcon width="18" height="18" /></button>
          </form>
        </>
      )}
      {result && (
        <div className="mt-4">
          <DoorResult result={result} busy={busy}
            onNext={next}
            onAdmit={(legacySeat) => run('admit', () => admit({ scanId: result.scan_id, seatId: legacySeat }))}
            onRefuse={async () => { setBusy('refuse'); try { await refuse(result.scan_id) } catch { /* recorded only */ } setBusy(''); next() }}
            onCollect={() => run('collect', () => collect({ seatId, scanId: result.scan_id }))}
            onRecheck={() => run('scan', () => scan({ qr: lastQr, ...ctx }))}
            onUndo={() => run('undo', async () => { await undoEntry(seatId); return { result: 'undone' } })}
          />
        </div>
      )}
      {guests && <GuestsSheet ctx={ctx} onClose={() => setGuests(false)} />}
    </div>
  )
}

function GuestsSheet({ ctx, onClose }) {
  const [q, setQ] = useState('')
  const [list, setList] = useState(null)
  useEffect(() => { const t = setTimeout(() => getDoorGuests({ ...ctx, q }).then(g => setList(g.guests || []), () => setList([])), 200); return () => clearTimeout(t) }, [q]) // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <FloatSheet label="Guest list" onClose={onClose} testid="door-guest-sheet">
      <label className="relative mb-2 block">
        <SearchIcon width="16" height="16" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-white/50" />
        <input value={q} onChange={e => setQ(e.target.value)} placeholder="Search" aria-label="Search guests" className="min-h-[44px] w-full rounded-full bg-white/10 pl-9 pr-3 text-base outline-none ring-1 ring-white/10 focus:ring-brand/60" />
      </label>
      {list === null ? <div className="skeleton h-24" /> : (
        <ul className="divide-y divide-white/10">
          {list.map(g => (
            <li key={g.seat_id} className="flex items-center gap-3 py-2.5">
              <span className="min-w-0 flex-1"><span className="block truncate font-medium">{g.holder_short || g.name}</span><span className="text-[12px] text-white/50">{[g.tier_name, g.seat_label].filter(Boolean).join(' · ')}</span></span>
              {g.status === 'reserved' ? <Chip tone="amber">Owes {usd(g.owes_cents)}</Chip> : g.status === 'refunded' ? <Chip tone="red">Refunded</Chip> : null}
              {g.entry?.state === 'in' && <Chip tone="green" icon={CheckIcon}>In{g.entry.entries > 1 ? ` ×${g.entry.entries}` : ''}</Chip>}
            </li>
          ))}
          {!list.length && <li className="py-6 text-center text-sm text-white/50">No guests</li>}
        </ul>
      )}
    </FloatSheet>
  )
}
