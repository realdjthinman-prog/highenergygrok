// Flyer analysis metadata saved with a posted event as p_extracted.ai_meta (stored as-is in events.primary_extracted).
// The Edit event screen reads it and marks a field whose confidence is under 0.7.
//
// Source: the analyse-flyer answer (Supabase edge function). It already returns a per-key `confidence` (0..1) from the
// model's structured output, with promoters / entertainers / hosts / sponsors added by organizerMarks, plus
// `year_inferred`, `needs_review` and `warnings` from the date processing. Nothing is invented here: a key the analysis
// did not give (or gave as a non-number) is left out, and when nothing usable came back the result is null (no ai_meta).

export const AI_META_CONFIDENCE_KEYS = [
  'title', 'date_info', 'venue', 'address', 'ticket_url', 'ticket_pricing_tiers', 'age_restriction', 'dress_code',
  'category', 'table_reservation_info', 'promoters', 'entertainers', 'hosts', 'sponsors',
]

const clamp01 = (n) => Math.min(1, Math.max(0, n))

/**
 * analyse-flyer answer -> { confidence?, year_inferred?, needs_review?, warnings? } | null
 * - confidence: only the keys above, only finite numbers, clamped to 0..1
 * - year_inferred / needs_review: only real booleans
 * - warnings: only an array; non-string entries dropped
 */
export function aiMetaFromAnalysis(data) {
  if (!data || typeof data !== 'object') return null
  const out = {}
  const conf = data.confidence
  if (conf && typeof conf === 'object' && !Array.isArray(conf)) {
    const c = {}
    for (const k of AI_META_CONFIDENCE_KEYS) {
      const v = conf[k]
      if (typeof v === 'number' && Number.isFinite(v)) c[k] = clamp01(v)
    }
    if (Object.keys(c).length) out.confidence = c
  }
  if (typeof data.year_inferred === 'boolean') out.year_inferred = data.year_inferred
  if (typeof data.needs_review === 'boolean') out.needs_review = data.needs_review
  if (Array.isArray(data.warnings)) out.warnings = data.warnings.filter((w) => typeof w === 'string')
  return Object.keys(out).length ? out : null
}

/** The p_extracted object CreateEvent sends to submit_flyer, plus ai_meta when the analysis provided one. */
export function withAiMeta(extracted, aiMeta) {
  return aiMeta ? { ...extracted, ai_meta: aiMeta } : extracted
}
