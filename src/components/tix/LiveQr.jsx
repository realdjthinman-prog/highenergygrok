import { useEffect, useMemo, useState } from 'react'
import QrCode from '../QrCode'
import { getCodeKeys } from '../../lib/ticketApi'
import { getKv, saveCodeKeys, seatKeyName } from '../../lib/ticketKeys'
import { b64ToBytes, liveCode, secondsLeft, seatUrl, windowAt } from '../../lib/ticketEngine'
import { RefreshIcon, WifiOffIcon } from '../Icons'

// The live, rotating QR (API_CONTRACT §4): https://highenergy.app/t/<view_id>#c=<code>, a new 8-character code every 30 s, generated ON
// THE PHONE from the seat's cached secret, so it keeps working offline after one online load. A gold ring around the tile counts the
// window down; the chip under it shows the seconds ("23s"), or "live" once the guest is inside (the same QR re-enters).
// Never a screenshot-able static ticket: a static /t link scans as "Static link" at the door.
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
      try {
        const ans = await getCodeKeys([id], { access })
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
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t) }, [])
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
export default function LiveQr({ seat, inside = false, access = '', size = 'h-[204px] w-[204px]', onState }) {
  const { state, code, left, online: isOnline, clockOff } = useLiveCode(seat, { access })
  useEffect(() => { onState?.(state) }, [state]) // eslint-disable-line react-hooks/exhaustive-deps
  const origin = typeof window !== 'undefined' ? window.location.origin : ''
  const ready = state === 'ready' && code
  const pct = inside ? 100 : (left / 30) * 100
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
      <div className="relative rounded-[26px] p-[5px]">
        <svg className="pointer-events-none absolute inset-0 h-full w-full" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          <rect x="1.5" y="1.5" width="97" height="97" rx="13" fill="none" stroke="rgb(255 255 255 / .12)" strokeWidth="3" vectorEffect="non-scaling-stroke" />
          <rect x="1.5" y="1.5" width="97" height="97" rx="13" fill="none" stroke="hsl(var(--brand))" strokeWidth="4" vectorEffect="non-scaling-stroke"
            pathLength="100" strokeDasharray="100" strokeDashoffset={100 - pct} style={{ transition: 'stroke-dashoffset 1s linear' }} />
        </svg>
        <div className="rounded-[22px] bg-white p-2.5">
          {ready
            ? <QrCode text={seatUrl(origin, seat.view_id, code)} label={`Live ticket ${seat.seat_label || ''}`.trim()} className={`${size} !rounded-none`} />
            : <div className={`${size} flex items-center justify-center text-center text-[13px] font-medium text-black/60`}>
                {state === 'loading' ? <span className="inline-block h-6 w-6 animate-spin rounded-full border-2 border-black/15 border-t-black/60" aria-label="Loading code" />
                  : state === 'unavailable' ? 'No live code for this ticket' : 'Open once online first'}
              </div>}
        </div>
        {ready && (
          <span className="absolute -bottom-3 left-1/2 inline-flex -translate-x-1/2 items-center gap-1 whitespace-nowrap rounded-full bg-[#1b1709] px-2.5 py-[3px] text-[13px] font-semibold tabular-nums text-brand ring-1 ring-brand/50" data-testid="qr-countdown">
            {isOnline ? <RefreshIcon width="13" height="13" /> : <WifiOffIcon width="13" height="13" />}{!isOnline ? 'offline · live' : inside ? 'live' : `${left}s`}
          </span>
        )}
      </div>
      {clockOff && <p className="mt-5 text-[12px] text-amber-300" role="status">Phone clock is off · reconnect to fix</p>}
    </div>
  )
}
