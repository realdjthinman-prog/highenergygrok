// The "AI flyer" tag: an event whose main flyer was made with AI, either designed here ("Use AI to help design a flyer") or
// recognised as AI imagery when it was read (analyse-flyer's is_ai_flyer).
//
// Where it lives: events.primary_extracted.ai_flyer = { is_ai: true, source: 'generated' | 'detected', preset? }. primary_extracted is
// the posted flyer's own record: submit_flyer stores p_extracted there on create and REPLACES it when the main flyer is replaced, so a
// new non-AI flyer clears the tag by itself. That column is already readable (src/lib/eventColumns.js), so the badge works with no new SQL.
// supabase/deploy/ai-flyer/ai_flyer.sql adds real columns (events.flyer_is_ai / flyer_ai_source) kept in step with it by a trigger,
// for queries and admin; once those are readable they win here (flyer_is_ai === false means "not AI" even if the JSON says otherwise).
export const AI_SOURCES = Object.freeze(['generated', 'detected'])

/** The event's AI-flyer tag -> { is_ai: true, source } or null. Never throws; anything unexpected is "no tag". */
export function aiFlyerOf(ev) {
  if (!ev || typeof ev !== 'object') return null
  if (ev.primary_media_applied) return null // the card shows a chosen cover (another flyer), not the main flyer the tag describes
  if (typeof ev.flyer_is_ai === 'boolean') return ev.flyer_is_ai ? { is_ai: true, source: AI_SOURCES.includes(ev.flyer_ai_source) ? ev.flyer_ai_source : 'detected' } : null
  const m = ev.primary_extracted && typeof ev.primary_extracted === 'object' ? ev.primary_extracted.ai_flyer : null
  return markOf(m)
}

const markOf = (m) => (m && typeof m === 'object' && m.is_ai === true ? { is_ai: true, source: AI_SOURCES.includes(m.source) ? m.source : 'detected', ...(m.preset ? { preset: String(m.preset).slice(0, 40) } : {}) } : null)

/** A flyer designed here. */
export const generatedMark = (preset) => ({ is_ai: true, source: 'generated', ...(preset ? { preset: String(preset).slice(0, 40) } : {}) })

/** The analyse-flyer answer -> a 'detected' mark when it says the imagery is clearly AI-made; null otherwise (and before the redeploy, when the key is absent). */
export function aiMarkFromAnalysis(data) {
  return data && typeof data === 'object' && data.is_ai_flyer === true ? { is_ai: true, source: 'detected' } : null
}

/** p_extracted with the mark set, or with any old mark removed (a non-AI flyer). */
export function withAiFlyer(extracted, mark) {
  const base = extracted && typeof extracted === 'object' ? { ...extracted } : {}
  delete base.ai_flyer
  const m = markOf(mark)
  return m ? { ...base, ai_flyer: m } : base
}

/** "Re-read flyer" reads the SAME file again: a designed flyer stays designed; otherwise a fresh detection wins, and an answer with no
 *  is_ai_flyer key (the reader before its update) keeps whatever the flyer had. */
export function rereadMark(prev, data) {
  const p = markOf(prev)
  if (p?.source === 'generated') return p
  if (data && typeof data === 'object' && typeof data.is_ai_flyer === 'boolean') return aiMarkFromAnalysis(data)
  return p
}

export const AI_BADGE_LABEL = 'AI flyer'
export const aiBadgeTitle = (mark) => (mark?.source === 'generated' ? 'Flyer designed with AI' : 'Flyer artwork looks AI-generated')
