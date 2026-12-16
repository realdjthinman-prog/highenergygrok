import { useRef, useState } from 'react'
import { BackIcon, GiftIcon, ImageIcon, CheckIcon, ClockIcon, CardIcon, UsersIcon, UserIcon } from '../Icons'
import { GoldButton } from './TixUi'
import { useAuth } from '../../lib/auth'
import { partyBook, partyPhoto, ticketErrorText } from '../../lib/ticketApi'
import { preparePhoto, uploadPhoto, browserPut } from '../../lib/partyUpload'
import { packageCutoff, bookingsClosed, dayLabel, dueBy, detroitDay, PACKAGE_TYPES, NOTE_MAX, cleanNote, noteLength, noteOf } from '../../lib/partyPackage'
import { accountBookingName, accountPrefill } from '../../lib/rsvp'
import { requireContact } from '../../lib/phoneAuth'
import { usd } from '../../lib/ticketEngine'
import { metaPixel } from '../../lib/metaPixel'

const field = 'h-12 w-full rounded-xl bg-white/[0.07] px-3.5 text-[16px] text-white outline-none ring-1 ring-white/10 placeholder:text-white/35 focus:ring-brand/60'
const newKey = () => (globalThis.crypto?.randomUUID?.() || String(Date.now()) + Math.random().toString(36).slice(2)).replace(/-/g, '')

// The Birthday Package form (mockup 02): honoree, birthday, the photo for the flyer, optional guest names, a note, the consent tick, then
// Pay. Shown inside the picker sheet. The photo goes straight to the PRIVATE bucket (presigned PUT) BEFORE the booking; Pay then books
// (seats held 30 minutes, like any booking) and goes to Stripe Checkout. The upload and the idempotency key are kept across a retry, so a
// failed payment page never uploads twice or books twice.
export default function BirthdayPackage({ ev, tier, onBack }) {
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
  const eta = dueBy(detroitDay(), ev.event_date)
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
      const attr = metaPixel.beginCheckout({ eventId: ev.id, title: ev.title, value: total / 100, count: pkg.seats, kind: 'ticket' })
      const out = await partyBook({ eventId: ev.id, tierId: tier.id, key: sent.current.key, name: accountBookingName(user) || undefined, email: who.email || undefined,
        honoree_name: honoree.trim(), honoree_birthday: birthday || undefined, names: names.map((n) => n.trim()), note: noteCfg.on ? cleanNote(note) : '', consent: true, photo, attr })
      if (out.checkout_url) { window.location.assign(out.checkout_url); return }
      window.location.assign(out.package_path)
    } catch (e) { setError(e?.message && !e.code ? e.message : ticketErrorText(e)); if (e?.code === 'tier_sold_out') setError('That package just sold out') }
    setBusy(false)
  }
  return (
    <div className="pb-1" data-testid="package-form">
      <div className="mb-3 flex items-center gap-3">
        <button type="button" onClick={onBack} aria-label="Back to tickets" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-white/10 text-white/80"><BackIcon width="20" height="20" /></button>
        <span className="min-w-0"><span className="block font-display text-[18px] font-semibold uppercase leading-tight">{label}</span><span className="block truncate text-[12.5px] text-white/50">{ev.title}</span></span>
        <span className="ml-auto flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-brand text-brand-fg"><GiftIcon width="22" height="22" /></span>
      </div>
      <div className="rounded-2xl bg-white/[0.06] px-3.5 py-3 ring-1 ring-white/10">
        <p className="flex items-center justify-between gap-2 text-[16px] font-semibold"><span>{tier.notes || ('Entry for ' + pkg.seats)}</span><span className="inline-flex items-center gap-1 rounded-full bg-white/10 px-2.5 py-0.5 text-[13px]"><UsersIcon width="14" height="14" />{pkg.seats} people</span></p>
      </div>
      {closed ? (
        <p className="mt-3 rounded-2xl bg-amber-400/10 px-3.5 py-3 text-[14px] text-amber-200 ring-1 ring-amber-400/30" data-testid="package-closed">Birthday packages for this night closed on {dayLabel(cutoff)}. Tickets are still on sale in the picker.</p>
      ) : (
        <>
          <div className="mt-2.5 space-y-2.5">
            {pkg.needs.honoree && <label className="block"><span className="mb-1 flex items-center gap-1.5 text-[12.5px] text-white/55"><UserIcon width="14" height="14" />Who is the birthday for?</span>
              <input value={honoree} onChange={(e) => setHonoree(e.target.value.slice(0, 80))} placeholder="Name on the flyer" aria-label="Birthday person" autoComplete="off" className={field} data-testid="package-honoree" /></label>}
            {pkg.needs.birthday && <label className="block"><span className="mb-1 block text-[12.5px] text-white/55">Birthday</span>
              <input type="date" value={birthday} onChange={(e) => setBirthday(e.target.value)} aria-label="Birthday" className={field} data-testid="package-birthday" /></label>}
            {pkg.needs.photo && (
              <div className="flex items-center gap-3 rounded-2xl bg-brand/[0.06] p-3 ring-1 ring-brand/40" data-testid="package-photo">
                <span className="flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-white/10 text-white/50">{preview ? <img src={preview} alt="" className="h-full w-full object-cover" /> : <ImageIcon width="26" height="26" />}</span>
                <span className="min-w-0 flex-1"><span className="block text-[15px] font-semibold">Photo for the flyer</span><span className="block text-[12.5px] leading-snug text-white/55">{file ? file.name : 'A clear, well-lit photo of the birthday person. JPG or PNG, up to 15 MB.'}</span></span>
                <button type="button" onClick={() => input.current?.click()} aria-label={file ? 'Change photo' : 'Add photo'} className="flex h-11 shrink-0 items-center justify-center rounded-full bg-brand px-4 text-[14px] font-bold text-brand-fg">{file ? 'Change' : 'Add'}</button>
                <input ref={input} type="file" accept="image/*" className="hidden" onChange={(e) => { pick(e.target.files?.[0]); e.target.value = '' }} data-testid="package-photo-input" />
              </div>
            )}
            {pkg.needs.names && pkg.seats > 1 && (
              <div><span className="mb-1 block text-[12.5px] text-white/55">Your party (optional). Names go on each invite</span>
                <div className="grid grid-cols-3 gap-2">{names.map((n, i) => <input key={i} value={n} onChange={(e) => setNames((a) => a.map((x, j) => (j === i ? e.target.value.slice(0, 40) : x)))} placeholder={'Guest ' + (i + 2)} aria-label={'Guest ' + (i + 2) + ' name'} className="h-11 min-w-0 rounded-xl bg-white/[0.07] px-3 text-[15px] text-white outline-none ring-1 ring-white/10 placeholder:text-white/35 focus:ring-brand/60" />)}</div></div>
            )}
            {noteCfg.on && (
              <label className="block" data-testid="package-note-field">
                <span className="mb-1 flex items-baseline justify-between gap-2 text-[12.5px] text-white/55"><span data-testid="package-note-label">{noteCfg.label} <span className="text-white/35">(optional)</span></span>
                  <span aria-live="polite" className={'tabular-nums ' + (noteLength(note) >= NOTE_MAX ? 'text-amber-300' : noteLength(note) >= NOTE_MAX - 20 ? 'text-white/70' : 'text-white/35')} data-testid="package-note-count">{noteLength(note)}/{NOTE_MAX}</span></span>
                <textarea value={note} onChange={(e) => setNote(Array.from(e.target.value.replace(/[\r\n]+/g, ' ')).slice(0, NOTE_MAX).join(''))} rows={3}
                  placeholder="Cake at midnight, bottle choice, a surprise" aria-label={noteCfg.label} data-testid="package-note"
                  className="w-full resize-none rounded-xl bg-white/[0.07] p-3.5 text-[15px] leading-relaxed text-white outline-none ring-1 ring-white/10 placeholder:text-white/35 focus:ring-brand/60" />
              </label>
            )}
          </div>
          <p className="mt-2.5 flex items-start gap-2 rounded-2xl bg-brand/[0.07] px-3 py-2.5 text-[13px] leading-snug text-brand ring-1 ring-brand/30" data-testid="package-cutoff"><ClockIcon width="16" height="16" className="mt-0.5 shrink-0" />
            <span>We need 2 business days (Mon to Fri) to make the flyer. Bookings close <b>{dayLabel(cutoff)}</b> at 11:59 PM Detroit time.{eta && <> Booked today, your flyer is ready by <b>{dayLabel(eta)}</b>.</>}</span></p>
          <label className="mt-2.5 flex items-start gap-3 px-1 text-[13px] leading-snug text-white/70">
            <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} className="mt-0.5 h-5 w-5 shrink-0 accent-[hsl(var(--brand))]" data-testid="package-consent" />
            <span>I have the right to share this photo, and I agree to it being used on the flyer and the event page. The original is kept privately and deleted 90 days after the night. <a href="/terms" className="underline">Terms</a></span>
          </label>
          <div className="mt-3 flex items-baseline justify-between px-1"><span className="text-[13px] text-white/55">Total · all {pkg.seats} entries</span><span className="font-display text-[26px] font-bold" data-testid="package-total">{usd(total)}</span></div>
          {error && <p className="mt-2 text-center text-sm text-red-300" role="alert" data-testid="package-error">{error}</p>}
          <GoldButton icon={CardIcon} busy={busy} disabled={busy} onClick={pay} className="mt-2 !text-[16px]" data-testid="package-pay">Pay {usd(total)}</GoldButton>
          <p className="mt-2 text-center text-[11px] leading-snug text-white/35">Your entries are held while you pay.</p>
        </>
      )}
    </div>
  )
}
