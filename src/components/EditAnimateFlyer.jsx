// Edit Event parity for the "Animate flyer" toggle (Create <-> Edit match).
import { useState } from 'react'
import { isMotionEnabled, motionPlanOf, requestMotionPlan, saveEventMotionPlan, withMotionPlan } from '../lib/motionPlan'
import { supabase } from '../lib/supabase'
import { showToast } from '../lib/toast'
import FlyerCanvasMotion from './FlyerCanvasMotion'
import { flyerSrc } from '../lib/flyer'

export default function EditAnimateFlyer({ ev, onChanged }) {
  const [plan, setPlan] = useState(() => motionPlanOf(ev))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const enabled = !!plan
  const src = flyerSrc(ev)

  async function toggle(nextOn, regenerate = false) {
    if (busy || !ev?.id) return
    setError('')
    setBusy(true)
    try {
      const { data: { session } } = await supabase.auth.getSession()
      const token = session?.access_token || ''
      if (!token) throw new Error('Sign in first')
      let nextPlan = null
      if (nextOn) {
        if (!src) throw new Error('Add a flyer image first')
        nextPlan = (!regenerate && plan) ? plan : await requestMotionPlan({
          imageUrl: ev.flyer_url || src,
          eventContext: { title: ev.title, venue: ev.venue, category: ev.category },
          accessToken: token,
        })
      }
      const saved = await saveEventMotionPlan({ eventId: ev.id, motionPlan: nextPlan, accessToken: token })
      setPlan(nextPlan)
      const nextEv = {
        ...ev,
        primary_extracted: saved?.primary_extracted || withMotionPlan(ev.primary_extracted, nextPlan),
        ...(nextPlan ? { motion_plan: nextPlan } : { motion_plan: null }),
      }
      onChanged?.(nextEv)
      showToast({ text: nextPlan ? 'Flyer animation saved' : 'Flyer animation turned off' })
    } catch (e) {
      setError(e?.message || 'Could not update animation')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-4 p-4" data-testid="edit-animate-flyer">
      {src && (
        <div className="relative mx-auto aspect-[4/5] w-full max-w-[240px] overflow-hidden rounded-2xl border border-white/10 bg-black">
          <img src={src} alt={ev.title || 'Flyer'} className="h-full w-full object-contain" />
          {enabled && <FlyerCanvasMotion plan={plan} active />}
        </div>
      )}

      <div className="flex items-center justify-between gap-3 rounded-2xl border border-white/15 bg-white/[0.04] px-3.5 py-3">
        <div className="flex min-w-0 items-center gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white/[0.07] text-brand ring-1 ring-white/15">
            <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true">
              <path d="M12 2l2.1 6.2L20.5 10l-6.4 1.8L12 18l-2.1-6.2L3.5 10l6.4-1.8L12 2z" />
            </svg>
          </span>
          <div className="min-w-0">
            <p className="text-[15px] font-semibold text-white">Animate flyer</p>
            <p className="truncate text-[12px] text-white/55">
              {busy ? 'Planning custom motion…' : enabled ? 'Custom motion active on this flyer' : 'Custom motion for this flyer'}
            </p>
          </div>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={enabled}
          aria-label="Animate flyer"
          disabled={busy}
          onClick={() => toggle(!enabled)}
          data-testid="edit-animate-toggle"
          className={`relative inline-flex h-8 w-14 shrink-0 items-center rounded-full border transition ${enabled ? 'border-brand/60 bg-brand/20' : 'border-white/20 bg-white/10'} ${busy ? 'opacity-60' : ''}`}
        >
          <span className={`inline-block h-6 w-6 rounded-full transition-transform ${enabled ? 'translate-x-7 gold' : 'translate-x-1 bg-white/60'}`} />
        </button>
      </div>

      {enabled && (
        <button
          type="button"
          disabled={busy}
          onClick={() => toggle(true, true)}
          data-testid="edit-animate-regen"
          className="flex h-11 w-full items-center justify-center rounded-2xl bg-white/[0.07] text-[14px] font-semibold text-white/85 ring-1 ring-white/10 disabled:opacity-50"
        >
          {busy ? 'Regenerating…' : 'Regenerate custom motion'}
        </button>
      )}
      {error && <p className="text-sm text-red-400" role="alert">{error}</p>}
    </div>
  )
}
