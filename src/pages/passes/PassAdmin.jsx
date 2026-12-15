import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { getPassSettings, setPassSettings, ticketErrorText } from '../../lib/ticketApi'
import { GoldButton, RoundBtn, Empty } from '../../components/tix/TixUi'
import { BackIcon } from '../../components/Icons'
import { showToast } from '../../lib/toast'

// /admin/passes: who may make promoter passes (off · admins only · event owners), the giveaway limit per event, and the one-free-pass-per-account rule.
// Admins only: the API refuses anyone else. Paid passes under a LIVE Stripe key also need the PASSES_PAID_LIVE environment variable (see the README).
const MODES = [['off', 'Off', 'Nobody can make passes. Existing links keep working.'], ['admins', 'Admins only', 'Only admins make passes. Use this to try it.'], ['owners', 'Event owners', 'Every event owner can make passes for their events.']]
export default function PassAdmin() {
  const nav = useNavigate()
  const [s, setS] = useState(null)
  const [err, setErr] = useState('')
  const [cap, setCap] = useState('400')
  const [busy, setBusy] = useState(false)
  useEffect(() => { getPassSettings().then((r) => { setS(r); setCap(String(Math.round((r.cap_cents || 0) / 100))) }, () => setErr('error')) }, [])
  if (err) return <Empty title="Could not open this">Check your connection and try again.</Empty>
  if (!s) return <div className="page-compact mx-auto py-6" aria-busy="true"><div className="skeleton h-60" /></div>
  const save = async (patch) => { setBusy(true); try { const r = await setPassSettings(patch); setS((x) => ({ ...x, ...r })); showToast({ text: 'Saved', ms: 1800 }) } catch (e) { showToast({ text: e.status === 403 ? 'Admins only' : ticketErrorText(e) }) } setBusy(false) }
  const capCents = Math.round(Number(cap) * 100)
  return (
    <div className="page-compact mx-auto pb-8" data-testid="pass-admin">
      <div className="mb-3 flex items-center gap-3"><RoundBtn icon={BackIcon} label="Back" onClick={() => nav(-1)} /><h1 className="flex-1 font-display text-[22px] font-semibold">Promoter passes</h1></div>
      <p className="mb-1.5 px-1 text-[13px] font-semibold text-white/70">Who can make passes</p>
      <div className="space-y-2" role="radiogroup">{MODES.map(([v, t, d]) => <button key={v} type="button" role="radio" aria-checked={s.mode === v} disabled={busy} onClick={() => save({ mode: v })} data-testid={'mode-' + v} className={'block w-full rounded-2xl p-3 text-left ring-1 ' + (s.mode === v ? 'bg-brand/10 ring-brand/60' : 'bg-white/[0.04] ring-white/10')}><span className="block text-[15px] font-semibold">{t}</span><span className="block text-[12.5px] text-white/55">{d}</span></button>)}</div>
      <div className="mt-4 rounded-2xl bg-white/[0.04] p-3.5 ring-1 ring-white/10">
        <p className="text-[14px] font-semibold">Giveaway limit per event</p><p className="text-[12.5px] text-white/50">The most discount one event can give away across all its passes.</p>
        <div className="mt-2 flex items-center gap-2"><span className="text-white/55">$</span><input inputMode="numeric" value={cap} onChange={(e) => setCap(e.target.value.replace(/\D/g, '').slice(0, 6))} aria-label="Giveaway limit" data-testid="cap-input" className="h-11 w-28 rounded-xl bg-white/[0.07] px-3 text-[16px] outline-none ring-1 ring-white/10 focus:ring-brand/60" /><button type="button" disabled={busy || capCents === s.cap_cents || cap === ''} onClick={() => save({ cap_cents: capCents })} className="h-11 rounded-xl bg-brand px-4 text-[14px] font-bold text-brand-fg disabled:opacity-40" data-testid="cap-save">Save</button></div>
      </div>
      <label className="mt-3 flex items-start justify-between gap-3 rounded-2xl bg-white/[0.04] p-3.5 ring-1 ring-white/10"><span><span className="block text-[14px] font-semibold">One free pass per account per event</span><span className="block text-[12.5px] text-white/50">A person can only claim one free pass for each event.</span></span>
        <button type="button" role="switch" aria-checked={!!s.one_comp} disabled={busy} onClick={() => save({ one_comp: !s.one_comp })} data-testid="one-comp" className={'relative mt-1 h-7 w-12 shrink-0 rounded-full transition ' + (s.one_comp ? 'bg-brand' : 'bg-white/20')}><span className={'absolute top-0.5 h-6 w-6 rounded-full bg-white transition-all ' + (s.one_comp ? 'left-[22px]' : 'left-0.5')} /></button></label>
      <p className="mt-4 rounded-2xl bg-white/[0.04] p-3 text-[12.5px] text-white/55 ring-1 ring-white/10" data-testid="pass-pay-state">Paid passes: {s.paid_ok ? 'on' : (s.paid_message || 'off')}. One-tap checkout (Apple Pay / Google Pay): {s.express ? 'on' : 'not set up, guests use the Stripe page'}.</p>
    </div>
  )
}
