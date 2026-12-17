// Edit -> "Design a flyer with AI" -> "Use as main flyer": the same submit_flyer(replace_primary) the Create page sends for
// /create?event=<id> ("Replace main flyer"), with the event's own title only, so no detail of the event changes (he_diff_event only
// compares the keys it is given). The designed file is already in the creator's upload folder, so it is used as flyer_url as it is.
// p_extracted carries the AI tag (src/lib/aiFlyer.js): the event's primary_extracted is replaced with it, and the badge follows.
import { fpForSubmit } from './fingerprintClient.js'
import { withAiFlyer, generatedMark } from './aiFlyer.js'

export function designReplaceArgs(ev, design, serverFp = null) {
  if (!ev?.id || !design?.url) throw new Error('Nothing to save')
  const media = { flyer_url: design.url, flyer_media_type: 'image', flyer_media_url: null, storage_paths: design.key ? [design.key] : [] }
  const p_event = { title: ev.title || null, flyer_url: design.url, ...(design.key ? { storage_paths: [design.key] } : {}) }
  if (!p_event.title) delete p_event.title
  return {
    media,
    args: {
      p_event, p_venue: null, p_people: [], p_corrections: [],
      p_fp: fpForSubmit(media, serverFp, null),
      p_extracted: withAiFlyer({ event: p_event, people: [], venue: null, ai: null }, generatedMark(design.preset)),
      p_choice: { action: 'replace_primary', event_id: ev.id },
    },
  }
}

/** -> the event as it is now ({ ...ev, flyer_url, primary_extracted }). Throws with a readable message. */
export async function saveDesignAsMain({ supabase, ev, design, token, fingerprint }) {
  const serverFp = fingerprint ? await fingerprint({ url: design.url, token }).catch(() => null) : null
  const { args } = designReplaceArgs(ev, design, serverFp)
  const { data, error } = await supabase.rpc('submit_flyer', args)
  if (error) {
    const msg = String(error.message || '')
    throw new Error(/owner/i.test(msg) ? 'Only the event\u2019s owner can replace its flyer.' : /content rules/i.test(msg) ? msg : 'The flyer could not be saved. Try again.')
  }
  if (data?.action !== 'replaced') throw new Error(data?.message || 'The flyer could not be saved. Try again.')
  return { ...ev, flyer_url: design.url, flyer_media_type: 'image', flyer_media_url: null, primary_media_id: null, primary_extracted: args.p_extracted, blur_data_url: null, review: !!data.review }
}
