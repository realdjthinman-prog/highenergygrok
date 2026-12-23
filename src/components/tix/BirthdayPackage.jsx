import { useRef, useState } from 'react'
import { BackIcon, CloseIcon, ImageIcon, CheckIcon, ClockIcon, CardIcon, UsersIcon, UserIcon, StarIcon, TicketIcon, EventsIcon, NoteIcon } from '../Icons'
import { GoldButton } from './TixUi'
import { useAuth } from '../../lib/auth'
import { partyBook, partyPhoto, ticketErrorText } from '../../lib/ticketApi'
import { preparePhoto, uploadPhoto, browserPut } from '../../lib/partyUpload'
import { packageCutoff, bookingsClosed, dayLabel, PACKAGE_TYPES, NOTE_MAX, cleanNote, noteLength, noteOf } from '../../lib/partyPackage'
import { accountBookingName, accountPrefill } from '../../lib/rsvp'
import { requireContact } from '../../lib/phoneAuth'
import { usd } from '../../lib/ticketEngine'
import { beginCheckout as adBeginCheckout } from '../../lib/adAttr'

const field = 'h-[50px] w-full rounded-[14px] bg-white/[0.07] px-3.5 text-[16px] text-white outline-none ring-1 ring-white/10 placeholder:text-white/35 focus:ring-brand/60'
// "Includes: Custom Flyer, Booth, 6 Passes" -> chips. Only what the host typed in the tier's notes; nothing is added.
const includesOf = (notes) => String(notes || '').replace(/^\s*includes?\s*:?\s*/i, '').split(/[,;·•\n]/).map((s) => s.trim()).filter(Boolean).slice(0, 6)
const chipIcon = (s) => (/flyer|photo/i.test(s) ? ImageIcon : /booth|table|bottle|vip/i.test(s) ? StarIcon : /pass|ticket|entr/i.test(s) ? TicketIcon : CheckIcon)
const newKey = () => (globalThis.crypto?.randomUUID?.() || String(Date.now()) + Math.random().toString(36).slice(2)).replace(/-/g, '')

// The Birthday Package form (mockup 02): honoree, birthday, the photo for the flyer, optional guest names, a note, the consent tick, then
// Pay. Shown inside the picker sheet. The photo goes straight to the PRIVATE bucket (presigned PUT) BEFORE the booking; Pay then books
// (seats held 30 minutes, like any booking) and goes to Stripe Checkout. The upload and the idempotency key are kept across a retry, so a
// failed payment page never uploads twice or books twice.
export default function BirthdayPackage({ ev, tier, onBack, onClose }) {
  const { user } = useAuth()
  const pkg = tier.package
  const label = PACKAGE_TYPES[pkg.type]?.label || 'Package'
  const noteCfg = noteOf(pkg)                                  // { on, label }: the host's question, or no note at all
  const [honoree, setHonoree] = useState('')
  const [birthday, setBirthday] = useState('')
  const [names, setNames] = useState(() => Array(Math.max(0, pkg.seats - 1)).fill(''))
  const [note, setNote] = useState('')
  const [consent, setConsent] = useState(false)
  const [file, setFile] = useState(null)
  const [preview, setPreview] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const sent = useRef({ key: newKey(), photo: null, photoFor: null })
  const input = useRef(null)
  const closed = bookingsClosed(ev.event_date)
  const cutoff = packageCutoff(ev.event_date)
  const total = Math.round(tier.price * 100)
  const pick = (f) => {
    if (!f) return
    setFile(f); setError('')
    setPreview((old) => { if (old) URL.revokeObjectURL(old); return URL.createObjectURL(f) })
  }
  const missing = (pkg.needs.honoree && !honoree.trim()) ? 'Who is the birthday for?' : (pkg.needs.birthday && !birthday) ? 'Add the birthday' : (pkg.needs.photo && !file) ? 'Add a photo for the flyer' : !consent ? 'Tick the box to continue' : ''
  const pay = async () => {
    if (missing) { setError(missing); return }
    if (!requireContact(user)) return
    setBusy(true); setError('')
    try {
      let photo = null
      if (file) {
        if (sent.current.photoFor !== file) { sent.current.photo = await uploadPhoto(await preparePhoto(file), { partyPhoto, put: browserPut }); sent.current.photoFor = file }
        photo = sent.current.photo
      }
      const who = accountPrefill(user)
      const attr = adBeginCheckout({ eventId: ev.id, title: ev.title, value: total / 100, count: pkg.seats, kind: 'ticket' })
      const out = await partyBook({ eventId: ev.id, tierId: tier.id, key: sent.current.key, name: accountBookingName(user) || undefined, email: who.email || undefined,
        honoree_name: honoree.trim(), honoree_birthday: birthday || undefined, names: names.map((n) => n.trim()), note: noteCfg.on ? cleanNote(note) : '', consent: true, photo, attr })
      if (out.checkout_url) { window.location.assign(out.checkout_url); return }
      window.location.assign(out.package_path)
    } catch (e) { setError(e?.message && !e.code ? e.message : ticketErrorText(e)); if (e?.code === 'tier_sold_out') setError('That package just sold out') }
    setBusy(false)
  }
  const chips = includesOf(tier.notes)
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="package-form">
      <div className="flex shrink-0 items-center gap-2.5 px-4 pb-2.5">
        <button type="button" onClick={onBack} aria-label="Back to tickets" className="chrome flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-white/85"><BackIcon width="20" height="20" /></button>
        <span className="min-w-0 flex-1"><span className="block font-display text-[17px] font-semibold uppercase leading-tight text-white">{label}</span><span className="block truncate text-[13px] text-white/55">{ev.title}</span></span>
        <span className="font-display text-[22px] font-bold text-[#F2C744]" data-testid="package-price">{usd(total)}</span>
        {onClose && <button type="button" onClick={onClose} aria-label="Close" className="chrome flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-white/85"><CloseIcon width="20" height="20" /></button>}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-4">
        <div className="flex flex-wrap gap-2" data-testid="package-includes">
          {chips.length > 0 ? chips.map((c, i) => { const Ic = chipIcon(c); return <span key={i} className="chrome inline-flex h-[34px] items-center gap-1.5 rounded-full px-3 text-[13.5px] font-semibold text-white/90"><Ic width="16" height="16" fill="none" className="text-[#F2C744]" />{c}</span> })
            : <span className="chrome inline-flex h-[34px] items-center gap-1.5 rounded-full px-3 text-[13.5px] font-semibold text-white/90"><UsersIcon width="16" height="16" className="text-[#F2C744]" />{pkg.seats} people</span>}
        </div>
        {closed ? (
          <p className="mt-3 rounded-2xl bg-amber-400/10 px-3.5 py-3 text-[14px] text-amber-200 ring-1 ring-amber-400/30" data-testid="package-closed">Birthday packages for this night closed on {dayLabel(cutoff)}. Tickets are still on sale in the picker.</p>
        ) : (
          <>
            <p className="mt-3 flex items-center gap-1.5 text-[13px] text-[#F2C744]/90" data-testid="package-cutoff"><ClockIcon width="15" height="15" className="shrink-0" />Closes {dayLabel(cutoff)} · 2 business days</p>
            <div className="space-y-3.5 pt-1">
              {pkg.needs.honoree && <label className="mt-2 block"><span className="mb-1.5 flex items-center gap-1.5 text-[13px] text-white/55"><UserIcon width="15" height="15" />Who is the birthday for?</span>
                <input value={honoree} onChange={(e) => setHonoree(e.target.value.slice(0, 80))} placeholder="Name on the flyer" aria-label="Birthday person" autoComplete="off" className={field} data-testid="package-honoree" /></label>}
              {pkg.needs.birthday && <label className="block"><span className="mb-1.5 flex items-center gap-1.5 text-[13px] text-white/55"><EventsIcon width="15" height="15" />Birthday</span>
                <input type="date" value={birthday} onChange={(e) => setBirthday(e.target.value)} aria-label="Birthday" className={field + ' appearance-none'} data-testid="package-birthday" /></label>}
              {pkg.needs.photo && (
                <div>
                  <span className="mb-1.5 flex items-center gap-1.5 text-[13px] text-white/55"><ImageIcon width="15" height="15" />Photo for the flyer</span>
                  <div className="chrome chrome-gold flex items-center gap-3 rounded-2xl p-2.5" data-testid="package-photo">
                    <span className="flex h-[58px] w-[58px] shrink-0 items-center justify-center overflow-hidden rounded-xl bg-white/[0.06] text-white/50">{preview ? <img src={preview} alt="" className="h-full w-full object-cover" /> : <ImageIcon width="26" height="26" />}</span>
                    <span className="min-w-0 flex-1"><span className="block text-[16px] font-semibold text-white">{file ? 'Photo added' : 'Add a photo'}</span><span className="block break-words text-[12.5px] leading-snug text-white/50">{file ? file.name : 'JPG or PNG · up to 15 MB'}</span></span>
                    <button type="button" onClick={() => input.current?.click()} aria-label={file ? 'Change photo' : 'Add photo'} className="gold flex h-[38px] shrink-0 items-center justify-center rounded-full px-4 text-[15px] font-bold">{file ? 'Change' : 'Add'}</button>
                    <input ref={input} type="file" accept="image/*" className="hidden" onChange={(e) => { pick(e.target.files?.[0]); e.target.value = '' }} data-testid="package-photo-input" />
                  </div>
                </div>
              )}
              {pkg.needs.names && pkg.seats > 1 && (
                <div><span className="mb-1.5 block text-[13px] text-white/55">Your party (optional). Names go on each invite</span>
                  <div className="grid grid-cols-3 gap-2">{names.map((n, i) => <input key={i} value={n} onChange={(e) => setNames((a) => a.map((x, j) => (j === i ? e.target.value.slice(0, 40) : x)))} placeholder={'Guest ' + (i + 2)} aria-label={'Guest ' + (i + 2) + ' name'} className="h-11 min-w-0 rounded-xl bg-white/[0.07] px-3 text-[16px] text-white outline-none ring-1 ring-white/10 placeholder:text-white/35 focus:ring-brand/60" />)}</div></div>
              )}
              {noteCfg.on && (
                <label className="block" data-testid="package-note-field">
                  <span className="mb-1.5 flex items-center justify-between gap-2 text-[13px] text-white/55"><span className="flex items-center gap-1.5" data-testid="package-note-label"><NoteIcon width="15" height="15" />{noteCfg.label} <span className="text-white/35">· optional</span></span>
                    <span aria-live="polite" className={'tabular-nums ' + (noteLength(note) >= NOTE_MAX ? 'text-amber-300' : noteLength(note) >= NOTE_MAX - 20 ? 'text-white/70' : 'text-white/35')} data-testid="package-note-count">{noteLength(note)}/{NOTE_MAX}</span></span>
                  <textarea value={note} onChange={(e) => setNote(Array.from(e.target.value.replace(/[\r\n]+/g, ' ')).slice(0, NOTE_MAX).join(''))} rows={2}
                    placeholder="Cake at midnight, bottle choice, a surprise" aria-label={noteCfg.label} data-testid="package-note"
                    className="w-full resize-none rounded-[14px] bg-white/[0.07] p-3.5 text-[16px] leading-relaxed text-white outline-none ring-1 ring-white/10 placeholder:text-white/35 focus:ring-brand/60" />
                </label>
              )}
              <label className="flex items-center gap-3 px-0.5 text-[13.5px] leading-snug text-white/70">
                <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} className="h-5 w-5 shrink-0 accent-[hsl(var(--brand))]" data-testid="package-consent" />
                <span>I can share this photo for the flyer · <a href="/terms" target="_blank" rel="noopener noreferrer" className="text-[#F2C744] underline">Terms</a></span>
              </label>
            </div>
          </>
        )}
      </div>
      {!closed && (
        <div className="shrink-0 border-t border-brand/25 bg-[#0d0a06] px-4 pb-[calc(1rem+env(safe-area-inset-bottom))] pt-3" data-testid="package-footer">
          <div className="flex items-baseline justify-between px-0.5 pb-2"><span className="text-[13.5px] text-white/55">{pkg.seats} entries</span><span className="font-display text-[26px] font-bold" data-testid="package-total">{usd(total)}</span></div>
          {error && <p className="mb-2 text-center text-sm text-red-300" role="alert" data-testid="package-error">{error}</p>}
          <GoldButton icon={CardIcon} busy={busy} disabled={busy} onClick={pay} className="!text-[17px]" data-testid="package-pay">Pay {usd(total)}</GoldButton>
        </div>
      )}
    </div>
  )
}
