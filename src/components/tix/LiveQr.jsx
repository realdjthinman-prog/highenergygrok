import { useEffect, useMemo, useState } from 'react'
import QrCode from '../QrCode'
import { batchCodeKeys } from '../../lib/ticketApi'
import { getKv, saveCodeKeys, seatKeyName } from '../../lib/ticketKeys'
import { b64ToBytes, liveCode, secondsLeft, seatUrl, windowAt } from '../../lib/ticketEngine'
import { WifiOffIcon } from '../Icons'
import { tierFrame } from '../../lib/tierFrame'

// The live, rotating QR (API_CONTRACT §4): https://highenergy.app/t/<view_id>#c=<code>, a new 8-character code every 30 s, generated ON
// THE PHONE from the seat's cached secret, so it keeps working offline after one online load. The code still changes every 30 s
// (a screenshot stops working). No countdown shows around the tile (user 2026-12-16: "remove the timer glow from around the ticket"); only an
// "offline" chip shows when the phone has no connection. Never a screenshot-able static ticket: a static /t link scans as
// "Static link" at the door.
// A key saved this recently is used as is (no refetch on every open); older ones are shown at once and refreshed in the background.
const KEY_FRESH_MS = 5 * 60_000
const online = () => typeof navigator === 'undefined' || navigator.onLine !== false

export function useLiveCode(seat, { access = '' } = {}) {
  const [key, setKey] = useState(null)        // the cached { qr_secret, server_offset_ms }
  const [state, setState] = useState('loading') // loading | ready | no_cache | unavailable
  const [now, setNow] = useState(Date.now())
  const [code, setCode] = useState('')
  const [isOnline, setOnline] = useState(online())
  const id = seat?.seat_id
  useEffect(() => {
    const on = () => setOnline(online())
    window.addEventListener('online', on); window.addEventListener('offline', on)
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', on) }
  }, [])
  useEffect(() => {
    if (!id) return
    let live = true
    const load = async () => {
      const cached = await getKv(seatKeyName(id))
      if (live && cached) { setKey(cached); setState('ready') }
      if (!online()) { if (live && !cached) setState('no_cache'); return }
      if (cached && Date.now() - (Number(cached.saved_at) || 0) < KEY_FRESH_MS) return
      try {
        const ans = await batchCodeKeys(id, { access })   // tiles that open together share one request
        await saveCodeKeys(ans)
        const fresh = await getKv(seatKeyName(id))
        if (!live) return
        if (fresh) { setKey(fresh); setState('ready') } else { setKey(null); setState('unavailable') }
      } catch { if (live && !cached) setState('no_cache') }
    }
    load()
    const onVis = () => { if (document.visibilityState === 'visible') load() }   // refresh when the app comes back to the foreground
    document.addEventListener('visibilitychange', onVis)
    return () => { live = false; document.removeEventListener('visibilitychange', onVis) }
  }, [id, access])
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t) }, [])   // rolls the code over on the 30 s boundary
  const t = now + (Number(key?.server_offset_ms) || 0)
  const win = windowAt(t)
  const secret = useMemo(() => { try { return key?.qr_secret ? b64ToBytes(key.qr_secret) : null } catch { return null } }, [key])
  useEffect(() => {
    if (!secret || !seat?.view_id) return
    let live = true
    liveCode(secret, seat.view_id, win).then(c => { if (live) setCode(c) }, () => {})
    return () => { live = false }
  }, [secret, seat?.view_id, win])
  const clockOff = Math.abs(Number(key?.server_offset_ms) || 0) > 5 * 60e3
  return { state, code, left: secondsLeft(t), online: isOnline, clockOff }
}

export function useOnline() {
  const [on, setOn] = useState(online())
  useEffect(() => { const f = () => setOn(online()); window.addEventListener('online', f); window.addEventListener('offline', f); return () => { window.removeEventListener('online', f); window.removeEventListener('offline', f) } }, [])
  return on
}

// onState(state): 'loading' | 'ready' | 'no_cache' | 'unavailable', so the ticket can word its foot line (tix-28 / tix-29).
// The look (user 2026-12-16): a lightning bolt in the centre of the code (QrCode bolt: level H, centre cleared) and a frame coloured by tier
// with the tier's name on it (lib/tierFrame.js). The countdown ring and its glow are gone ("remove the timer glow from around the ticket");
// nothing around the tile animates. The code still changes every 30 s. The code is drawn ~24% bigger than before (252px, was 204px) because level H
// packs it tighter (41 modules, was 33): each module stays the same size on screen, so it scans as well as the old plain code. `inside` is kept for callers but no longer changes the look.
export const TICKET_QR_SIZE = 'h-[252px] w-[252px]'
export function TierFrame({ tier, children, compact = false }) {
  const f = tierFrame(tier)
  return (
    <div className={`relative ${compact ? 'rounded-[20px] px-[7px] pb-[7px] pt-[22px]' : 'rounded-[24px] px-[9px] pb-[9px] pt-[26px]'}`}
      style={{ background: `linear-gradient(160deg, ${f.from}, ${f.to})` }} data-testid="tier-frame" data-tone={f.tone}>
      <span className={`absolute inset-x-2 top-0 truncate text-center font-display font-extrabold tracking-[0.16em] ${compact ? 'text-[11px] leading-[22px]' : 'text-[13px] leading-[26px]'}`}
        style={{ color: f.ink }} data-testid="tier-frame-label">{f.label}</span>
      {children}
    </div>
  )
}

export default function LiveQr({ seat, inside = false, access = '', size = TICKET_QR_SIZE, onState, compact = false }) { // eslint-disable-line no-unused-vars
  const { state, code, online: isOnline, clockOff } = useLiveCode(seat, { access })
  useEffect(() => { onState?.(state) }, [state]) // eslint-disable-line react-hooks/exhaustive-deps
  const origin = typeof window !== 'undefined' ? window.location.origin : ''
  const ready = state === 'ready' && code
  if (!ready && !isOnline && state !== 'loading') {
    return (
      <div className="flex h-[196px] w-[196px] flex-col items-center justify-center rounded-[26px] border-2 border-dashed border-white/20 bg-white/[0.04]" data-testid="live-qr" data-state="no_cache">
        <span className="flex h-16 w-16 items-center justify-center rounded-full bg-white/10 text-white/60"><WifiOffIcon width="30" height="30" /></span>
        <span className="mt-3 font-display text-[20px] font-semibold">No code saved</span><span className="text-[13px] text-white/55">Open once online first</span>
      </div>
    )
  }
  return (
    <div className="flex flex-col items-center" data-testid="live-qr" data-state={state}>
      <div className="relative">
        <TierFrame tier={seat?.tier} compact={compact}>
          <div className={`${compact ? 'rounded-[15px] p-2' : 'rounded-[18px] p-2.5'} bg-white`}>
            {ready
              ? <QrCode text={seatUrl(origin, seat.view_id, code)} bolt label={`Live ticket ${seat.seat_label || ''}`.trim()} className={`${size} !rounded-none`} />
              : <div className={`${size} flex items-center justify-center text-center text-[13px] font-medium text-black/60`}>
                  {state === 'loading' ? <span className="inline-block h-6 w-6 animate-spin rounded-full border-2 border-black/15 border-t-black/60" aria-label="Loading code" />
                    : state === 'unavailable' ? 'No live code for this ticket' : 'Open once online first'}
                </div>}
          </div>
        </TierFrame>
        {ready && !isOnline && (
          <span className="absolute -bottom-3 left-1/2 inline-flex -translate-x-1/2 items-center gap-1 whitespace-nowrap rounded-full bg-[#1b1709] px-2.5 py-[3px] text-[13px] font-semibold text-brand ring-1 ring-brand/50" data-testid="qr-offline">
            <WifiOffIcon width="13" height="13" />offline · still works
          </span>
        )}
      </div>
      {clockOff && <p className="mt-5 text-[12px] text-amber-300" role="status">Phone clock is off · reconnect to fix</p>}
    </div>
  )
}
