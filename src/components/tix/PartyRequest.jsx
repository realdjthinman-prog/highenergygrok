import { useState } from 'react'
import { MinusIcon, PlusIcon, UsersIcon, SendIcon, BackIcon } from '../Icons'
import { partyRequest, ticketErrorText } from '../../lib/ticketApi'
import { accountBookingName, accountPrefill } from '../../lib/rsvp'
import { requireContact } from '../../lib/phoneAuth'
import { useAuth } from '../../lib/auth'
import { showToast } from '../../lib/toast'

export const PARTY_MIN = 5
export const PARTY_MAX = 500

// "Party request" (5 or more guests): a guest count that starts at 5 and the special accommodations, then one round Send. An admin
// answers with a custom quote by hand (quotes are admin-only for now), so nothing here shows a price. Shown inside the picker sheet.
export default function PartyRequest({ ev, onBack, onDone }) {
  const { user } = useAuth()
  const [guests, setGuests] = useState(PARTY_MIN)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const clamp = (n) => Math.min(PARTY_MAX, Math.max(PARTY_MIN, Math.floor(Number(n) || PARTY_MIN)))
  const send = async () => {
    if (!requireContact(user)) return
    setBusy(true); setError('')
    const who = accountPrefill(user)
    try {
      await partyRequest({ eventId: ev.id, guests: clamp(guests), note: note.trim(), name: accountBookingName(user) || undefined, email: who.email || undefined })
      showToast({ text: 'Request sent · we’ll send you a quote', ms: 4000 })
      onDone()
    } catch (e) { setError(ticketErrorText(e)) }
    setBusy(false)
  }
  return (
    <div className="pb-1" data-testid="party-request">
      <div className="mb-3 flex items-center gap-3">
        <button type="button" onClick={onBack} aria-label="Back to tickets" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-white/10 text-white/80"><BackIcon width="20" height="20" /></button>
        <span className="min-w-0"><span className="block font-display text-[18px] font-semibold uppercase leading-tight">Party request</span><span className="block truncate text-[12.5px] text-white/50">{ev.title}</span></span>
        <span className="ml-auto flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-brand text-brand-fg"><UsersIcon width="22" height="22" /></span>
      </div>
      <div className="flex items-center gap-3 rounded-2xl bg-white/[0.06] px-4 py-3 ring-1 ring-white/10">
        <span className="flex-1 text-[17px] font-semibold">Guests</span>
        <div className="flex items-center gap-1.5" role="group" aria-label="Guests">
          <button type="button" onClick={() => setGuests(g => clamp(g - 1))} disabled={guests <= PARTY_MIN} aria-label="Fewer guests" className={`flex h-9 w-9 items-center justify-center rounded-full ${guests > PARTY_MIN ? 'bg-white/[0.12] text-white' : 'bg-white/5 text-white/30'}`}><MinusIcon width="18" height="18" /></button>
          <input type="number" inputMode="numeric" min={PARTY_MIN} max={PARTY_MAX} value={guests} onChange={e => setGuests(e.target.value === '' ? '' : Math.min(PARTY_MAX, Math.floor(Number(e.target.value) || 0)))} onBlur={() => setGuests(clamp(guests))}
            aria-label="Number of guests" data-testid="party-guests" className="w-14 bg-transparent text-center font-display text-[20px] font-bold tabular-nums text-white outline-none" />
          <button type="button" onClick={() => setGuests(g => clamp(Number(g) + 1))} disabled={guests >= PARTY_MAX} aria-label="More guests" className="flex h-9 w-9 items-center justify-center rounded-full bg-brand text-brand-fg disabled:opacity-40"><PlusIcon width="18" height="18" /></button>
        </div>
      </div>
      <textarea value={note} onChange={e => setNote(e.target.value.slice(0, 1000))} rows={4} placeholder="Special accommodations" aria-label="Special accommodations" data-testid="party-note"
        className="mt-2.5 w-full resize-none rounded-2xl bg-white/[0.06] p-4 text-[15px] leading-relaxed text-white outline-none ring-1 ring-white/10 placeholder:text-white/35 focus:ring-brand/60" />
      {error && <p className="mt-2 text-center text-sm text-red-300" role="alert" data-testid="party-error">{error}</p>}
      <div className="mt-3 flex justify-end">
        <button type="button" onClick={send} disabled={busy || clamp(guests) < PARTY_MIN} aria-label="Send request" data-testid="party-send"
          className="flex h-16 w-16 items-center justify-center rounded-full bg-brand text-brand-fg shadow-[0_8px_26px_rgb(232_186_48/0.3)] transition active:scale-95 disabled:opacity-55">
          {busy ? <span className="inline-block h-6 w-6 animate-spin rounded-full border-[3px] border-black/20 border-t-black" aria-label="Sending" /> : <SendIcon width="28" height="28" />}
        </button>
      </div>
    </div>
  )
}
