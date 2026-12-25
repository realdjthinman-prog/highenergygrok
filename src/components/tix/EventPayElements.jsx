import { useEffect, useRef, useState } from 'react'
import { loadStripe } from '../../lib/stripeJs'
import { LockIcon } from '../Icons'
import { Spinner } from './TixUi'

const fmtDollars = (cents) => {
  const n = Math.max(0, Number(cents) || 0)
  return n % 100 === 0 ? '$' + String(n / 100) : '$' + (n / 100).toFixed(2)
}

// On-site Stripe Elements for event tickets (Apple Pay + Google Pay Express Checkout on top, dark Card form below).
// Uses Stripe deferred PaymentIntents: elements.update({ amount }) tracks ticket count changes cleanly without
// unmounting the card fields, and start() creates the PaymentIntent ONLY when the buyer taps Pay.
export default function EventPayElements({ publishableKey, amountCents, disabled, start, onPaid, onError, onUnavailable, returnUrl }) {
  const walletRef = useRef(null)
  const cardRef = useRef(null)
  const amountRef = useRef(amountCents)
  const startRef = useRef(start)
  const onPaidRef = useRef(onPaid)
  const onErrorRef = useRef(onError)
  const returnUrlRef = useRef(returnUrl)
  amountRef.current = amountCents
  startRef.current = start
  onPaidRef.current = onPaid
  onErrorRef.current = onError
  returnUrlRef.current = returnUrl

  const [state, setState] = useState({ stripe: null, elements: null, wallets: null, cardReady: false })
  const [busy, setBusy] = useState(false)
  const live = useRef(true)
  useEffect(() => () => { live.current = false }, [])

  useEffect(() => {
    if (!publishableKey) return undefined
    let dead = false
    let ece = null
    let pe = null
    ;(async () => {
      try {
        const stripe = await loadStripe(publishableKey)
        if (!stripe) throw new Error('Could not load Stripe')
        const initAmount = Math.max(50, Number(amountRef.current) || 50)
        const elements = stripe.elements({
          mode: 'payment',
          amount: initAmount,
          currency: 'usd',
          appearance: {
            theme: 'night',
            variables: {
              colorPrimary: '#eab308',
              colorBackground: '#151517',
              colorText: '#ffffff',
              colorTextSecondary: '#9ca3af',
              colorDanger: '#f87171',
              borderRadius: '12px',
              spacingUnit: '4px',
              fontFamily: 'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
            },
            rules: {
              '.Input': {
                backgroundColor: '#151517',
                border: '1px solid rgba(255,255,255,0.12)',
                boxShadow: 'none',
                color: '#ffffff',
              },
              '.Input:focus': {
                border: '1px solid rgba(234,179,8,0.75)',
                boxShadow: 'none',
              },
              '.Label': {
                color: 'rgba(255,255,255,0.72)',
              },
              '.Tab': {
                backgroundColor: '#151517',
                border: '1px solid rgba(255,255,255,0.12)',
              },
              '.Tab--selected': {
                border: '1px solid rgba(234,179,8,0.75)',
              },
            },
          },
        })

        ece = elements.create('expressCheckout', {
          buttonHeight: 50,
          buttonTheme: { applePay: 'white', googlePay: 'white' },
          paymentMethods: { applePay: 'always', googlePay: 'always', link: 'auto' },
        })
        ece.on('ready', (ev) => {
          if (dead) return
          const has = !!(ev?.availablePaymentMethods && Object.values(ev.availablePaymentMethods).some(Boolean))
          setState((s) => ({ ...s, wallets: has }))
        })
        ece.on('confirm', () => runPay(stripe, elements))
        if (walletRef.current) ece.mount(walletRef.current)

        pe = elements.create('payment', {
          layout: 'tabs',
          wallets: { applePay: 'never', googlePay: 'never' },
          fields: { billingDetails: { email: 'never', phone: 'never' } },
        })
        pe.on('ready', () => {
          if (!dead) setState((s) => ({ ...s, cardReady: true }))
        })
        if (cardRef.current) pe.mount(cardRef.current)

        if (!dead) setState({ stripe, elements, wallets: null, cardReady: false })
      } catch (err) {
        if (!dead) onUnavailable?.(err)
      }
    })()
    return () => {
      dead = true
      try { ece?.destroy() } catch { /* ignore */ }
      try { pe?.destroy() } catch { /* ignore */ }
    }
  }, [publishableKey]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!state.elements || amountCents < 50) return
    try { state.elements.update({ amount: amountCents }) } catch { /* ignore */ }
  }, [state.elements, amountCents])

  async function runPay(stripe = state.stripe, elements = state.elements) {
    if (busy || disabled || !stripe || !elements || amountRef.current < 50) return
    setBusy(true)
    try {
      const sub = await elements.submit()
      if (sub?.error) throw sub.error
      const started = await startRef.current()
      if (!started?.client_secret) throw new Error('Could not start payment')
      const res = await stripe.confirmPayment({
        elements,
        clientSecret: started.client_secret,
        confirmParams: { return_url: returnUrlRef.current(started) },
        redirect: 'if_required',
      })
      if (res?.error) throw res.error
      await onPaidRef.current({
        viewId: started.view_id,
        access: started.access || '',
        paymentIntent: res?.paymentIntent?.id || started.payment_intent,
      })
    } catch (err) {
      onErrorRef.current?.(err)
    } finally {
      if (live.current) setBusy(false)
    }
  }

  return (
    <div data-testid="event-pay-elements" className="space-y-4">
      <div
        ref={walletRef}
        className={state.wallets === false ? 'hidden' : 'min-h-[50px]'}
        data-testid="event-pay-wallets"
      />

      {state.wallets !== false && (
        <div className="flex items-center gap-3 text-xs text-white/45">
          <span className="h-px flex-1 bg-white/10" />
          <span>or pay with card</span>
          <span className="h-px flex-1 bg-white/10" />
        </div>
      )}

      <div className="rounded-2xl border border-white/10 bg-[#111113] p-4 space-y-4" data-testid="event-pay-card-box">
        <div className="text-sm font-semibold text-white">Card</div>
        <div ref={cardRef} className="min-h-[120px]" data-testid="event-pay-card-element" />
        <button
          type="button"
          disabled={busy || disabled || !state.cardReady || amountCents < 50}
          onClick={() => runPay()}
          data-testid="event-pay-submit"
          className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-b from-[#f6cf4c] to-[#dfa91c] text-[15px] font-bold text-black shadow-sm transition active:scale-[0.99] disabled:opacity-45"
        >
          {busy ? <Spinner /> : <><LockIcon width="15" height="15" /> Pay {fmtDollars(amountCents)}</>}
        </button>
      </div>

      <p className="text-center text-xs leading-relaxed text-white/45">
        Payment stays on High Energy. Card details are handled by Stripe.
      </p>
    </div>
  )
}
