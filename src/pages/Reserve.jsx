import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { eventTitle } from '../lib/text'
import { formatDateRange, formatTimeRange } from '../lib/eventTime'
import { rsvpOffered, perkText, validateReserve, reserveErrorText, ticketPath } from '../lib/rsvp'
import { reserve } from '../lib/rsvpApi'
import { useAuth } from '../lib/auth'
import { accountPrefill } from '../lib/rsvp'

const input = 'mt-1 w-full min-h-[44px] rounded-control bg-raised px-3 text-base'
const mine = (id) => `he-rsvp:${id}`
const saved = (id) => { try { return localStorage.getItem(mine(id)) || '' } catch { return '' } }

// /reserve/:id - a short free-reservation form (name, email, party size). The Reserve pill on the event card links here and only
// shows for an event with RSVP on and no ticket link. After reserving, the guest lands on their private /ticket/:token page.
export default function Reserve() {
  const { id } = useParams()
  const nav = useNavigate()
  const [ev, setEv] = useState(undefined)         // undefined = loading, null = not found
  const [form, setForm] = useState({ name: '', email: '', party_size: 1, website: '' })
  const [errors, setErrors] = useState({})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const set = (k, v) => setForm(f => ({ ...f, [k]: v }))
  const had = saved(id)
  const { user } = useAuth()
  // prefill from the account, without overwriting anything the guest already typed (the name stays editable)
  const prefill = accountPrefill(user)
  useEffect(() => { setForm(f => ({ ...f, name: f.name || prefill.name, email: f.email || prefill.email })) }, [prefill.name, prefill.email])

  useEffect(() => {
    let live = true
    supabase.from('events').select('*').eq('id', id).maybeSingle().then(({ data }) => { if (live) setEv(data || null) }, () => { if (live) setEv(null) })
    return () => { live = false }
  }, [id])

  async function submit(e) {
    e.preventDefault()
    const problems = validateReserve(form)
    setErrors(problems)
    if (Object.keys(problems).length) return
    setBusy(true); setError('')
    try {
      const out = await reserve({ event_id: id, name: form.name, email: form.email, party_size: Number(form.party_size), website: form.website })
      try { localStorage.setItem(mine(id), out.token) } catch { /* private mode: the ticket page still works */ }
      nav(ticketPath(out.token), { state: { fresh: true }, replace: true })
    } catch (err) {
      setError(reserveErrorText(err.code, err.message))
      setBusy(false)
    }
  }

  if (ev === undefined) return <div className="mx-auto max-w-md py-6" aria-busy="true" aria-label="Loading"><div className="skeleton h-72" /></div>
  const open = ev && rsvpOffered(ev, typeof window !== 'undefined' ? window.location.origin : '')
  const when = ev ? [formatDateRange(ev), formatTimeRange(ev.start_time, ev.end_time)].filter(Boolean).join(' · ') : ''
  return (
    <section className="mx-auto max-w-md py-6" data-testid="reserve-page">
      {!open ? (
        <div className="text-center">
          <h1 className="font-display text-xl font-bold uppercase tracking-wide">Reservations are not open</h1>
          <p className="mt-2 text-sm text-gray-400">{ev ? eventTitle(ev) : 'This event'} is not taking reservations here.</p>
        </div>
      ) : (
        <>
          <h1 className="font-display text-xl font-bold uppercase tracking-wide break-words">Reserve · {eventTitle(ev)}</h1>
          {when && <p className="mt-1 text-sm text-muted-foreground">{when}</p>}
          {ev.venue && <p className="text-sm text-muted-foreground">{ev.venue}</p>}
          {had && <p className="mt-3 rounded-control bg-raised p-3 text-sm">You already reserved on this device. <Link to={ticketPath(had)} className="text-brand underline" data-testid="reserve-existing">Open your ticket</Link></p>}
          <form onSubmit={submit} className="mt-4 space-y-3" noValidate data-testid="reserve-form">
            <label className="block text-sm">
              <span className="text-gray-400">Name</span>
              <input value={form.name} onChange={e => set('name', e.target.value)} autoComplete="name" maxLength={120} className={`${input} ${errors.name ? 'ring-2 ring-red-400' : ''}`} aria-invalid={errors.name ? 'true' : undefined} />
              {errors.name && <span className="mt-1 block text-xs text-red-400" role="alert">{errors.name}</span>}
            </label>
            <label className="block text-sm">
              <span className="text-gray-400">Email</span>
              <input type="email" inputMode="email" value={form.email} onChange={e => set('email', e.target.value)} autoComplete="email" maxLength={254} className={`${input} ${errors.email ? 'ring-2 ring-red-400' : ''}`} aria-invalid={errors.email ? 'true' : undefined} />
              {errors.email && <span className="mt-1 block text-xs text-red-400" role="alert">{errors.email}</span>}
            </label>
            <label className="block text-sm">
              <span className="text-gray-400">Guests (including you)</span>
              <select value={form.party_size} onChange={e => set('party_size', e.target.value)} className={input}>
                {Array.from({ length: 10 }, (_, i) => i + 1).map(n => <option key={n} value={n}>{n}</option>)}
              </select>
            </label>
            {/* honeypot: hidden from people, bots fill it */}
            <div aria-hidden="true" className="absolute -left-[9999px] h-0 w-0 overflow-hidden"><label>Website<input tabIndex={-1} autoComplete="off" value={form.website} onChange={e => set('website', e.target.value)} /></label></div>
            {error && <p className="text-sm text-red-400" role="alert" data-testid="reserve-error">{error}</p>}
            <button type="submit" disabled={busy} className="min-h-[48px] w-full rounded-control bg-brand font-bold text-brand-fg disabled:opacity-60">{busy ? 'Reserving…' : 'Reserve'}</button>
            {perkText(ev.rsvp_perk) && <p className="text-center text-xs text-muted-foreground" data-testid="reserve-perk">Reservation perk: {perkText(ev.rsvp_perk)}</p>}
            <p className="text-xs text-gray-400">You’ll get a ticket page with a QR code to show at the door. No email is sent, so screenshot it or bookmark the link.</p>
          </form>
        </>
      )}
      <Link to={`/e/${encodeURIComponent(id)}`} className="mt-6 inline-flex min-h-[44px] items-center text-sm text-brand underline">Back to the event</Link>
    </section>
  )
}
