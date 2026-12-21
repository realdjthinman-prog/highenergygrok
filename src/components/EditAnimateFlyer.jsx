// Edit Event parity for 1-tap Pro AI 6-second flyer animation (Create <-> Edit match).
// Saves the rendered MP4 to events.flyer_media_type = 'video' + events.flyer_media_url so public
// EventSlide, EventPage, and MediaViewer play it natively.
import { useState } from 'react'
import {
  DEFAULT_ANIMATION_TIER,
  flyerAnimationOf,
  requestFlyerAnimation,
  saveEventFlyerAnimation,
  withFlyerAnimation,
} from '../lib/flyerAnimation'
import { eventMedia } from '../lib/flyerMedia'
import { flyerAbsolute, flyerSrc } from '../lib/flyer'
import { supabase } from '../lib/supabase'
import { showToast } from '../lib/toast'

export default function EditAnimateFlyer({ ev, onChanged }) {
  const initialAnim = flyerAnimationOf(ev)
  const initialMedia = eventMedia(ev)
  const [videoUrl, setVideoUrl] = useState(() => initialMedia.type === 'video' ? initialMedia.mediaUrl : (initialAnim?.video_url || ''))
  const [enabled, setEnabled] = useState(() => initialMedia.type === 'video')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const src = flyerSrc(ev.flyer_url)

  async function toggle(nextOn, regenerate = false) {
    if (busy || !ev?.id) return
    setError('')
    setBusy(true)
    try {
      const { data: { session } } = await supabase.auth.getSession()
      const token = session?.access_token || ''
      if (!token) throw new Error('Sign in first')

      if (!nextOn) {
        const saved = await saveEventFlyerAnimation({
          eventId: ev.id,
          enabled: false,
          videoUrl: videoUrl || null,
          accessToken: token,
        })
        setEnabled(false)
        const nextEv = {
          ...ev,
          flyer_media_type: 'image',
          flyer_media_url: null,
          primary_extracted: saved?.primary_extracted || withFlyerAnimation(ev.primary_extracted, videoUrl ? {
            enabled: false,
            tier: DEFAULT_ANIMATION_TIER,
            video_url: videoUrl,
          } : null),
          motion_plan: null,
        }
        onChanged?.(nextEv)
        showToast({ text: 'Flyer animation off' })
        return
      }

      if (!ev.flyer_url) throw new Error('Add a flyer image first')

      // Reuse already-rendered Pro AI MP4 if present and not regenerating.
      if (!regenerate && videoUrl) {
        const saved = await saveEventFlyerAnimation({
          eventId: ev.id,
          enabled: true,
          videoUrl,
          accessToken: token,
        })
        setEnabled(true)
        const nextEv = {
          ...ev,
          flyer_media_type: 'video',
          flyer_media_url: saved?.flyer_media_url || videoUrl,
          primary_extracted: saved?.primary_extracted || withFlyerAnimation(ev.primary_extracted, {
            enabled: true,
            tier: DEFAULT_ANIMATION_TIER,
            video_url: videoUrl,
          }),
          motion_plan: null,
        }
        onChanged?.(nextEv)
        showToast({ text: 'Flyer animation on' })
        return
      }

      const publicFlyerUrl = flyerAbsolute(ev.flyer_url)
      const res = await requestFlyerAnimation({
        flyerUrl: publicFlyerUrl,
        eventId: ev.id,
        eventContext: {
          title: ev.title,
          venue: ev.venue,
          category: ev.category,
          event_date: ev.event_date,
        },
        tier: DEFAULT_ANIMATION_TIER,
        accessToken: token,
      })

      setVideoUrl(res.video_url)
      setEnabled(true)
      const nextEv = {
        ...ev,
        flyer_media_type: 'video',
        flyer_media_url: res.video_url,
        primary_extracted: res.primary_extracted || withFlyerAnimation(ev.primary_extracted, {
          enabled: true,
          tier: res.tier || DEFAULT_ANIMATION_TIER,
          duration: res.duration,
          video_url: res.video_url,
          stage_used: res.stage_used,
        }),
        motion_plan: null,
      }
      onChanged?.(nextEv)
      showToast({ text: regenerate ? 'New 6s animation saved' : 'Flyer animation saved' })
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
          {enabled && videoUrl ? (
            <video
              key={videoUrl}
              src={videoUrl}
              poster={src}
              autoPlay
              muted
              loop
              playsInline
              data-testid="edit-animate-video"
              className="h-full w-full object-contain"
            />
          ) : (
            <img src={src} alt={ev.title || 'Flyer'} className="h-full w-full object-contain" />
          )}
          {busy && (
            <div className="absolute inset-0 flex items-center justify-center bg-black/45 backdrop-blur-[2px]">
              <span className="inline-block h-7 w-7 animate-spin rounded-full border-[2.5px] border-white/25 border-t-brand" aria-label="Animating" />
            </div>
          )}
        </div>
      )}

      <div className="flex items-center justify-between gap-3 rounded-2xl border border-white/15 bg-white/[0.04] px-3.5 py-3">
        <div className="flex min-w-0 items-center gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white/[0.07] text-brand ring-1 ring-white/15">
            {busy ? (
              <span className="inline-block h-4 w-4 animate-spin rounded-full border-2 border-brand/30 border-t-brand" aria-hidden="true" />
            ) : (
              <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true">
                <path d="M12 2l2.1 6.2L20.5 10l-6.4 1.8L12 18l-2.1-6.2L3.5 10l6.4-1.8L12 2z" />
              </svg>
            )}
          </span>
          <div className="min-w-0">
            <p className="text-[15px] font-semibold text-white">Animate flyer</p>
            <p className="truncate text-[12px] text-white/55">
              {busy ? 'Animating…' : enabled && videoUrl ? '6s video active' : '6s video'}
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
          className="flex h-11 w-full items-center justify-center gap-2 rounded-2xl bg-white/[0.07] text-[14px] font-semibold text-white/85 ring-1 ring-white/10 disabled:opacity-50"
        >
          <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M21 12a9 9 0 1 1-2.64-6.36" />
            <polyline points="21 3 21 9 15 9" />
          </svg>
          <span>{busy ? 'Animating…' : 'Regenerate'}</span>
        </button>
      )}
      {error && <p className="text-sm text-red-400" role="alert">{error}</p>}
    </div>
  )
}
