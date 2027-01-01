import { useCallback, useEffect, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { getDoorCharge, startDoorChargeIntent, confirmTicketIntent, sendGuestReceipt, ticketErrorText } from '../../lib/ticketApi'
import { accessKeyName, setKv } from '../../lib/ticketKeys'
import EventPayElements from '../../components/tix/EventPayElements'
import { Spinner } from '../../components/tix/TixUi'
import { LockIcon, CheckIcon } from '../../components/Icons'

const money = (c) => { const n = Math.max(0, Number(c) || 0); return n % 100 === 0 ? '$' + n / 100 : '$' + (n / 100).toFixed(2) }
const storeKey = (t) => 'he-door-charge:' + t
const loadAccess = (t) => { try { return localStorage.getItem(storeKey(t)) || '' } catch { return '' } }
const saveAccess = (t, a) => { try { if (a) localStorage.setItem(storeKey(t), a) } catch { /* private mode */ } }

// /dc/<token>: the guest scanned the door's charge QR. Shows the event and the amount the door set (fixed), takes card / Apple Pay,
// then shows the ticket(s).
export default function DoorChargePay() {
  const { token } = useParams()
  const [sp] = useSearchParams()
  const [info, setInfo] = useState(null)
  const [loading, setLoading] = useState(true)
  const [err, setErr] = useState('')
  const [paid, setPaid] = useState(null) // { viewId, access, ticketPath }
  const [elementsFailed, setElementsFailed] = useState(false)
  const [email, setEmail] = useState('')
  const [sent, setSent] = useState('')
  const [rErr, setRErr] = useState('')

  useEffect(() => {
    let live = true
    getDoorCharge(token).then(c => { if (live) { setInfo(c); setLoading(false) } })
      .catch(e => { if (live) { setErr(ticketErrorText(e) || 'This payment code is not valid'); setLoading(false) } })
    return () => { live = false }
  }, [token])

  // back from a bank redirect (3-D Secure / wallet)
  useEffect(() => {
    const pi = sp.get('payment_intent'); const view = sp.get('view')
    if (!pi || !view || sp.get('redirect_status') !== 'succeeded') return
    const access = sp.get('a') || loadAccess(token)
    confirmTicketIntent({ viewId: view, paymentIntent: pi, access })
      .then(res => { if (access) setKv(accessKeyName(view), access).catch(() => {}); setPaid({ viewId: view, access, ticketPath: res?.ticket_path || `/t/${view}` }) })
      .catch(e => setErr(ticketErrorText(e)))
  }, [sp, token])

  const start = useCallback(async () => {
    const res = await startDoorChargeIntent(token, loadAccess(token))
    if (res?.access) { saveAccess(token, res.access); if (res.view_id) setKv(accessKeyName(res.view_id), res.access).catch(() => {}) }
    return res
  }, [token])

  const onPaid = useCallback(async ({ viewId, access, paymentIntent }) => {
    const a = access || loadAccess(token)
    const res = await confirmTicketIntent({ viewId, paymentIntent, access: a })
    if (a) setKv(accessKeyName(viewId), a).catch(() => {})
    setPaid({ viewId, access: a, ticketPath: res?.ticket_path || `/t/${viewId}` })
  }, [token])

  const returnUrl = (started) => {
    const a = started?.access || loadAccess(token)
    return `${window.location.origin}/pay/door/${token}?view=${encodeURIComponent(started.view_id)}${a ? '&a=' + encodeURIComponent(a) : ''}`
  }

  const sendReceipt = async (e) => {
    e.preventDefault()
    setRErr('')
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email.trim())) { setRErr('Enter a valid email address.'); return }
    try { await sendGuestReceipt({ viewId: paid.viewId, channel: 'email', email: email.trim(), access: paid.access }); setSent(email.trim()) }
    catch (x) { setRErr(ticketErrorText(x)) }
  }

  const ticketHref = paid ? paid.ticketPath + (paid.access && !paid.ticketPath.startsWith('/t/g_') ? '#a=' + paid.access : '') : ''
  const state = info?.state
  const closed = info && !paid && !['open', 'paying'].includes(state)

  return (
    <div className="min-h-dvh bg-[#070709] pb-10 text-white">
      <header className="flex h-14 items-center justify-center pt-[env(safe-area-inset-top)]">
        <Link to="/" aria-label="High Energy home"><img src="/logo-wordmark.png" alt="High Energy" width="160" height="40" className="h-6 w-auto" draggable="false" /></Link>
      </header>
      <main className="mx-auto max-w-[430px] space-y-5 px-4 pt-2">
        {loading ? <div className="flex min-h-[50vh] items-center justify-center"><Spinner /></div> : !info ? (
          <p className="py-12 text-center text-white/80" role="alert">{err || 'This payment code is not valid'}</p>
        ) : paid ? (
          <section className="space-y-4 rounded-3xl border border-emerald-400/40 bg-emerald-500/10 p-5 text-center" data-testid="dc-paid">
            <p className="flex items-center justify-center gap-2 font-display text-[28px] font-bold text-emerald-300"><CheckIcon width="26" height="26" />Paid ✓</p>
            <p className="text-[15px] text-white/80">{money(info.amount_cents)} · {info.title}</p>
            <Link to={ticketHref} className="flex h-14 items-center justify-center rounded-full bg-brand font-display text-[17px] font-bold uppercase text-brand-fg" data-testid="dc-ticket">Show my ticket{info.people > 1 ? 's' : ''}</Link>
            <p className="text-[13px] text-white/60">Show {info.people > 1 ? 'a ticket' : 'it'} to the door. You can also find {info.people > 1 ? 'them' : 'it'} later in My Tickets if you signed in.</p>
            {sent ? <p className="text-[13px] text-emerald-200">Receipt sent to {sent}</p> : (
              <form onSubmit={sendReceipt} className="flex gap-2">
                <input value={email} onChange={e => setEmail(e.target.value)} type="email" placeholder="Email me the receipt" aria-label="Email for receipt" className="min-h-[44px] min-w-0 flex-1 rounded-full bg-white/[0.07] px-4 text-base outline-none ring-1 ring-white/10" />
                <button type="submit" className="h-11 rounded-full bg-white/[0.1] px-4 text-[14px] font-semibold">Send</button>
              </form>
            )}
            {rErr && <p className="text-sm text-red-300">{rErr}</p>}
          </section>
        ) : (
          <>
            <section className="rounded-2xl border border-white/10 bg-[#111113] p-4 text-center" data-testid="dc-summary">
              <p className="text-[11px] font-bold uppercase tracking-[0.08em] text-[#eab308]">Pay at the door</p>
              <h1 className="mt-1 text-[17px] font-extrabold uppercase leading-snug">{info.title}</h1>
              <p className="mt-3 font-display text-[46px] font-bold tabular-nums text-brand" data-testid="dc-amount">{money(info.amount_cents)}</p>
              <p className="text-[13px] text-white/60">{info.people > 1 ? `Admits ${info.people} people · ${info.people} tickets` : 'Admits 1 person'}</p>
            </section>
            {closed ? (
              <p className="rounded-2xl border border-white/10 bg-[#111113] p-5 text-center text-[15px] text-amber-200" data-testid="dc-closed">
                {state === 'paid' ? 'This charge is already paid.' : state === 'canceled' ? 'The door canceled this charge. Ask for a new code.' : 'This payment code expired. Ask the door for a new one.'}
              </p>
            ) : !info.publishable_key || elementsFailed ? (
              <p className="rounded-2xl border border-white/10 bg-[#111113] p-5 text-center text-[15px] text-white/70">Card payment isn’t available right now. Please pay the door.</p>
            ) : (
              <section aria-label="Payment" data-testid="dc-pay">
                <EventPayElements publishableKey={info.publishable_key} amountCents={info.amount_cents} disabled={false}
                  start={start} onPaid={onPaid} onError={(m) => setErr(typeof m === 'string' ? m : ticketErrorText(m))} onUnavailable={() => setElementsFailed(true)} returnUrl={returnUrl} />
              </section>
            )}
            {err && <p className="text-center text-sm text-red-300" role="alert">{err}</p>}
            <p className="flex items-center justify-center gap-1.5 text-[12px] text-white/45"><LockIcon width="13" height="13" />Pay securely thru highenergy.app</p>
          </>
        )}
      </main>
    </div>
  )
}
