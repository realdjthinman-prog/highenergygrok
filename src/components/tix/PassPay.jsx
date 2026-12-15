import { useEffect, useRef, useState } from 'react'
import { loadStripe } from '../../lib/stripeJs'
import { GoldButton, Spinner } from './TixUi'
import { CardIcon, LockIcon } from '../Icons'
import { dollars } from '../../lib/passes'

// One-tap payment on our own page for a priced pass. Stripe's Express Checkout button (Apple Pay, Google Pay, a saved card / Link) sits on top, a
// card form opens under "Pay with card". The amount comes from the pass (locked in the database); the server makes the PaymentIntent ONLY when
// the guest confirms (deferred intent), so a tap on the wallet is the claim and the payment in one step. Card numbers never touch our servers.
//   start()  -> { client_secret, seat_id } | { done: true, ... } | { redirect: true }   claims (or restarts) and creates the payment
//   onPaid({ seatId, paymentIntent })           the wallet / card went through; the page then asks the server to confirm it
export default function PassPay({ publishableKey, amount, start, onPaid, onError, onUnavailable, returnUrl }) {
  const wallet = useRef(null)
  const cardBox = useRef(null)
  const [S, setS] = useState({ stripe: null, elements: null, wallets: null })
  const [card, setCard] = useState(false)
  const [cardReady, setCardReady] = useState(false)
  const [busy, setBusy] = useState(false)
  const live = useRef(true)
  useEffect(() => () => { live.current = false }, [])

  useEffect(() => {
    let dead = false; let ece = null
    ;(async () => {
      try {
        const stripe = await loadStripe(publishableKey)
        if (!stripe) throw new Error('no stripe')
        const elements = stripe.elements({ mode: 'payment', amount, currency: 'usd', appearance: { theme: 'night', variables: { colorPrimary: '#e8ba30', borderRadius: '14px' } } })
        ece = elements.create('expressCheckout', { buttonHeight: 54, paymentMethods: { link: 'auto', applePay: 'always', googlePay: 'always' } })
        ece.on('ready', (e) => { if (!dead) { const has = !!(e?.availablePaymentMethods && Object.values(e.availablePaymentMethods).some(Boolean)); setS((s) => ({ ...s, wallets: has })); if (!has) setCard(true) } })
        ece.on('confirm', () => run(stripe, elements))
        if (wallet.current) ece.mount(wallet.current)
        if (!dead) setS({ stripe, elements, wallets: null })
      } catch (e) { if (!dead) onUnavailable?.(e) }
    })()
    return () => { dead = true; try { ece?.destroy() } catch { /* already gone */ } }
  }, [publishableKey, amount]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!card || !S.elements || !cardBox.current) return undefined
    const pe = S.elements.create('payment', { layout: 'tabs', wallets: { applePay: 'never', googlePay: 'never' } })
    pe.on('ready', () => setCardReady(true)); pe.mount(cardBox.current)
    return () => { try { pe.destroy() } catch { /* already gone */ } setCardReady(false) }
  }, [card, S.elements])

  async function run(stripe = S.stripe, elements = S.elements) {
    if (busy || !stripe || !elements) return
    setBusy(true)
    try {
      const sub = await elements.submit(); if (sub?.error) throw sub.error
      const s = await start()
      if (s.redirect) return
      if (s.done) { onPaid({ done: true, seat: s.seat }); return }
      const r = await stripe.confirmPayment({ elements, clientSecret: s.client_secret, confirmParams: { return_url: returnUrl(s.seat_id) }, redirect: 'if_required' })
      if (r.error) throw r.error
      onPaid({ seatId: s.seat_id, paymentIntent: r.paymentIntent?.id })
    } catch (e) { onError?.(e) } finally { if (live.current) setBusy(false) }
  }

  return (
    <div data-testid="pass-pay" className="space-y-3">
      <div ref={wallet} className={S.wallets === false ? 'hidden' : 'min-h-[54px]'} data-testid="pass-wallet" />
      {S.wallets !== false && card === false && S.elements && (
        <button type="button" onClick={() => setCard(true)} className="flex h-12 w-full items-center justify-center gap-2 rounded-2xl bg-white/[0.06] text-[15px] font-semibold ring-1 ring-white/10" data-testid="pass-card-open"><CardIcon width="19" height="19" />Pay with card</button>
      )}
      {card && (
        <div className="rounded-2xl bg-white/[0.04] p-3 ring-1 ring-white/10" data-testid="pass-card">
          <div ref={cardBox} className="min-h-[120px]" />
          {!cardReady && <div className="flex justify-center py-6"><Spinner /></div>}
          <GoldButton icon={LockIcon} busy={busy} disabled={!cardReady} onClick={() => run()} className="mt-3" data-testid="pass-card-pay">Pay {dollars(amount)}</GoldButton>
        </div>
      )}
      {!S.elements && <div className="flex justify-center py-4"><Spinner /></div>}
    </div>
  )
}
