import { useCallback, useEffect, useState } from 'react'
import { qrPath } from '../../lib/qr'
import { createDoorCharge, getDoorChargeStatus, cancelDoorCharge, admitDoorCharge, ticketErrorText } from '../../lib/ticketApi'
import { CardIcon, CheckIcon } from '../Icons'

const money = (c) => { const n = Math.max(0, Number(c) || 0); return n % 100 === 0 ? '$' + n / 100 : '$' + (n / 100).toFixed(2) }

export function ChargeQr({ url, size = 260 }) {
  const { size: s, d } = qrPath(url, 4, { ecl: 'M' })
  return (
    <svg viewBox={`0 0 ${s} ${s}`} width={size} height={size} className="rounded-2xl bg-white" role="img" aria-label="Payment QR code" data-testid="door-charge-qr" shapeRendering="crispEdges">
      <rect width={s} height={s} fill="#fff" />
      <path d={d} fill="#000" />
    </svg>
  )
}

// "Charge" on the door screen: type an amount (+ people), show the QR, watch for "Paid", then admit.
export default function DoorCharge({ eventId, onClose }) {
  const [amount, setAmount] = useState('')
  const [people, setPeople] = useState(1)
  const [charge, setCharge] = useState(null)
  const [busy, setBusy] = useState('')
  const [err, setErr] = useState('')
  const [admitCount, setAdmitCount] = useState(1)

  const cents = Math.round(Number(String(amount).replace(/[^0-9.]/g, '')) * 100)
  const valid = Number.isFinite(cents) && cents >= 50 && cents <= 100000

  const make = async (e) => {
    e?.preventDefault()
    if (!valid || busy) return
    setBusy('make'); setErr('')
    try { const c = await createDoorCharge({ eventId, amountCents: cents, people }); setCharge(c); setAdmitCount(c.people || 1) }
    catch (x) { setErr(ticketErrorText(x)) }
    setBusy('')
  }

  // poll while waiting
  useEffect(() => {
    if (!charge?.charge_id || !['open', 'paying'].includes(charge.state)) return
    let live = true
    const t = setInterval(async () => {
      try { const c = await getDoorChargeStatus(charge.charge_id); if (live) setCharge(c) } catch { /* try again next tick */ }
    }, 2500)
    return () => { live = false; clearInterval(t) }
  }, [charge?.charge_id, charge?.state])

  const cancel = async () => {
    if (!charge) return
    setBusy('cancel')
    try { await cancelDoorCharge(charge.charge_id) } catch { /* ignore */ }
    setBusy(''); setCharge(null)
  }
  const admit = async () => {
    setBusy('admit'); setErr('')
    try { setCharge(await admitDoorCharge(charge.charge_id, admitCount)) } catch (x) { setErr(ticketErrorText(x)) }
    setBusy('')
  }
  const refresh = async () => { try { setCharge(await getDoorChargeStatus(charge.charge_id)) } catch { /* ignore */ } }

  const left = charge ? Math.max(0, (charge.seats || charge.people) - (charge.admitted || 0)) : 0
  useEffect(() => { if (charge?.state === 'paid') setAdmitCount(Math.max(1, (charge.seats || charge.people) - (charge.admitted || 0))) }, [charge?.state, charge?.admitted]) // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="fixed inset-0 z-[80] overflow-y-auto bg-[#0b0a08]/95 px-4 pb-8 pt-[max(1rem,env(safe-area-inset-top))] text-white" role="dialog" aria-modal="true" aria-label="Charge at the door" data-testid="door-charge">
      <div className="mx-auto flex max-w-md flex-col">
        <div className="flex items-center justify-between">
          <p className="flex items-center gap-2 font-display text-[17px] font-semibold uppercase"><CardIcon width="18" height="18" className="text-brand" />Charge at the door</p>
          <button type="button" onClick={onClose} className="rounded-full bg-white/[0.08] px-4 py-1.5 text-[13px] font-semibold" data-testid="door-charge-close">Close</button>
        </div>

        {!charge && (
          <form onSubmit={make} className="mt-6 space-y-5" data-testid="door-charge-form">
            <label className="block">
              <span className="text-[13px] font-medium text-white/60">Amount</span>
              <div className="mt-1 flex items-center rounded-2xl bg-white/[0.07] px-4 ring-1 ring-white/10 focus-within:ring-brand/60">
                                <input value={amount} onChange={e => setAmount(e.target.value)} inputMode="decimal" placeholder="$0.00" autoFocus aria-label="Amount in dollars" data-testid="door-charge-amount"
                  className="min-h-[64px] w-full bg-transparent px-2 font-display text-[40px] font-bold tabular-nums outline-none placeholder:text-white/25" />
              </div>
              <span className="mt-1 block text-[12px] text-white/45">$0.50 to $1,000. The guest pays exactly this.</span>
            </label>
            <div>
              <span className="text-[13px] font-medium text-white/60">People</span>
              <div className="mt-1 flex items-center gap-3">
                <button type="button" onClick={() => setPeople(p => Math.max(1, p - 1))} aria-label="Fewer people" className="h-12 w-12 rounded-full bg-white/[0.08] text-[22px] font-bold">−</button>
                <span className="w-10 text-center font-display text-[26px] font-bold tabular-nums" data-testid="door-charge-people">{people}</span>
                <button type="button" onClick={() => setPeople(p => Math.min(10, p + 1))} aria-label="More people" className="h-12 w-12 rounded-full bg-white/[0.08] text-[22px] font-bold">+</button>
                <span className="text-[12px] text-white/45">tickets issued</span>
              </div>
            </div>
            {err && <p className="text-sm text-red-300" role="alert">{err}</p>}
            <button type="submit" disabled={!valid || !!busy} className="h-14 w-full rounded-full bg-brand font-display text-[17px] font-bold uppercase text-brand-fg disabled:opacity-40" data-testid="door-charge-make">
              {busy === 'make' ? 'Making QR…' : valid ? `Show QR · ${money(cents)}` : 'Show QR'}
            </button>
          </form>
        )}

        {charge && (
          <div className="mt-5 flex flex-col items-center text-center" data-testid="door-charge-show" data-state={charge.state}>
            <p className="font-display text-[44px] font-bold tabular-nums text-brand" data-testid="door-charge-total">{money(charge.amount_cents)}</p>
            <p className="text-[13px] text-white/60">{charge.people > 1 ? `${charge.people} people` : '1 person'}</p>

            {['open', 'paying'].includes(charge.state) && (
              <>
                <div className="mt-4"><ChargeQr url={charge.url} /></div>
                <p className="mt-3 text-[15px] font-semibold">Guest scans with their phone to pay</p>
                <p className="text-[12.5px] text-white/50">Pay securely thru highenergy.app · card or Apple Pay</p>
                <p className="mt-3 flex items-center gap-2 text-[14px] text-white/70" data-testid="door-charge-waiting">
                  <span className="h-3 w-3 animate-pulse rounded-full bg-amber-300" />{charge.state === 'paying' ? 'Guest is paying…' : 'Waiting for payment…'}
                </p>
                {null}
                <button type="button" onClick={cancel} disabled={!!busy} className="mt-5 h-11 rounded-full bg-white/[0.08] px-6 text-[14px] font-semibold" data-testid="door-charge-cancel">Cancel this charge</button>
              </>
            )}

            {charge.state === 'paid' && (
              <div className="mt-5 w-full rounded-3xl bg-emerald-500/10 p-5 ring-1 ring-emerald-400/40" data-testid="door-charge-paid">
                <p className="flex items-center justify-center gap-2 font-display text-[30px] font-bold text-emerald-300"><CheckIcon width="28" height="28" />Paid ✓</p>
                <p className="mt-1 text-[14px] text-white/70">{money(charge.amount_cents)} paid · {charge.admitted || 0} of {charge.seats || charge.people} admitted</p>
                {left > 0 ? (
                  <>
                    {left > 1 || (charge.seats || charge.people) > 1 ? (
                      <div className="mt-4 flex items-center justify-center gap-3">
                        <button type="button" onClick={() => setAdmitCount(n => Math.max(1, n - 1))} aria-label="Fewer" className="h-12 w-12 rounded-full bg-white/[0.08] text-[22px] font-bold">−</button>
                        <span className="w-10 font-display text-[26px] font-bold tabular-nums" data-testid="door-charge-admit-count">{admitCount}</span>
                        <button type="button" onClick={() => setAdmitCount(n => Math.min(left, n + 1))} aria-label="More" className="h-12 w-12 rounded-full bg-white/[0.08] text-[22px] font-bold">+</button>
                      </div>
                    ) : null}
                    <button type="button" onClick={admit} disabled={!!busy} className="mt-4 h-14 w-full rounded-full bg-emerald-400 font-display text-[17px] font-bold uppercase text-black disabled:opacity-40" data-testid="door-charge-admit">
                      Admit {Math.min(admitCount, left)}
                    </button>
                    <p className="mt-2 text-[12px] text-white/50">Or scan the ticket on their phone.</p>
                  </>
                ) : (
                  <p className="mt-3 text-[15px] font-semibold text-emerald-200">Everyone admitted</p>
                )}
              </div>
            )}

            {['expired', 'canceled'].includes(charge.state) && (
              <p className="mt-6 text-[16px] text-amber-200" data-testid="door-charge-dead">{charge.state === 'expired' ? 'This QR expired.' : 'This charge was canceled.'}</p>
            )}
            {err && <p className="mt-3 text-sm text-red-300" role="alert">{err}</p>}
            <div className="mt-5 flex gap-3">
              {charge.state === 'paid' && left > 0 && <button type="button" onClick={refresh} className="h-11 rounded-full bg-white/[0.08] px-5 text-[14px] font-semibold">Refresh</button>}
              <button type="button" onClick={() => { setCharge(null); setErr('') }} className="h-11 rounded-full bg-brand px-6 text-[14px] font-bold text-brand-fg" data-testid="door-charge-new">New charge</button>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
