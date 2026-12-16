import { useCallback, useEffect, useRef, useState } from 'react'
import { useParams } from 'react-router-dom'
import Door from './Door'
import { clearDoorCache } from '../../components/tix/DoorGuests'
import { KeyIcon, ShieldIcon, ClockIcon, WarnIcon } from '../../components/Icons'
import { doorPublic, doorRedeem, doorWhoAmI, doorSignOut, setDoorMode, ticketErrorText, DOOR_SIGNED_OUT } from '../../lib/ticketApi'
import { formatShortDate } from '../../lib/eventTime'

// /d/<token>: a door-link phone (api/_lib/doorLinks.js). No account: the host e-mailed this staffer a 6-digit code; link + code give the
// phone a door session in an httpOnly cookie (this page never sees it). Then the normal Door screen runs in staff mode. Signed out (host
// removed the phone, turned the link off, the event ended): back to this screen, the saved guest list wiped.
const ctxOf = (s) => (s?.ctx?.kind === 'link' ? { linkId: s.ctx.id, staff: true } : { eventId: s?.ctx?.id, staff: true })
const minutesLeft = (iso) => Math.max(1, Math.ceil((Date.parse(iso) - Date.now()) / 60000))

export default function DoorJoin() {
  const { token } = useParams()
  const [pub, setPub] = useState(null)          // door-public answer, or { error }
  const [session, setSession] = useState(null)
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [note, setNote] = useState('')
  const inputRef = useRef(null)
  useEffect(() => { setDoorMode(true); return () => setDoorMode(false) }, [])
  const load = useCallback(async () => {
    try {
      const p = await doorPublic(token)
      setPub(p)
      if (p.signed_in) { try { setSession(await doorWhoAmI()) } catch { /* sign in again */ } }
    } catch (e) { setPub({ error: e }) }
  }, [token])
  useEffect(() => { load() }, [load])
  useEffect(() => {
    const off = () => { setSession(s => { if (s) clearDoorCache(ctxOf(s)); return null }); setNote('This phone was signed out of the door. Ask the host for a new code.') }
    window.addEventListener(DOOR_SIGNED_OUT, off); return () => window.removeEventListener(DOOR_SIGNED_OUT, off)
  }, [])
  const submit = async (e) => {
    e.preventDefault()
    const c = code.replace(/\D/g, '')
    if (c.length !== 6) { setErr('Enter the 6-digit code from the e-mail'); return }
    setBusy(true); setErr(''); setNote('')
    try { setSession(await doorRedeem(token, c)); setCode('') } catch (x) {
      if (x.code === 'locked') setPub(p => ({ ...(p || {}), state: 'locked', locked_until: x.body?.locked_until }))
      setErr(ticketErrorText(x)); setCode(''); inputRef.current?.focus()
    }
    setBusy(false)
  }
  const signOut = async () => {
    const s = session
    try { await doorSignOut() } catch { /* the cookie expires anyway */ }
    if (s) await clearDoorCache(ctxOf(s))
    setSession(null); setNote('Signed out. You need a new code to scan again.'); load()
  }

  if (session) return <Door staff={session} onSignOut={signOut} />

  const t = pub?.ctx
  const state = pub?.error ? 'missing' : pub?.state
  const when = t?.event_date ? formatShortDate(t.event_date)?.replace(',', '') : ''
  return (
    <div className="mx-auto flex min-h-[calc(100dvh-5.5rem)] max-w-md flex-col px-1 pb-6 pt-4" data-testid="door-join">
      <div className="flex items-center gap-3">
        <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-brand/15 text-brand ring-1 ring-brand/40"><KeyIcon width="22" height="22" /></span>
        <div className="min-w-0">
          <p className="text-[12px] font-semibold uppercase tracking-wide text-white/50">Door staff</p>
          <p className="truncate font-display text-[20px] font-bold leading-tight" data-testid="door-join-title">{pub === null ? ' ' : t?.title || 'Door link'}</p>
          {(when || t?.venue) && <p className="truncate text-[13px] text-white/60">{[when, t?.venue].filter(Boolean).join(' · ')}</p>}
        </div>
      </div>
      {pub === null ? <div className="skeleton mt-6 h-40" /> : state === 'open' || state === 'locked' ? (
        <form onSubmit={submit} className="mt-6 rounded-3xl bg-white/[0.05] p-4 ring-1 ring-white/10">
          <label htmlFor="door-code" className="block text-[15px] font-semibold">Code from your e-mail</label>
          <p className="mt-0.5 text-[12.5px] text-white/55">6 digits · works once, on this phone, for 10 minutes</p>
          <input id="door-code" ref={inputRef} value={code} onChange={e => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))} inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]*" maxLength={6}
            placeholder="••••••" aria-label="6-digit code" data-testid="door-join-code" disabled={state === 'locked'}
            className="mt-3 h-16 w-full rounded-2xl bg-black/30 text-center font-mono text-[32px] tracking-[0.4em] outline-none ring-1 ring-white/15 placeholder:text-white/25 focus:ring-brand/70 disabled:opacity-50" />
          {state === 'locked' && <p className="mt-2 flex items-center gap-1.5 text-[13px] text-amber-300" role="alert"><ClockIcon width="15" height="15" />Too many wrong codes. Try again in {pub.locked_until ? minutesLeft(pub.locked_until) : 15} min.</p>}
          {err && state !== 'locked' && <p className="mt-2 text-[13px] text-red-300" role="alert" data-testid="door-join-error">{err}</p>}
          <button type="submit" disabled={busy || state === 'locked' || code.length !== 6} data-testid="door-join-go" className="mt-4 flex h-14 w-full items-center justify-center rounded-2xl bg-brand font-display text-[18px] font-bold text-brand-fg disabled:opacity-50">
            {busy ? 'Checking…' : 'Start scanning'}
          </button>
        </form>
      ) : (
        <div className="mt-6 rounded-3xl bg-white/[0.05] p-5 text-center ring-1 ring-white/10" data-testid="door-join-closed">
          <WarnIcon width="28" height="28" className="mx-auto text-amber-300" />
          <p className="mt-2 text-[16px] font-semibold">{state === 'ended' ? 'This event is over' : state === 'off' ? 'The host turned this door link off' : 'This door link doesn’t work'}</p>
          <p className="mt-1 text-[13px] text-white/55">Ask the host for a new link{state === 'ended' ? ' for the next event' : ''}.</p>
          {pub?.error && pub.error.code !== 'not_found' && <p className="mt-2 text-[12.5px] text-white/45">{ticketErrorText(pub.error)}</p>}
        </div>
      )}
      {note && <p className="mt-3 text-center text-[13px] text-amber-200" role="status" data-testid="door-join-note">{note}</p>}
      <ul className="mt-auto space-y-1.5 pt-6 text-[12.5px] text-white/50">
        <li className="flex gap-2"><ShieldIcon width="15" height="15" className="mt-0.5 shrink-0" />You can scan, check guests in and use the guest list. Nothing else.</li>
        <li className="flex gap-2"><ClockIcon width="15" height="15" className="mt-0.5 shrink-0" />This phone signs out by itself after the event.</li>
      </ul>
    </div>
  )
}
