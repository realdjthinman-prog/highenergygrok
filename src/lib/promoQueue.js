// Create > Review "+ promo media": extra pictures or videos picked before posting. The event has no id until it is posted, so the files
// wait here and are attached right after a successful post, one by one, through the SAME path "Add a flyer" uses on an existing event
// (lib/addFlyer.js: upload -> fingerprint -> read -> compare -> submit_flyer with choice add_promo). They land in event_media as promo
// items, which is what the unified media viewer (HEU-6, list_event_media) shows. No new tables, no new SQL, no new api file.
// A file that is not added (same file already on the event, blocked by the content check, a different date / venue, ...) is handed
// back to the storage sweep with discard_uploads. Never throws: each file gets a status.
import { addFlyerArgs, discardAdded, readFlyerForEvent } from './addFlyer.js'
import { describeResult, discardsUpload } from './submitResult.js'

export const PROMO_MAX = 6

// -> [{ name, status: 'added' | 'pending' | 'skipped' | 'failed', note }]
export async function attachPromoMedia({ files, ev, deps, onProgress, read = readFlyerForEvent }) {
  const out = []
  const list = (Array.isArray(files) ? files : []).slice(0, PROMO_MAX)
  for (let i = 0; i < list.length; i++) {
    const file = list[i]
    const name = file?.name || `Media ${i + 1}`
    onProgress?.(i, list.length)
    let r = null
    try {
      r = await read({ file, ev, deps })
      if (r.stage === 'blocked') { await discardAdded(deps.supabase, r); out.push({ name, status: 'skipped', note: 'Blocked by the content check' }); continue }
      if (r.stage === 'duplicate') { await discardAdded(deps.supabase, r); out.push({ name, status: 'skipped', note: 'Already on this event' }); continue }
      if (r.assessment?.kind === 'different_event') { await discardAdded(deps.supabase, r); out.push({ name, status: 'skipped', note: r.assessment.title }); continue }
      const { data: res, error } = await deps.supabase.rpc('submit_flyer', addFlyerArgs(r, ev))
      if (error) throw error
      if (res?.action === 'added_promo') { out.push({ name, status: 'added', note: res.review ? 'An admin will look at it' : '' }); continue }
      if (res?.action === 'pending') { out.push({ name, status: 'pending', note: 'Waiting for approval' }); continue }
      if (discardsUpload(res)) await discardAdded(deps.supabase, r)
      out.push({ name, status: 'skipped', note: describeResult(res).title || res?.message || '' })
    } catch (e) {
      const media = e?.uploaded || r?.media
      if (media) await discardAdded(deps.supabase, { media })
      out.push({ name, status: 'failed', note: String(e?.message || e || 'Failed') })
    }
  }
  onProgress?.(list.length, list.length)
  return out
}

// "2 added · 1 skipped" for the success screen ('' when nothing was queued)
export function promoSummary(results) {
  const n = (s) => (results || []).filter(r => r.status === s).length
  return [[n('added'), 'added'], [n('pending'), 'waiting'], [n('skipped'), 'skipped'], [n('failed'), 'failed']]
    .filter(([c]) => c > 0).map(([c, w]) => `${c} ${w}`).join(' · ')
}
