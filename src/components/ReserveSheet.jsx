import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Link } from 'react-router-dom'
import { useAuth } from '../lib/auth'
import { accountPrefill, perkText, validateReserve, reserveErrorText, ticketPath, payPrefLabel } from '../lib/rsvp'
import PayPrefChoice from './PayPrefChoice'
import { reserve } from '../lib/rsvpApi'
import { eventTitle } from '../lib/text'
import { formatDateRange, formatTimeRange } from '../lib/eventTime'
import { useSheetPresence } from '../lib/sheetPresence'
import { TicketIcon, UserIcon, CloseIcon, CheckIcon } from './Icons'
import QrCode from './QrCode'

const mine = (id) => `he-rsvp:${id}`
const saved = (id) => { try { return localStorage.getItem(mine(id)) || '' } catch { return '' } }

// The compact reserve sheet, docked to the bottom in the gold-glass material of the badge sheet.
//   form:         the perk (as typed), a guests stepper (− n +), the name prefilled from the account, then two chips "Pay Now" | "Pay Later": tapping one reserves (one tap) and records the choice.
//                 The email is the account's, so there is no email field (it only appears if the account has none).
//   confirmation: QR, event name, date, perk, guest count. Same content as /ticket/:token.
export default function ReserveSheet({ ev, onClose, initialDone = null }) {
  useSheetPresence()   // body data-sheet-open / --sheet-top while this sheet is up (shared signal, src/lib/sheetPresence.js)
  const { user } = useAuth()
  const prefill = accountPrefill(user)
  const [name, setName] = useState(prefill.name)
  const [email, setEmail] = useState(prefill.email)
  const [party, setParty] = useState(1)
  const [errors, setErrors] = useState({})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [done, setDone] = useState(initialDone)   // { token, name, party_size, pay_pref } after confirming
  const picked = useRef(null)   // which chip was tapped: 'now' | 'later'
  const panelRef = useRef(null)
  const had = saved(ev?.id)

  useEffect(() => { setName(n => n || prefill.name); setEmail(m => m || prefill.email) }, [prefill.name, prefill.email])

  useEffect(() => {
    const id = requestAnimationFrame(() => panelRef.current?.focus())
    const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); onClose() } }
    window.addEventListener('keydown', onKey)
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { cancelAnimationFrame(id); window.removeEventListener('keydown', onKey); document.body.style.overflow = prev }
  }, [onClose])

  async function submit(e) {
    e.preventDefault()
    const form = { name, email, party_size: party }
    const problems = validateReserve(form)
    setErrors(problems)
    if (Object.keys(problems).length) return
    setBusy(true); setError('')
    const pref = picked.current
    try {
      const out = await reserve({ event_id: ev.id, name: name.trim(), email: email.trim(), party_size: party, website: '', ...(pref ? { pay_pref: pref } : {}) })
      try { localStorage.setItem(mine(ev.id), out.token) } catch { /* private mode */ }
      setDone({ token: out.token, name: out.name || name.trim(), party_size: out.party_size || party, pay_pref: out.pay_pref ?? pref })
    } catch (err) {
      setError(reserveErrorText(err.code, err.message))
    } finally {
      setBusy(false)
    }
  }

  const perk = perkText(ev?.rsvp_perk)
  const when = ev ? [formatDateRange(ev), formatTimeRange(ev.start_time, ev.end_time)].filter(Boolean).join(' · ') : ''
  const origin = typeof window !== 'undefined' ? window.location.origin : ''
  const step = 'flex h-11 w-11 items-center justify-center rounded-full border border-primary/40 bg-white/5 text-2xl leading-none text-primary disabled:opacity-30'

  return createPortal(
    <>
      <div className="badge-sheet-dim" onClick={onClose} aria-hidden="true" data-testid="reserve-dim" />
      <div ref={panelRef} role="dialog" aria-modal="true" aria-label={done ? 'Reserved' : 'Reserve'} tabIndex={-1}
        className="badge-sheet animate-sheet-in" data-testid={done ? 'reserve-confirmed' : 'reserve-sheet'}>
        <div className="relative mb-2 flex h-6 items-center justify-center">
          <div className="h-1 w-10 rounded-full bg-white/25" aria-hidden="true" />
          <button type="button" onClick={onClose} className="touch absolute -right-2 top-1/2 -translate-y-1/2 rounded-full text-white/60" aria-label="Close"><CloseIcon width="20" height="20" /></button>
        </div>

        {done ? (
          <div className="flex flex-col items-center pb-2 pt-1 text-center">
            <span className="mb-3 flex h-9 w-9 items-center justify-center rounded-full bg-primary text-[#17120a]" aria-hidden="true"><CheckIcon width="20" height="20" /></span>
            <QrCode text={`${origin}${ticketPath(done.token)}`} label="Ticket QR code" className="h-44 w-44" />
            <h2 className="mt-4 font-display text-lg font-bold uppercase tracking-wide break-words text-white">{eventTitle(ev)}</h2>
            {when && <p className="mt-0.5 text-sm text-primary">{when}</p>}
            <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
              {perk && <span className="inline-flex items-center gap-1.5 rounded-full border border-primary/40 bg-primary/15 px-3 py-1 text-sm font-semibold text-primary" data-testid="confirmed-perk"><TicketIcon width="16" height="16" />{perk}</span>}
              <span className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/5 px-3 py-1 text-sm font-semibold text-white/90" data-testid="confirmed-guests" aria-label={done.party_size === 1 ? '1 guest' : `${done.party_size} guests`}><UserIcon width="16" height="16" />{done.party_size}</span>
              {payPrefLabel(done.pay_pref) && <span className="inline-flex items-center rounded-full border border-white/15 bg-white/5 px-3 py-1 text-sm font-semibold text-white/90" data-testid="confirmed-pay-pref">{payPrefLabel(done.pay_pref)}</span>}
            </div>
          </div>
        ) : (
          <form onSubmit={submit} noValidate data-testid="reserve-form" className="pb-1">
            {perk && (
              <p className="flex items-center justify-center gap-2 px-8 text-center font-display text-xl font-bold text-primary break-words" data-testid="reserve-perk">
                <TicketIcon width="22" height="22" className="shrink-0" />{perk}
              </p>
            )}
            {had && (
              <p className="mt-3 text-center text-sm"><Link to={ticketPath(had)} className="inline-flex items-center gap-1.5 text-brand underline" data-testid="reserve-existing"><TicketIcon width="16" height="16" />Your ticket</Link></p>
            )}
            <div className="mt-5 flex items-center justify-center gap-6" role="group" aria-label="Guests">
              <button type="button" onClick={() => setParty(p => Math.max(1, p - 1))} disabled={party <= 1} className={step} aria-label="Fewer guests">−</button>
              <span className="flex min-w-[3.5rem] items-center justify-center gap-1.5 text-2xl font-semibold tabular-nums text-white" data-testid="reserve-guests" aria-live="polite">
                <UserIcon width="20" height="20" className="text-white/60" />{party}
              </span>
              <button type="button" onClick={() => setParty(p => Math.min(10, p + 1))} disabled={party >= 10} className={step} aria-label="More guests">+</button>
            </div>
            <label className="mt-5 block">
              <span className="sr-only">Name</span>
              <span className="relative block">
                <UserIcon width="18" height="18" className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-white/50" />
                <input value={name} onChange={e => setName(e.target.value)} autoComplete="name" maxLength={120} placeholder="Name"
                  className={`min-h-[48px] w-full rounded-control bg-white/10 pl-10 pr-3 text-base text-white placeholder:text-white/40 outline-none ring-1 ${errors.name ? 'ring-red-400' : 'ring-white/10 focus:ring-primary/60'}`}
                  aria-invalid={errors.name ? 'true' : undefined} data-testid="reserve-name" />
              </span>
              {errors.name && <span className="mt-1 block text-xs text-red-400" role="alert">{errors.name}</span>}
            </label>
            {!prefill.email && (
              <label className="mt-3 block">
                <span className="sr-only">Email</span>
                <input type="email" inputMode="email" value={email} onChange={e => setEmail(e.target.value)} autoComplete="email" maxLength={254} placeholder="Email"
                  className={`min-h-[48px] w-full rounded-control bg-white/10 px-3.5 text-base text-white placeholder:text-white/40 outline-none ring-1 ${errors.email ? 'ring-red-400' : 'ring-white/10 focus:ring-primary/60'}`}
                  aria-invalid={errors.email ? 'true' : undefined} />
                {errors.email && <span className="mt-1 block text-xs text-red-400" role="alert">{errors.email}</span>}
              </label>
            )}
            {error && <p className="mt-3 text-center text-sm text-red-400" role="alert" data-testid="reserve-error">{error}</p>}
            {/* One tap reserves: the tapped chip is the choice (Pay Now / Pay Later). Enter in a field submits with no choice. */}
            {busy
              ? <div className="mt-4 flex min-h-[3rem] items-center justify-center" role="status"><span className="inline-block h-5 w-5 animate-spin rounded-full border-2 border-primary/30 border-t-primary" aria-label="Confirming" /></div>
              : <PayPrefChoice mode="submit" onPick={(k) => { picked.current = k }} className="mt-4" />}
          </form>
        )}
      </div>
    </>,
    document.body,
  )
}
