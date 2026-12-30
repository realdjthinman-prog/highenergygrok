import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { loadEventById } from '../../lib/events'
import { flyerSrc } from '../../lib/flyer'
import { useAuth } from '../../lib/auth'
import {
  book,
  guestBook,
  getQuote,
  createTicketIntent,
  confirmTicketIntent,
  sendGuestReceipt,
  ticketErrorText,
} from '../../lib/ticketApi'
import { accessKeyName, setKv } from '../../lib/ticketKeys'
import { metaPixel } from '../../lib/metaPixel'
import { tiktokPixel } from '../../lib/tiktokPixel'
import EventPayElements from '../../components/tix/EventPayElements'
import { cartFeeCents, feeConfig } from '../../lib/buyerFee'
import { Spinner } from '../../components/tix/TixUi'
import { BackIcon, LockIcon, MenuIcon, CheckIcon, MailIcon } from '../../components/Icons'

const fmtDollars = (cents) => {
  const n = Math.max(0, Number(cents) || 0)
  return n % 100 === 0 ? '$' + String(n / 100) : '$' + (n / 100).toFixed(2)
}

function fmtEventWhen(dateStr, startTime) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(dateStr || ''))
  let dayPart = ''
  if (m) {
    const dt = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], 12))
    dayPart = dt.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' })
  }
  let timePart = ''
  const tm = /^(\d{1,2}):(\d{2})/.exec(String(startTime || ''))
  if (tm) {
    const h = +tm[1]
    const min = tm[2]
    const h12 = h % 12 || 12
    timePart = `${h12}:${min} ${h < 12 ? 'AM' : 'PM'}`
  }
  return [dayPart, timePart].filter(Boolean).join(' · ')
}

function PhoneGlyph() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="6" y="2" width="12" height="20" rx="2" />
      <line x1="12" y1="18" x2="12.01" y2="18" />
    </svg>
  )
}

function TicketGlyph() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M2 9a3 3 0 0 1 0 6v2a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-2a3 3 0 0 1 0-6V7a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2Z" />
      <path d="M13 5v2" />
      <path d="M13 17v2" />
      <path d="M13 11v2" />
    </svg>
  )
}

function PayHeader({ eventId, onBack }) {
  const [menuOpen, setMenuOpen] = useState(false)
  return (
    <header className="relative flex h-14 items-center justify-between px-4 pt-[env(safe-area-inset-top)]">
      <button
        type="button"
        onClick={onBack}
        aria-label="Back to event"
        data-testid="pay-back"
        className="flex h-10 w-10 items-center justify-center rounded-full border border-white/15 bg-white/[0.03] text-white/85 hover:bg-white/[0.08]"
      >
        <BackIcon width="18" height="18" />
      </button>

      <Link to="/" aria-label="High Energy home" className="flex items-center">
        <img src="/logo-wordmark.png" alt="High Energy" width="160" height="40" className="h-6 w-auto" draggable="false" />
      </Link>

      <button
        type="button"
        onClick={() => setMenuOpen((o) => !o)}
        aria-label="Menu"
        aria-expanded={menuOpen}
        data-testid="pay-menu"
        className="flex h-10 w-10 items-center justify-center rounded-full border border-white/15 bg-white/[0.03] text-white/85 hover:bg-white/[0.08]"
      >
        <MenuIcon width="18" height="18" />
      </button>

      {menuOpen && (
        <nav
          aria-label="Payment page navigation"
          className="absolute right-4 top-14 z-50 w-48 rounded-2xl border border-white/15 bg-[#141416] p-1.5 shadow-xl"
        >
          <Link to={`/e/${eventId}`} onClick={() => setMenuOpen(false)} className="block rounded-xl px-3 py-2.5 text-sm text-white/90 hover:bg-white/10">Event details</Link>
          <Link to="/" onClick={() => setMenuOpen(false)} className="block rounded-xl px-3 py-2.5 text-sm text-white/90 hover:bg-white/10">All events</Link>
          <Link to="/tickets" onClick={() => setMenuOpen(false)} className="block rounded-xl px-3 py-2.5 text-sm text-white/90 hover:bg-white/10">My Tickets</Link>
          <Link to="/profile" onClick={() => setMenuOpen(false)} className="block rounded-xl px-3 py-2.5 text-sm text-white/90 hover:bg-white/10">Profile</Link>
        </nav>
      )}
    </header>
  )
}

export default function EventPayPage() {
  const { id } = useParams()
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const { user } = useAuth()

  const [ev, setEv] = useState(null)
  const [quote, setQuote] = useState(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [counts, setCounts] = useState({})
  const [payError, setPayError] = useState('')
  const [fallbackBusy, setFallbackBusy] = useState(false)
  const [elementsFailed, setElementsFailed] = useState(false)

  // Post-payment state: 'pay' | 'receipt' | 'done'
  const [step, setStep] = useState('pay')
  const [paidOrder, setPaidOrder] = useState(null) // { viewId, access, summaryLine, totalCents }
  const [channel, setChannel] = useState('email') // 'email' | 'phone'
  const [emailInput, setEmailInput] = useState('')
  const [phoneInput, setPhoneInput] = useState('')
  const [receiptBusy, setReceiptBusy] = useState(false)
  const [receiptError, setReceiptError] = useState('')
  const [receiptSentTo, setReceiptSentTo] = useState('')
  const [signupDismissed, setSignupDismissed] = useState(false)

  useEffect(() => {
    let live = true
    setLoading(true)
    setLoadError('')
    Promise.all([loadEventById(id), getQuote(id)])
      .then(([evRes, qRes]) => {
        if (!live) return
        if (!evRes?.ev) {
          setLoadError(evRes?.error || 'Event not found.')
          setLoading(false)
          return
        }
        setEv(evRes.ev)
        setQuote(qRes || null)
        // Default to 1 of the first available paid tier (e.g. 1 x ADM on NYE Ball)
        const tiers = Array.isArray(qRes?.tiers) ? qRes.tiers : []
        const paidTiers = tiers.filter((t) => Number(t.price_cents) > 0 && !t.sold_out)
        if (paidTiers.length) {
          setCounts({ [paidTiers[0].id]: 1 })
        } else if (tiers.length && !tiers[0].sold_out) {
          setCounts({ [tiers[0].id]: 1 })
        }
        setLoading(false)
      })
      .catch((err) => {
        if (!live) return
        setLoadError(ticketErrorText(err) || 'Could not load ticket details.')
        setLoading(false)
      })
    return () => { live = false }
  }, [id])

  // Handle Stripe redirect return (e.g. 3DS or wallet redirect)
  useEffect(() => {
    const pi = searchParams.get('payment_intent')
    const status = searchParams.get('redirect_status')
    const view = searchParams.get('view')
    if (!pi || status !== 'succeeded' || !view || step !== 'pay') return
    let live = true
    const access = searchParams.get('a') || ''
    confirmTicketIntent({ viewId: view, paymentIntent: pi, access })
      .then((res) => {
        if (!live) return
        if (access) setKv(accessKeyName(view), access).catch(() => {})
        setPaidOrder((prev) => prev || { viewId: view, access, groupToken: res?.group_token || null, seatCount: res?.seat_count || 1, ticketPath: res?.ticket_path || null, summaryLine: 'Tickets', totalCents: 0 })
        setStep('receipt')
      })
      .catch((err) => {
        if (live) setPayError(ticketErrorText(err))
      })
    return () => { live = false }
  }, [searchParams, step])

  const paidTiers = useMemo(() => {
    const list = Array.isArray(quote?.tiers) ? quote.tiers : []
    return list.filter((t) => Number(t.price_cents) > 0)
  }, [quote])

  const maxOrder = Math.max(1, Math.min(10, Number(quote?.max_order) || 10))

  const totalQty = useMemo(
    () => paidTiers.reduce((sum, t) => sum + (Number(counts[t.id]) || 0), 0),
    [paidTiers, counts],
  )

  const totalCents = useMemo(
    () => paidTiers.reduce((sum, t) => sum + (Number(counts[t.id]) || 0) * (Number(t.price_cents) || 0), 0),
    [paidTiers, counts],
  )

  // buyer service fee (owner, 2026-12-30): 6% + $0.99 per paid ticket, charged by the server; shown here as its own line
  const feeCents = useMemo(
    () => cartFeeCents(paidTiers.map((t) => {
      const due = Number(t.due_cents ?? t.price_cents) || 0
      const off = user ? Math.max(0, Number(quote?.signup_discount_cents) || 0) : 0
      return { unit_cents: Math.max(0, due - Math.min(due, off)), qty: Number(counts[t.id]) || 0 }
    }), feeConfig(quote?.buyer_fee)),
    [paidTiers, counts, user, quote],
  )
  const chargeCents = totalCents + feeCents

  const selectedItems = useMemo(
    () => paidTiers
      .filter((t) => (Number(counts[t.id]) || 0) > 0)
      .map((t) => ({ tier_id: t.id, qty: Number(counts[t.id]), name: t.name, price_cents: Number(t.price_cents) })),
    [paidTiers, counts],
  )

  const summaryLine = useMemo(
    () => selectedItems.map((it) => `${it.qty} × ${it.name}`).join(' + '),
    [selectedItems],
  )

  const adjustQty = useCallback((tierId, delta) => {
    setPayError('')
    setCounts((prev) => {
      const cur = Number(prev[tierId]) || 0
      const others = Object.entries(prev).reduce((s, [k, v]) => (k === tierId ? s : s + (Number(v) || 0)), 0)
      const next = Math.max(0, Math.min(maxOrder - others, cur + delta))
      return { ...prev, [tierId]: next }
    })
  }, [maxOrder])

  const startIntent = useCallback(async () => {
    setPayError('')
    const items = selectedItems.map(({ tier_id, qty }) => ({ tier_id, qty }))
    const attr = metaPixel.beginCheckout({ eventId: ev.id, value: chargeCents / 100 })
    tiktokPixel.beginCheckout({ eventId: ev.id, value: chargeCents / 100 })
    const res = await createTicketIntent({ eventId: ev.id, items, attr })
    if (res?.view_id && res?.access) {
      setKv(accessKeyName(res.view_id), res.access).catch(() => {})
    }
    return res
  }, [ev, selectedItems, totalCents])

  const handlePaid = useCallback(async ({ viewId, access, paymentIntent }) => {
    const res = await confirmTicketIntent({ viewId, paymentIntent, access })
    if (viewId && access) {
      setKv(accessKeyName(viewId), access).catch(() => {})
    }
    setPaidOrder({
      viewId,
      access: access || '',
      groupToken: res?.group_token || null,
      seatCount: res?.seat_count || 1,
      ticketPath: res?.ticket_path || null,
      summaryLine: summaryLine || 'Tickets',
      totalCents: chargeCents,
    })
    setStep('receipt')
  }, [summaryLine, chargeCents])

  const handleHostedFallback = async () => {
    if (fallbackBusy || !ev || !selectedItems.length) return
    setFallbackBusy(true)
    setPayError('')
    try {
      const items = selectedItems.map(({ tier_id, qty }) => ({ tier_id, qty }))
      const attr = metaPixel.beginCheckout({ eventId: ev.id, value: chargeCents / 100 })
      tiktokPixel.beginCheckout({ eventId: ev.id, value: chargeCents / 100 })
      const out = user
        ? await book({ eventId: ev.id, mode: 'pay', items, attr })
        : await guestBook({ eventId: ev.id, items, attr })
      if (out?.checkout_url) {
        window.location.href = out.checkout_url
        return
      }
      setPayError('Could not open payment. Try again.')
    } catch (err) {
      setPayError(ticketErrorText(err))
    } finally {
      setFallbackBusy(false)
    }
  }

  const handleSendReceipt = async (e) => {
    e.preventDefault()
    if (!paidOrder?.viewId || receiptBusy) return
    setReceiptError('')
    if (channel === 'email') {
      const trimmed = emailInput.trim()
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(trimmed)) {
        setReceiptError('Enter a valid email address.')
        return
      }
      setReceiptBusy(true)
      try {
        await sendGuestReceipt({ viewId: paidOrder.viewId, channel: 'email', email: trimmed, access: paidOrder.access })
        setReceiptSentTo(trimmed)
        setStep('done')
      } catch (err) {
        setReceiptError(ticketErrorText(err))
      } finally {
        setReceiptBusy(false)
      }
      return
    }
    const trimmedPhone = phoneInput.trim()
    if (trimmedPhone.replace(/\D/g, '').length < 10) {
      setReceiptError('Enter a valid phone number.')
      return
    }
    setReceiptBusy(true)
    try {
      await sendGuestReceipt({ viewId: paidOrder.viewId, channel: 'phone', phone: trimmedPhone, access: paidOrder.access })
      setReceiptSentTo(trimmedPhone)
      setStep('done')
    } catch (err) {
      setReceiptError(ticketErrorText(err))
    } finally {
      setReceiptBusy(false)
    }
  }

  const flyerImg = ev?.flyer_url ? flyerSrc(ev.flyer_url, { w: 320 }) : ''
  const whenLine = ev ? fmtEventWhen(ev.event_date || ev.date, ev.start_time) : ''
  const venueName = ev?.venue || ev?.venue_name || ''
  const venueAddr = ev?.venue_address || ''
  const useElements = !!(quote?.publishable_key && !elementsFailed)
  const ticketPath = paidOrder?.groupToken
    ? `/t/${paidOrder.groupToken}`
    : paidOrder?.ticketPath
      ? paidOrder.ticketPath
      : paidOrder?.viewId
        ? `/t/${paidOrder.viewId}${paidOrder.access ? '#a=' + paidOrder.access : ''}`
        : '/tickets'

  if (loading) {
    return (
      <div className="min-h-dvh bg-[#070709] text-white">
        <PayHeader eventId={id} onBack={() => navigate(`/e/${id}`)} />
        <div className="flex min-h-[60vh] items-center justify-center">
          <Spinner />
        </div>
      </div>
    )
  }

  if (loadError || !ev) {
    return (
      <div className="min-h-dvh bg-[#070709] text-white">
        <PayHeader eventId={id} onBack={() => navigate('/')} />
        <main className="mx-auto max-w-[430px] px-4 py-12 text-center space-y-4">
          <p className="text-base text-white/80">{loadError || 'Event not found.'}</p>
          <Link to="/" className="inline-flex h-11 items-center justify-center rounded-xl bg-brand px-5 text-sm font-semibold text-brand-fg">
            Back to events
          </Link>
        </main>
      </div>
    )
  }

  return (
    <div className="min-h-dvh bg-[#070709] text-white pb-10">
      <div className="mx-auto max-w-[430px]">
        <PayHeader eventId={ev.id} onBack={() => navigate(`/e/${ev.id}`)} />

        {step === 'pay' && (
          <main className="px-4 pt-2 space-y-5" data-testid="event-pay-screen">
            {/* Event summary card */}
            <section className="flex items-center gap-3.5 rounded-2xl border border-white/10 bg-[#111113] p-3.5" data-testid="pay-event-card">
              {flyerImg && (
                <img
                  src={flyerImg}
                  alt={ev.title || 'Event flyer'}
                  className="h-24 w-20 shrink-0 rounded-xl object-cover bg-white/5"
                />
              )}
              <div className="min-w-0 flex-1 space-y-0.5">
                <p className="text-[11px] font-bold uppercase tracking-[0.08em] text-[#eab308]">TICKETS</p>
                <h1 className="text-[15px] font-extrabold uppercase leading-snug text-white line-clamp-3">
                  {ev.title}
                </h1>
                {whenLine && <p className="pt-0.5 text-[13px] font-semibold text-[#eab308]">{whenLine}</p>}
                {venueName && <p className="text-[13px] font-medium text-white/90 truncate">{venueName}</p>}
                {venueAddr && <p className="text-[12px] text-white/50 truncate">{venueAddr}</p>}
              </div>
            </section>

            {/* Ticket tier picker */}
            <section className="space-y-3" aria-label="Choose tickets">
              <div className="flex items-baseline justify-between">
                <h2 className="text-[13px] font-bold uppercase tracking-[0.06em] text-white/85">CHOOSE TICKETS</h2>
                <span className="text-xs text-white/45">Up to {maxOrder}</span>
              </div>

              {quote?.sold_out || !paidTiers.length ? (
                <div className="rounded-2xl border border-white/10 bg-[#111113] p-5 text-center text-sm text-white/70">
                  {quote?.sold_out ? 'This event is sold out.' : 'Online tickets are not available for this event.'}
                </div>
              ) : (
                <div className="space-y-2.5">
                  {paidTiers.map((tier) => {
                    const qty = Number(counts[tier.id]) || 0
                    const selected = qty > 0
                    const soldOut = tier.sold_out === true
                    const canAdd = !soldOut && totalQty < maxOrder
                    return (
                      <div
                        key={tier.id}
                        data-testid={`pay-tier-${tier.id}`}
                        className={`flex items-center justify-between gap-3 rounded-2xl border p-3.5 transition ${
                          selected
                            ? 'border-[#eab308]/75 bg-[#eab308]/[0.06]'
                            : 'border-white/10 bg-[#111113]'
                        }`}
                      >
                        <div className="flex min-w-0 items-center gap-3">
                          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#eab308]/15 text-[#eab308]">
                            <TicketGlyph />
                          </div>
                          <div className="min-w-0">
                            <div className="text-[16px] font-bold text-white leading-tight">{tier.name}</div>
                            {tier.notes && (
                              <p className="mt-0.5 text-[12px] text-white/50 leading-snug">{tier.notes}</p>
                            )}
                            {soldOut && <p className="mt-0.5 text-[12px] font-medium text-amber-400">Sold out</p>}
                          </div>
                        </div>

                        <div className="flex shrink-0 flex-col items-end gap-2">
                          <span className="text-[18px] font-extrabold text-[#eab308] leading-none">
                            {fmtDollars(tier.price_cents)}
                          </span>
                          <div className="flex items-center gap-2.5">
                            <button
                              type="button"
                              aria-label={`Decrease ${tier.name}`}
                              data-testid={`pay-dec-${tier.id}`}
                              disabled={qty <= 0}
                              onClick={() => adjustQty(tier.id, -1)}
                              className="flex h-8 w-8 items-center justify-center rounded-full bg-white/10 text-base font-bold text-white transition hover:bg-white/15 disabled:opacity-30"
                            >
                              −
                            </button>
                            <span className="w-4 text-center text-[15px] font-bold tabular-nums text-white" data-testid={`pay-qty-${tier.id}`}>
                              {qty}
                            </span>
                            <button
                              type="button"
                              aria-label={`Increase ${tier.name}`}
                              data-testid={`pay-inc-${tier.id}`}
                              disabled={!canAdd}
                              onClick={() => adjustQty(tier.id, 1)}
                              className="flex h-8 w-8 items-center justify-center rounded-full bg-[#eab308] text-base font-bold text-black transition hover:bg-[#facc15] disabled:opacity-30"
                            >
                              +
                            </button>
                          </div>
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}
            </section>

            {/* Total summary */}
            {paidTiers.length > 0 && !quote?.sold_out && (
              <>
                {feeCents > 0 && (
                  <dl className="space-y-1 px-0.5 text-[13.5px]" data-testid="pay-fee-rows">
                    <div className="flex justify-between gap-3"><dt className="text-white/55">Subtotal</dt><dd className="text-white/80">{fmtDollars(totalCents)}</dd></div>
                    <div className="flex justify-between gap-3"><dt className="text-white/55">Service fee</dt><dd className="text-white/80" data-testid="pay-service-fee">{fmtDollars(feeCents)}</dd></div>
                  </dl>
                )}
                <div className="flex items-end justify-between px-0.5 pt-1" data-testid="pay-total-row">
                  <div className="space-y-0.5">
                    <p className="text-[13px] text-white/60">{summaryLine || 'Select a ticket'}</p>
                    <p className="text-[13px] text-white/50">Total</p>
                  </div>
                  <p className="text-[28px] font-extrabold leading-none text-[#eab308]" data-testid="pay-total-amount">
                    {fmtDollars(chargeCents)}
                  </p>
                </div>

                {payError && (
                  <p className="rounded-xl border border-red-400/30 bg-red-500/10 px-3.5 py-2.5 text-[13px] text-red-200" role="alert" data-testid="pay-error">
                    {payError}
                  </p>
                )}

                {useElements ? (
                  <EventPayElements
                    publishableKey={quote.publishable_key}
                    amountCents={chargeCents}
                    disabled={totalQty < 1}
                    start={startIntent}
                    onPaid={handlePaid}
                    onError={(err) => setPayError(ticketErrorText(err) || err?.message || 'Payment could not be completed.')}
                    onUnavailable={() => setElementsFailed(true)}
                    returnUrl={(started) =>
                      `${window.location.origin}/e/${ev.id}/pay?view=${encodeURIComponent(started.view_id)}${started.access ? '&a=' + encodeURIComponent(started.access) : ''}`
                    }
                  />
                ) : (
                  <div className="space-y-3" data-testid="event-pay-hosted-fallback">
                    <button
                      type="button"
                      disabled={fallbackBusy || totalQty < 1 || !quote?.payments}
                      onClick={handleHostedFallback}
                      data-testid="event-pay-fallback-submit"
                      className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-b from-[#f6cf4c] to-[#dfa91c] text-[15px] font-bold text-black shadow-sm transition active:scale-[0.99] disabled:opacity-45"
                    >
                      {fallbackBusy ? <Spinner /> : <><LockIcon width="15" height="15" /> Pay {fmtDollars(chargeCents)}</>}
                    </button>
                    <p className="text-center text-xs leading-relaxed text-white/45">
                      Card details are handled securely by Stripe.
                    </p>
                  </div>
                )}
              </>
            )}
          </main>
        )}

        {(step === 'receipt' || step === 'done') && paidOrder && (
          <main className="px-4 pt-6 space-y-5" data-testid={step === 'receipt' ? 'pay-after-receipt' : 'pay-after-done'}>
            {/* Success header */}
            <div className="flex flex-col items-center text-center space-y-2.5">
              <div className="flex h-16 w-16 items-center justify-center rounded-full bg-[#eab308] text-black shadow-lg">
                <CheckIcon width="28" height="28" strokeWidth="2.8" />
              </div>
              <h1 className="text-[26px] font-extrabold tracking-tight text-white">Payment successful</h1>
              <p className="text-[14px] text-white/55">
                {paidOrder.summaryLine}{paidOrder.totalCents > 0 ? ` · ${fmtDollars(paidOrder.totalCents)} paid` : ' · Paid'}
              </p>
              {paidOrder.groupToken && (
                <p className="text-[13px] font-semibold text-[#facc15]" data-testid="pay-group-note">
                  Your link holds all {paidOrder.seatCount || 4} tickets — share it or scan each guest at the door.
                </p>
              )}
            </div>

            {/* Compact event card with Paid badge */}
            <section className="flex items-center gap-3 rounded-2xl border border-white/10 bg-[#111113] p-3.5">
              {flyerImg && (
                <img src={flyerImg} alt={ev.title || 'Event flyer'} className="h-16 w-14 shrink-0 rounded-xl object-cover bg-white/5" />
              )}
              <div className="min-w-0 flex-1 space-y-0.5">
                <p className="text-[13px] font-extrabold uppercase leading-snug text-white line-clamp-2">{ev.title}</p>
                {whenLine && <p className="text-[12px] font-semibold text-[#eab308]">{whenLine}</p>}
                {(venueName || venueAddr) && (
                  <p className="text-[11px] text-white/50 line-clamp-2">
                    {[venueName, venueAddr].filter(Boolean).join(' · ')}
                  </p>
                )}
              </div>
              <span className="shrink-0 rounded-full bg-emerald-500/15 px-3 py-1 text-[12px] font-semibold text-emerald-300">
                Paid
              </span>
            </section>

            {/* Step 2: Receipt delivery selector (Email or Phone) */}
            {step === 'receipt' && (
              <form
                onSubmit={handleSendReceipt}
                noValidate
                className="rounded-2xl border border-white/10 bg-[#111113] p-4 space-y-3.5"
                data-testid="pay-receipt-form"
              >
                <div>
                  <h2 className="text-[15px] font-bold text-white">Where should we send your receipt?</h2>
                  <p className="mt-0.5 text-[13px] text-white/50">Choose email or phone.</p>
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => { setChannel('email'); setReceiptError('') }}
                    data-testid="receipt-channel-email"
                    className={`flex h-11 items-center justify-center gap-2 rounded-xl border text-[14px] font-semibold transition ${
                      channel === 'email'
                        ? 'border-[#eab308]/75 bg-[#eab308]/10 text-[#facc15]'
                        : 'border-white/10 bg-white/[0.04] text-white/80 hover:bg-white/[0.08]'
                    }`}
                  >
                    <MailIcon width="16" height="16" /> Email
                  </button>
                  <button
                    type="button"
                    onClick={() => { setChannel('phone'); setReceiptError('') }}
                    data-testid="receipt-channel-phone"
                    className={`flex h-11 items-center justify-center gap-2 rounded-xl border text-[14px] font-semibold transition ${
                      channel === 'phone'
                        ? 'border-[#eab308]/75 bg-[#eab308]/10 text-[#facc15]'
                        : 'border-white/10 bg-white/[0.04] text-white/80 hover:bg-white/[0.08]'
                    }`}
                  >
                    <PhoneGlyph /> Phone
                  </button>
                </div>

                <div className="flex gap-2">
                  {channel === 'email' ? (
                    <input
                      type="email"
                      inputMode="email"
                      autoComplete="email"
                      value={emailInput}
                      onChange={(e) => { setEmailInput(e.target.value.slice(0, 254)); setReceiptError('') }}
                      placeholder="Email"
                      aria-label="Email for receipt"
                      data-testid="receipt-email-input"
                      className="h-12 min-w-0 flex-1 rounded-xl border border-white/12 bg-white/[0.06] px-3.5 text-[15px] text-white placeholder:text-white/40 outline-none focus:border-[#eab308]/75"
                    />
                  ) : (
                    <input
                      type="tel"
                      inputMode="tel"
                      autoComplete="tel"
                      value={phoneInput}
                      onChange={(e) => { setPhoneInput(e.target.value.slice(0, 32)); setReceiptError('') }}
                      placeholder="Phone number"
                      aria-label="Phone number for receipt"
                      data-testid="receipt-phone-input"
                      className="h-12 min-w-0 flex-1 rounded-xl border border-white/12 bg-white/[0.06] px-3.5 text-[15px] text-white placeholder:text-white/40 outline-none focus:border-[#eab308]/75"
                    />
                  )}
                  <button
                    type="submit"
                    disabled={receiptBusy}
                    data-testid="receipt-send-btn"
                    className="h-12 shrink-0 rounded-xl bg-[#eab308] px-5 text-[15px] font-bold text-black transition hover:bg-[#facc15] disabled:opacity-45"
                  >
                    {receiptBusy ? <Spinner /> : 'Send'}
                  </button>
                </div>

                {receiptError && (
                  <p className="text-[13px] text-red-300" role="alert" data-testid="receipt-error">
                    {receiptError}
                  </p>
                )}
              </form>
            )}

            {/* Step 3: Receipt confirmed + Signup offer */}
            {step === 'done' && (
              <>
                <div
                  className="rounded-2xl border border-white/10 bg-[#111113] px-4 py-3.5 text-[14px] text-emerald-300"
                  role="status"
                  data-testid="receipt-confirmation"
                >
                  {receiptSentTo
                    ? `Your receipt will go to ${receiptSentTo}.`
                    : 'Your receipt will go to the email or phone you chose.'}
                </div>

                {!user && !signupDismissed && (
                  <section
                    className="rounded-2xl border border-[#eab308]/40 bg-[#eab308]/[0.06] p-4 text-center space-y-3.5"
                    aria-label="Sign up offer"
                    data-testid="pay-signup-offer"
                  >
                    <p className="text-[15px] font-bold leading-snug text-white">
                      Would you like to sign up for $5 off your next event?
                    </p>
                    <div className="flex gap-2.5">
                      <Link
                        to={`/signin?next=${encodeURIComponent(ticketPath)}`}
                        data-testid="pay-signup-btn"
                        className="flex h-12 flex-1 items-center justify-center rounded-xl bg-[#eab308] text-[15px] font-bold text-black transition hover:bg-[#facc15]"
                      >
                        Sign up
                      </Link>
                      <button
                        type="button"
                        onClick={() => setSignupDismissed(true)}
                        data-testid="pay-signup-no"
                        className="flex h-12 items-center justify-center rounded-xl border border-white/15 bg-white/[0.04] px-4 text-[14px] font-medium text-white/75 hover:bg-white/[0.08]"
                      >
                        No thanks
                      </button>
                    </div>
                  </section>
                )}

                {(user || signupDismissed || paidOrder.groupToken) && (
                  <Link
                    to={ticketPath}
                    data-testid="pay-view-tickets"
                    className="flex h-12 w-full items-center justify-center rounded-xl bg-[#eab308] text-[15px] font-bold text-black transition hover:bg-[#facc15]"
                  >
                    {paidOrder.groupToken ? `Open all ${paidOrder.seatCount || 4} tickets` : 'View your tickets'}
                  </Link>
                )}
              </>
            )}
          </main>
        )}
      </div>
    </div>
  )
}
