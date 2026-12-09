// "Add a flyer" on an event that already exists (Edit sheet > Flyers, and My events > Flyers), without going through Create.
// Many events have one flyer per entertainer: the same template and night, a different act (maybe a different set time). Those
// are not duplicates. This reads the new flyer, compares it with THIS event, shows what differs and adds it as another flyer.
//
// Everything here is reuse: the same prepare / upload / fingerprint / analyse-flyer code as Create, the same reread_flyer diff the
// "Re-read flyer" panel uses (a dry run, nothing is written), and the same submit_flyer(add_promo) the Create page calls for
// /create?event=<id>. No new tables and no new SQL.
import { rereadPayload } from './reread.js'
import { moderationOf, withModeration } from './contentFlags.js'
import { diffRows, siblingFlyer } from './submitResult.js'
import { fpForSubmit } from './fingerprintClient.js'
import { buildAnalyseRequest } from './flyerMedia.js'

const MAIN = 'the main flyer', PROMO = 'one of its other flyers'

// The analyse-flyer answer + the stored file -> what submit_flyer / reread_flyer take. Details mirror the flyer exactly: the
// reading is passed through as it is (rereadPayload only trims text and drops empty values, it never fills a gap), and the
// whole reading is kept on the flyer (event_media.extracted). The year is the only thing the reader may infer, and it says so.
export function addFlyerPayload(analysis, media, mod) {
  const r = rereadPayload(analysis)
  const p_event = withModeration({ ...r.p_event, flyer_url: media.flyer_url }, mod)
  return { p_event, p_people: r.p_people, p_extracted: r.p_extracted }
}

// check_flyer_duplicate hits ([{event_id, as: 'primary' | 'promo'}]) -> the hit on THIS event, or null.
export function hitOnEvent(hits, eventId) {
  return (Array.isArray(hits) ? hits : []).find(h => h && String(h.event_id) === String(eventId)) || null
}

const MATERIAL_DIFFERENT_EVENT = new Set(['event_date', 'venue', 'venue_address'])

// What to tell the owner before anything is saved.
// -> { kind: 'duplicate' | 'different_event' | 'sibling' | 'extra' | 'nothing_new', tone, title, body, rows, canAdd, addLabel, note? }
export function assessAddFlyer({ diff, hit } = {}) {
  const rows = diffRows(diff)
  if (hit) {
    return { kind: 'duplicate', tone: 'info', title: 'This flyer is already on the event', rows: [], canAdd: false,
      body: `This exact file is ${hit.as === 'primary' ? MAIN : PROMO} of this event, so there is nothing to add.` }
  }
  const material = Array.isArray(diff?.material) ? diff.material : []
  const moved = material.filter(d => MATERIAL_DIFFERENT_EVENT.has(d.field))
  const note = 'New names and details the event does not have yet are added to it (Undo takes them back). Anything that disagrees with what the event says stays with this flyer only; the event itself does not change.'
  if (moved.length) {
    const what = rows.filter(r => MATERIAL_DIFFERENT_EVENT.has(r.field)).map(r => r.label.toLowerCase()).join(' and ')
    return { kind: 'different_event', tone: 'warn', title: 'This flyer shows a different ' + what, rows, canAdd: true, addLabel: 'It is for this event: add it anyway',
      body: 'The flyer prints a different ' + what + ' than this event. If it is a separate night, post it as its own event instead.', note }
  }
  const sib = siblingFlyer(diff)
  if (sib.sibling) {
    return { kind: 'sibling', tone: 'ok', title: 'Looks like another flyer for this event', rows, canAdd: true, addLabel: 'Add as another flyer for this event',
      body: `Same night and venue. This one shows a different ${sib.what.join(' / ').toLowerCase()}, so it is kept as its own flyer, not treated as a duplicate.`, note }
  }
  if (!rows.length) {
    return { kind: 'nothing_new', tone: 'info', title: 'Nothing different from the event', rows, canAdd: true, addLabel: 'Add it as an extra flyer anyway',
      body: 'This flyer says the same as the event already does. You can still add it as another picture.' }
  }
  return { kind: 'extra', tone: 'ok', title: 'This flyer has details the event does not', rows, canAdd: true, addLabel: 'Add as another flyer for this event',
    body: 'It is the same night and venue.', note }
}

// What the flyer itself says, as plain lines for the review card. Straight from the reading; nothing is added.
export function flyerReadLines(analysis) {
  const a = analysis || {}
  const names = (l) => (Array.isArray(l) ? l : []).map(x => String((x && typeof x === 'object' ? x.name : x) ?? '').trim()).filter(Boolean)
  const lines = []
  const add = (label, v) => { if (v) lines.push([label, v]) }
  add('Title', String(a.title ?? '').trim())
  add('Date', [a.event_date, a.year_inferred ? '(year inferred)' : ''].filter(Boolean).join(' '))
  add('Starts', String(a.start_time ?? '').trim())
  add('Entertainers', names(a.entertainers).join(', '))
  add('Hosts', names(a.hosts).join(', '))
  add('Venue', String(a.venue ?? '').trim())
  return lines
}

const stepOf = (onStep, s) => { try { onStep?.(s) } catch { /* progress only */ } }

// The whole "read it and compare it" step. deps are injected so it can run in node tests; the page passes the real ones.
//   deps: { prepareFlyerMedia, uploadFlyerMedia, serverFingerprint, sha256OfBlob, analyse, supabase, auth: {accessToken, userId} }
// Order: prepare -> upload -> fingerprint (signed, of the stored bytes) -> exact-file check -> read -> dry-run diff.
// Nothing touches the event. A file that ends up not being added is handed back with discard_uploads by the caller (see discardAdded).
// -> { stage: 'duplicate' | 'blocked' | 'ready', media, serverFp, browserSha, analysis, mod, payload, diff, hit, assessment }
export async function readFlyerForEvent({ file, ev, deps, onStep }) {
  const { supabase } = deps
  stepOf(onStep, 'Preparing the flyer')
  const prepared = await deps.prepareFlyerMedia(file)
  const uploadFile = prepared.uploadFile || file
  stepOf(onStep, 'Uploading')
  const media = await deps.uploadFlyerMedia(supabase, uploadFile, prepared, { userId: deps.auth.userId })
  try {
    return await compareUploaded({ file, uploadFile, prepared, media, ev, deps, onStep })
  } catch (e) {
    // the file is already stored: say which one, so the caller can give it back
    const err = e instanceof Error ? e : Object.assign(new Error(String(e?.message || e)), { code: e?.code, details: e?.details, hint: e?.hint }) // a Postgrest error is a plain object
    throw Object.assign(err, { uploaded: media })
  }
}

async function compareUploaded({ file, uploadFile, prepared, media, ev, deps, onStep }) {
  const { supabase } = deps
  const animated = media.flyer_media_type && media.flyer_media_type !== 'image'
  const serverFp = await deps.serverFingerprint({
    url: animated ? media.flyer_media_url : media.flyer_url, posterUrl: animated ? media.flyer_url : null, token: deps.auth.accessToken,
  }).catch(() => null)
  const browserSha = !serverFp && uploadFile === file ? await deps.sha256OfBlob(file).catch(() => null) : null
  const sha = serverFp?.sha256 || browserSha
  stepOf(onStep, 'Checking for duplicates')
  const hits = sha ? await deps.precheckDuplicate(supabase, sha, null) : []
  const hit = hitOnEvent(hits, ev.id)
  if (hit) return { stage: 'duplicate', media, serverFp, browserSha, hit, assessment: assessAddFlyer({ hit }) }

  stepOf(onStep, 'Reading the flyer')
  const body = { ...buildAnalyseRequest(prepared.frames, { kind: prepared.analyseKind, durationSeconds: prepared.duration }), event_id: ev.id }
  const analysis = await deps.analyse({ body, accessToken: deps.auth.accessToken })
  const mod = moderationOf(analysis)
  if (mod.level === 'high') return { stage: 'blocked', media, serverFp, browserSha, analysis, mod }

  stepOf(onStep, 'Comparing with the event')
  const payload = addFlyerPayload(analysis, media, mod)
  const { data, error } = await supabase.rpc('reread_flyer', {
    p_event_id: ev.id, p_event: payload.p_event, p_people: payload.p_people, p_extracted: payload.p_extracted, p_apply: false,
  })
  if (error) throw error
  const diff = data?.diff || { material: [], additive: [] }
  return { stage: 'ready', media, serverFp, browserSha, analysis, mod, payload, diff, hit: null, assessment: assessAddFlyer({ diff }) }
}

// submit_flyer arguments for "add as another flyer" (the same call Create makes for /create?event=<id>, choice add_promo).
export function addFlyerArgs(read, ev) {
  return {
    p_event: read.payload.p_event, p_venue: null, p_people: read.payload.p_people, p_corrections: [],
    p_fp: fpForSubmit(read.media, read.serverFp, read.browserSha), p_extracted: read.payload.p_extracted,
    p_choice: { action: 'add_promo', event_id: ev.id },
  }
}

// The uploaded file is not used (cancelled, duplicate, blocked, or the save said nothing was added): give it back to the sweep.
export function discardAdded(supabase, read) {
  const paths = read?.media?.storage_paths || []
  if (!paths.length) return Promise.resolve()
  return Promise.resolve(supabase.rpc('discard_uploads', { p_paths: paths })).then(() => {}, () => {})
}
