import { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import RsvpScanner, { canScan } from '../../components/RsvpScanner'
import DoorResult from '../../components/tix/DoorResult'
import { GuestList, OfflineGuests, useDoorGuests } from '../../components/tix/DoorGuests'
import { RoundBtn } from '../../components/tix/TixUi'
import { BackIcon, UsersIcon, ScanIcon, ArrowInIcon, RefreshIcon, CardIcon, HandIcon, CheckIcon, ZapIcon } from '../../components/Icons'
import { admit, collect, refuse, scan, undoEntry, ticketErrorText } from '../../lib/ticketApi'
import { formatShortDate } from '../../lib/eventTime'

// /door/<event_id> (and /door/link/<link_id> for a pay link that admits entry): the host's door screen (tix-11..14, tix-24, tix-30..33).
// Home: the counts IN · RE-ENTRIES · PAID · RESERVED (no OUT: there is no in/out scanning, API_CONTRACT §6.16), the camera, "Scan live
// code", then the searchable guest list with All / Inside / Owes. A scan puts one big result card under a small viewfinder.
// Every scan goes to `scan`; a re-scan of someone inside is the amber "Already inside" with Admit / Refuse (unlimited re-entry); an unpaid
// seat is red "Owes $X" with Collected in person (`collect`); an old screenshot is "Old code" (code_stale); another event's ticket says
// which; a code that isn't ours sends the host to the guest list. With no connection the card becomes the saved guest list, where
// paid / free / comp can be admitted by hand and are synced when the phone is back online.
const Corners = ({ gold = false }) => (
  <div className="pointer-events-none absolute inset-0" aria-hidden="true">
    {['left-0 top-0 border-l-[4px] border-t-[4px] rounded-tl-2xl', 'right-0 top-0 border-r-[4px] border-t-[4px] rounded-tr-2xl', 'bottom-0 left-0 border-b-[4px] border-l-[4px] rounded-bl-2xl', 'bottom-0 right-0 border-b-[4px] border-r-[4px] rounded-br-2xl']
      .map(c => <span key={c} className={`absolute h-9 w-9 ${gold ? 'border-brand' : 'border-white/70'} ${c}`} />)}
  </div>
)

export default function Door() {
  const { id, linkId } = useParams()
  const nav = useNavigate()
  const ctx = linkId ? { linkId } : { eventId: id }
  const gl = useDoorGuests(ctx)
  const [counts, setCounts] = useState(null)
  const [result, setResult] = useState(null)
  const [lastQr, setLastQr] = useState('')
  const [busy, setBusy] = useState('')
  const [typed, setTyped] = useState('')
  const [typing, setTyping] = useState(false)
  const listRef = useRef(null)
  const head = gl.head
  useEffect(() => { if (gl.counts) setCounts(gl.counts) }, [gl.counts])
  const show = (r) => { setResult(r); if (r?.counts) setCounts(r.counts) }
  const run = useCallback(async (key, fn) => {
    setBusy(key)
    try { show(await fn()) } catch (e) {
      if (e.code === 'network') show({ result: 'offline' })
      else if (e.code === 'engine_pending') show({ result: 'engine_pending' })
      else if (e.body?.scan?.result) show(e.body.scan)                 // 403: scan.result "not_staff" (v1.1)
      else if (e.status === 403) show({ result: 'not_staff' })
      else if (e.body?.result && typeof e.body.result === 'string' && e.body.scan_id) show(e.body)
      else show({ result: 'not_found', title: ticketErrorText(e) })
    }
    setBusy('')
  }, [])
  // back online: leave the offline card and sync
  useEffect(() => { const on = () => setResult(r => (r?.result === 'offline' ? null : r)); window.addEventListener('online', on); return () => window.removeEventListener('online', on) }, [])
  const onCode = useCallback((text) => { if (result) return; setLastQr(text); run('scan', () => scan({ qr: text, ...ctx })) }, [result, run, id, linkId]) // eslint-disable-line react-hooks/exhaustive-deps
  const seatId = result?.seat?.seat_id
  const next = () => setResult(null)
  const toList = () => { setResult(null); setTimeout(() => listRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 60) }
  const title = head?.title || result?.context?.title || 'Door'
  const tz = head?.event_tz
  const headLine = head?.title ? { title: head.title, when: formatShortDate(head.event_date || head.date)?.replace(',', '') || '' } : null
  const tiles = [
    ['in', 'IN', ArrowInIcon, 'text-emerald-300'], ['reentries', 'RE-ENTRIES', RefreshIcon, 'text-white'],
    ['paid', 'PAID', CardIcon, 'text-white'], ['reserved', 'RESERVED', HandIcon, 'text-amber-300'],
  ]
  const offline = result?.result === 'offline'
  return (
    <div className="mx-auto flex min-h-[calc(100dvh-5.5rem)] max-w-md flex-col pb-4" data-testid="door">
      <div className="mb-3 flex items-center gap-3">
        <RoundBtn icon={BackIcon} label="Back" onClick={() => nav(-1)} />
        <div className="min-w-0 flex-1"><p className="truncate font-display text-[16px] font-semibold uppercase leading-tight">{title}</p><p className="flex items-center gap-1 text-[11.5px] text-white/50"><ScanIcon width="12" height="12" />Door</p></div>
        <RoundBtn icon={UsersIcon} label="Guest list" onClick={toList} testid="door-guests" className={!result ? '!border-brand/60 !text-brand' : ''} />
      </div>
      <div className="grid grid-cols-4 gap-1.5" data-testid="door-counts">
        {tiles.map(([k, l, I, c]) => (
          <div key={k} className="rounded-xl bg-white/[0.06] px-1 py-2 text-center ring-1 ring-white/10">
            <p className={`flex items-center justify-center gap-1 font-display text-[18px] font-bold tabular-nums ${c}`}><I width="14" height="14" />{counts ? counts[k] ?? 0 : '–'}</p>
            <p className="text-[9.5px] font-medium tracking-wide text-white/45">{l}</p>
          </div>
        ))}
      </div>
      {gl.error && !gl.list?.length && <p className="mt-3 text-center text-sm text-red-300" role="alert">{gl.error.status === 403 ? 'You can’t scan for this event' : ticketErrorText(gl.error)}</p>}
      {!result ? (
        <>
          <div className="relative mx-auto mt-5 aspect-square w-[176px] overflow-hidden rounded-[26px] bg-gradient-to-b from-white/[0.05] to-black/60 ring-1 ring-white/10" data-testid="door-camera">
            {canScan() && <RsvpScanner bare onCode={onCode} paused={!!busy} />}
            <Corners gold />
            <span className="pointer-events-none absolute inset-x-7 top-1/2 h-px bg-brand/80 shadow-[0_0_14px_3px_rgb(232_186_48/0.45)]" aria-hidden="true" />
            {busy === 'scan' && <span className="absolute inset-0 flex items-center justify-center bg-black/40"><span className="h-8 w-8 animate-spin rounded-full border-2 border-white/20 border-t-brand" /></span>}
          </div>
          <div className="mt-3 flex justify-center">
            <button type="button" onClick={() => setTyping(t => !t)} aria-expanded={typing} className="inline-flex h-9 items-center gap-1.5 rounded-full bg-white/[0.07] px-4 text-[14px] font-medium ring-1 ring-white/10" data-testid="door-scan-pill"><ZapIcon width="15" height="15" className="text-brand" />Scan live code</button>
          </div>
          {typing && (
            <form className="mt-3 flex gap-2" onSubmit={(e) => { e.preventDefault(); if (typed.trim()) { onCode(typed.trim()); setTyped('') } }}>
              <input value={typed} onChange={e => setTyped(e.target.value)} placeholder="Ticket link" aria-label="Ticket link" autoCapitalize="none" autoCorrect="off" data-testid="door-code"
                className="min-h-[44px] min-w-0 flex-1 rounded-full bg-white/[0.07] px-4 text-base outline-none ring-1 ring-white/10 placeholder:text-white/35 focus:ring-brand/60" />
              <button type="submit" aria-label="Check code" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-brand text-brand-fg"><CheckIcon width="18" height="18" /></button>
            </form>
          )}
          <div ref={listRef} className="mt-5 -mx-3 rounded-t-[28px] border-t border-brand/20 px-3 pb-4 pt-4" style={{ background: 'linear-gradient(180deg, rgb(32 27 14 / .9), rgb(14 13 10 / 0))' }}>
            <GuestList gl={gl} tz={tz} />
          </div>
        </>
      ) : (
        <>
          <button type="button" onClick={next} aria-label="Back to the scanner" className="relative mx-auto mt-2 block h-[96px] w-[100px] shrink-0" data-testid="door-viewfinder"><Corners /></button>
          <div className="mt-1 flex flex-1 flex-col">
            <DoorResult result={result} card={seatId ? gl.cards?.bySeat?.get(seatId) || null : null} head={headLine} busy={busy}
              onNext={next} onGuestList={toList}
              onAdmit={(legacySeat) => run('admit', () => admit({ scanId: result.scan_id, seatId: legacySeat }))}
              onRefuse={async () => { setBusy('refuse'); try { await refuse(result.scan_id) } catch { /* recorded only */ } setBusy(''); next() }}
              onCollect={() => run('collect', () => collect({ seatId, scanId: result.scan_id }))}
              onRecheck={() => run('scan', () => scan({ qr: lastQr, ...ctx }))}
              onUndo={() => run('undo', async () => { await undoEntry(seatId); return { result: 'undone' } })}>
              {offline && <OfflineGuests gl={gl} tz={tz} />}
            </DoorResult>
          </div>
        </>
      )}
    </div>
  )
}
