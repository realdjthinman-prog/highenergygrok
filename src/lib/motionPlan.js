// Per-flyer custom vision-directed motion plan (matches flyer-reader's motion_schema.json).
// Stored in events.primary_extracted.motion_plan (works immediately with no new SQL, mirroring src/lib/aiFlyer.js)
// and synced to events.motion_plan once supabase/deploy/creator-flyer-flow/creator_flyer_flow.sql is applied.

export const MOTION_EFFECT_TYPES = Object.freeze([
  'bass_pulse',
  'title_sheen',
  'radial_rays',
  'spark_fountain',
  'neon_flicker',
  'rising_elements',
  'falling_elements',
  'star_glints',
  'color_wash',
])

export const CAMERA_MODES = Object.freeze([
  'bass_breathe', 'slow_drift', 'gentle_sway', 'steady', 'static', 'gentle_drift', 'slow_push', 'club_pulse',
])

const HEX_RE = /^#[0-9a-fA-F]{6}$/

/** Validate a motion plan object -> { ok: true, plan } or { ok: false, error }. */
export function validateMotionPlan(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, error: 'Motion plan must be an object' }
  const { palette, camera, effects } = raw
  if (!palette || typeof palette !== 'object') return { ok: false, error: 'Missing palette' }
  for (const k of ['primary', 'secondary', 'accent', 'glow']) {
    if (typeof palette[k] !== 'string' || !HEX_RE.test(palette[k])) return { ok: false, error: `Invalid palette.${k}` }
  }
  if (!camera || typeof camera !== 'object') return { ok: false, error: 'Missing camera' }
  if (!CAMERA_MODES.includes(camera.mode)) return { ok: false, error: `Invalid camera.mode: ${camera.mode}` }
  if (!Array.isArray(effects) || effects.length < 1 || effects.length > 8) return { ok: false, error: 'effects must have 1-8 items' }
  const cleanEffects = effects.filter(e => e && typeof e === 'object' && MOTION_EFFECT_TYPES.includes(e.type))
  if (!cleanEffects.length) return { ok: false, error: 'No recognized motion effects' }
  return {
    ok: true,
    plan: {
      creative_rationale: typeof raw.creative_rationale === 'string' ? raw.creative_rationale.slice(0, 400) : '',
      palette: { primary: palette.primary, secondary: palette.secondary, accent: palette.accent, glow: palette.glow },
      camera: {
        mode: camera.mode,
        intensity: Math.max(0, Math.min(1, Number(camera.intensity) || 0)),
        anchor_x: Math.max(0, Math.min(1, Number(camera.anchor_x ?? 0.5))),
        anchor_y: Math.max(0, Math.min(1, Number(camera.anchor_y ?? 0.5))),
      },
      effects: cleanEffects,
    },
  }
}

/** Read the active motion plan from an event row, or null when disabled / absent. */
export function motionPlanOf(ev) {
  if (!ev || typeof ev !== 'object') return null
  if (ev.primary_media_applied) return null
  const direct = ev.motion_plan
  if (direct === false) return null
  if (direct && typeof direct === 'object') {
    const v = validateMotionPlan(direct)
    if (v.ok) return v.plan
  }
  const ext = ev.primary_extracted && typeof ev.primary_extracted === 'object' ? ev.primary_extracted.motion_plan : null
  if (ext && typeof ext === 'object') {
    const v = validateMotionPlan(ext)
    if (v.ok) return v.plan
  }
  return null
}

export const isMotionEnabled = (ev) => !!motionPlanOf(ev)

/** Attach or remove motion_plan inside p_extracted (same pattern as withAiFlyer). */
export function withMotionPlan(extracted, plan) {
  const base = extracted && typeof extracted === 'object' ? { ...extracted } : {}
  delete base.motion_plan
  if (!plan) return base
  const v = validateMotionPlan(plan)
  return v.ok ? { ...base, motion_plan: v.plan } : base
}

/** Call POST /api/social/plan-motion to generate a flyer-specific motion plan via Grok Vision. */
export async function requestMotionPlan({ imageDataUrl, imageUrl, eventContext = null, accessToken = '' }, fetchImpl = fetch) {
  const headers = { 'content-type': 'application/json' }
  if (accessToken) headers.Authorization = `Bearer ${accessToken}`
  const r = await fetchImpl('/api/social/plan-motion', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      ...(imageDataUrl ? { image_data_url: imageDataUrl } : {}),
      ...(imageUrl ? { image_url: imageUrl } : {}),
      ...(eventContext ? { event: eventContext } : {}),
    }),
  })
  const text = await r.text()
  let json = null
  try { json = text ? JSON.parse(text) : null } catch { /* not json */ }
  if (!r.ok) {
    const msg = json?.error || json?.message || `Motion planning failed (${r.status})`
    throw new Error(msg)
  }
  const v = validateMotionPlan(json?.motion_plan)
  if (!v.ok) throw new Error(v.error)
  return v.plan
}

/** Save or clear a motion plan on an existing event (Edit parity). */
export async function saveEventMotionPlan({ eventId, motionPlan, accessToken = '' }, fetchImpl = fetch) {
  const headers = { 'content-type': 'application/json' }
  if (accessToken) headers.Authorization = `Bearer ${accessToken}`
  const r = await fetchImpl('/api/social/set-motion-plan', {
    method: 'POST',
    headers,
    body: JSON.stringify({ event_id: eventId, motion_plan: motionPlan || null }),
  })
  const text = await r.text()
  let json = null
  try { json = text ? JSON.parse(text) : null } catch { /* not json */ }
  if (!r.ok) throw new Error(json?.error || json?.message || `Could not save animation (${r.status})`)
  return json
}
