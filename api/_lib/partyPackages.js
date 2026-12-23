// Party packages (the Birthday Package): the /api/rsvp/party-* actions and the wrappers around transfer and claim. They live in the one Vercel
// function api/rsvp/[action].js (Hobby allows 12 functions; files under api/_lib are not functions): that file builds them with
// makePartyActions(h, tix) and merges them into its actions. Every read and write goes through the tkt_party_* SQL functions
// (supabase/deploy/birthday-packages/birthday_packages.sql) with the service-role key.
//   POST party-photo        signed in   { files: [{ kind: 'orig' | 'thumb', contentType, size }] } -> presigned PUTs into the PRIVATE bucket (R2_PRIVATE_BUCKET)
//   POST party-book         signed in   { event_id, tier_id, name, email, honoree_name, honoree_birthday, names[], note, consent, photo{...} } -> Stripe Checkout
//   GET  party-mine         signed in   the caller's packages (host view: entries, invites, flyer state)
//   GET  party-packages     manager     ?event_id= the event's packages for the promoter (buyer name + email, photo flags)
//   GET  party-photo-url    buyer / manager / admin   ?id=&size=orig|thumb -> a 5 minute presigned GET (orig is an attachment). Logged.
//   POST party-stage        manager     { id, op: 'flyer', flyer_url } | { id, op: 'cancel' }
//   POST party-decide       the host    { id, approve, note } approve the flyer (it goes on the event) or ask for a change
//   POST party-label        the host    { id, seat_no, label } name an entry ("For Jasmine")
//   transfer (wrapped)      a package entry's invite lasts until the night starts, and the share text is a birthday invite
//   claim (wrapped)         the preview carries the honoree's first name + flyer; claiming a package entry needs a name
// Stripe: test mode until the owner says otherwise. A LIVE secret key refuses package payments unless PARTY_PACKAGES_LIVE=on is set.
// The price always comes from the database (the tier), never from the browser. Photos never go in the public bucket or in event_media.
import { randomBytes } from 'node:crypto'
import { r2Config, makeR2 } from './r2.js'
import { allow, clientIp } from './rateLimit.js'
import { SUPABASE_URL } from './supabaseAdmin.js'
import { tiktokAttrMeta } from './tiktokEvents.js'
import { attrMeta } from './metaCapi.js'
import { firstName, possessive, packageOccasion, cleanNote, noteLength, NOTE_MAX } from '../../src/lib/partyPackage.js'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const TIER_ID = /^[A-Za-z0-9_-]{1,64}$/
const CLAIM = /^[0-9A-Za-z]{32}$/
const SHARE_SLUG = /^[a-z0-9][a-z0-9-]{1,29}$/
const IDEM = /^[\x21-\x7e]{8,64}$/
export const PHOTO_TYPES = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }
export const PHOTO_MAX = 15 * 1024 * 1024
export const THUMB_MAX = 1536 * 1024

// the private bucket: the same R2 account and keys as the media bucket, another bucket with no public domain
export function privateR2(env = {}, fetchImpl = fetch) {
  const base = r2Config(env)
  const bucket = String(env.R2_PRIVATE_BUCKET || '').trim()
  if (!bucket || !base.accountId || !base.accessKeyId || !base.secretAccessKey || bucket === base.bucket) return null
  return makeR2({ ...base, bucket, publicBase: 'https://private.invalid', ok: true }, fetchImpl)
}

// the key /api/flyer takes for an approved flyer's public URL (R2 media bucket, or the Supabase flyers bucket)
export function flyerRef(url, env = {}) {
  const u = String(url || '')
  const base = String(env.R2_PUBLIC_BASE || '').trim().replace(/\/+$/, '')
  if (base && u.startsWith(base + '/')) return { r: u.slice(base.length + 1) }
  const sb = SUPABASE_URL + '/storage/v1/object/public/flyers/'
  if (u.startsWith(sb)) return { s: u.slice(sb.length) }
  return null
}
export const flyerUrlAllowed = (url, env = {}) => {
  const u = String(url || '')
  const base = String(env.R2_PUBLIC_BASE || '').trim().replace(/\/+$/, '')
  return u.length <= 500 && ((!!base && u.startsWith(base + '/u/')) || u.startsWith(SUPABASE_URL + '/storage/v1/object/public/flyers/u/'))
}

export function makePartyActions(h, tix) {
  const { ApiError, needSvc, needStripe, paymentsOn, stripeMode, siteOrigin, requireSignedIn, requireManager, readJson } = h
  const { checkoutFor, seatMeta, canManage, maybe } = tix._internal
  const text = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '')
  const q = (req) => new URL(req.url || '/', 'http://local').searchParams
  const post = (req) => { if (req.method !== 'POST') throw new ApiError(405, 'method', 'POST only') }
  const get = (req) => { if (req.method !== 'GET') throw new ApiError(405, 'method', 'GET only') }
  const body = async (req) => { const b = await readJson(req); if (!b) throw new ApiError(400, 'validation', 'Send JSON'); return b }
  // the database functions are missing until birthday_packages.sql is run: say so instead of a bare 502
  const notReady = (e) => (e instanceof ApiError && e.code === 'db_error' ? new ApiError(503, 'not_ready', 'Birthday packages are not switched on yet') : e)
  const svcCall = async (ctx, fn, args) => { try { return await needSvc(ctx)(fn, args) } catch (e) { throw notReady(e) } }
  const decorate = (p, env) => {
    if (!p || typeof p !== 'object') return p
    const ref = p.flyer?.url ? flyerRef(p.flyer.url, env) : null
    return { ...p, flyer: { ...(p.flyer || {}), ...(ref ? { ref } : {}) } }
  }
  const paidAllowed = (ctx) => {
    if (!paymentsOn(ctx.env)) return 'Card payments are not set up on this deployment'
    if (stripeMode(ctx.env) === 'live' && ctx.env.PARTY_PACKAGES_LIVE !== 'on') return 'Birthday packages are not open for payment yet'
    return ''
  }
  const slugName = (v) => String(v || 'guest').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'guest'
  const partyFor = async (ctx, id) => {
    if (!UUID.test(String(id || ''))) throw new ApiError(400, 'validation', 'Unknown booking')
    const row = await svcCall(ctx, 'tkt_party_get', { p_id: id })
    if (!row || row.kind !== 'package') throw new ApiError(404, 'not_found', 'Booking not found')
    return row
  }

  const actions = {
    async 'party-photo'(req, ctx) {
      post(req)
      const user = await requireSignedIn(req, ctx)
      const b = await body(req)
      const files = Array.isArray(b.files) ? b.files : []
      if (files.length < 1 || files.length > 2 || files.filter((f) => f?.kind === 'orig').length !== 1 || files.some((f) => f?.kind !== 'orig' && f?.kind !== 'thumb')) throw new ApiError(400, 'validation', 'Send the photo and, if you like, its small copy')
      for (const f of files) {
        const n = Number(f.size)
        if (!PHOTO_TYPES[f.contentType]) throw new ApiError(400, 'validation', 'Use a JPG, PNG or WebP photo')
        if (!Number.isInteger(n) || n < 1) throw new ApiError(400, 'validation', 'size is required')
        if (n > (f.kind === 'orig' ? PHOTO_MAX : THUMB_MAX)) throw new ApiError(400, 'validation', f.kind === 'orig' ? 'Photos can be up to 15 MB' : 'The small copy is too big')
      }
      const r2 = ctx.privateR2 ? ctx.privateR2() : privateR2(ctx.env, ctx.fetch)
      if (!r2) throw new ApiError(503, 'not_ready', 'Photo uploads are not switched on yet')
      const stamp = Date.now().toString(36) + '-' + randomBytes(6).toString('hex')
      const keyed = files.map((f) => ({ ...f, key: 'party/' + user.id + '/' + stamp + '-' + f.kind + '.' + PHOTO_TYPES[f.contentType] }))
      await svcCall(ctx, 'tkt_party_upload_note', { p_user_id: user.id, p_keys: keyed.map((f) => f.key) })
      const out = []
      for (const f of keyed) out.push({ kind: f.kind, key: f.key, uploadUrl: await r2.presignPut(f.key, { contentType: f.contentType, length: Number(f.size) }), headers: { 'content-type': f.contentType, 'if-none-match': '*' } })
      return { files: out }
    },

    async 'party-book'(req, ctx) {
      post(req)
      const user = await requireSignedIn(req, ctx)
      const b = await body(req)
      if (text(b.website, 200)) throw new ApiError(400, 'validation', 'Could not book')
      if (!UUID.test(String(b.event_id || ''))) throw new ApiError(400, 'validation', 'Unknown event')
      if (!TIER_ID.test(String(b.tier_id || ''))) throw new ApiError(400, 'validation', 'Pick a package')
      if (b.idempotency_key != null && b.idempotency_key !== '' && !IDEM.test(String(b.idempotency_key))) throw new ApiError(400, 'validation', 'idempotency_key is 8-64 characters')
      const off = paidAllowed(ctx)
      if (off) throw new ApiError(503, 'payments_off', off)           // 503 before anything is booked
      needStripe(ctx)
      const ph = b.photo && typeof b.photo === 'object' ? b.photo : null
      // the guest's note: plain text, trimmed, 120 characters at most (the form counts down; the database holds the same limit once
      // deploy/package-note is applied, and drops the note when the host switched it off on that package)
      const note = cleanNote(typeof b.note === 'string' ? b.note.slice(0, 4000) : '', 4000)
      if (noteLength(note) > NOTE_MAX) throw new ApiError(400, 'validation', 'Keep the note to ' + NOTE_MAX + ' characters')
      const party = {
        honoree_name: text(b.honoree_name, 80), honoree_birthday: text(b.honoree_birthday, 10), note, consent: b.consent === true,
        names: Array.isArray(b.names) ? b.names.slice(0, 9).map((x) => text(String(x ?? ''), 40)) : [],
        ...(ph ? { photo: { key: text(ph.key, 200), thumb_key: text(ph.thumb_key, 200) || null, name: text(ph.name, 120), mime: text(ph.mime, 60), bytes: Number(ph.bytes) || null, w: Number(ph.w) || null, h: Number(ph.h) || null } } : {}),
      }
      const svc = needSvc(ctx)
      let ans
      try {
        ans = await svc('tkt_party_book', { p_event_id: b.event_id, p_user_id: user.id, p_tier_id: String(b.tier_id), p_name: text(b.name, 200), p_email: text(b.email, 300),
          p_party: party, p_idem: b.idempotency_key ? String(b.idempotency_key) : null, p_livemode: stripeMode(ctx.env) === 'live' })
      } catch (e) { throw notReady(e) }
      const ids = ans.pending_seat_ids || []
      let checkoutUrl = null
      if (ids.length) {
        const first = ans.first_view_id
        const c = await checkoutFor(req, ctx, svc, ans, { ids, meta: seatMeta(ids, { order_id: ans.order_id, event_id: b.event_id, kind: 'event', party_id: ans.party_id, ...attrMeta(req, b, b.event_id), ...tiktokAttrMeta(req, b, b.event_id) }),
          successPath: '/me/packages/' + ans.party_id + '?paid=1', cancelPath: '/t/' + first + '?checkout=cancel', idemKey: 'party-' + ans.order_id, releaseArgs: { p_user_id: user.id } })
        checkoutUrl = c.url
      }
      return { ok: true, order_id: ans.order_id, party_id: ans.party_id, total_due_cents: ans.total_due_cents, cutoff: ans.cutoff ?? null, checkout_url: checkoutUrl,
        package_path: '/me/packages/' + ans.party_id, ticket_path: '/t/' + ans.first_view_id }
    },

    async 'party-mine'(req, ctx) {
      get(req)
      const user = await requireSignedIn(req, ctx)
      const list = await svcCall(ctx, 'tkt_party_mine', { p_user_id: user.id })
      return { packages: (Array.isArray(list) ? list : []).map((p) => decorate(p, ctx.env)) }
    },

    async 'party-packages'(req, ctx) {
      get(req)
      const id = q(req).get('event_id') || ''
      if (!UUID.test(id)) throw new ApiError(400, 'validation', 'event_id required')
      await requireManager(req, ctx, id)
      const list = await svcCall(ctx, 'tkt_party_event_list', { p_event_id: id })
      return { packages: (Array.isArray(list) ? list : []).map((p) => decorate(p, ctx.env)) }
    },

    async 'party-photo-url'(req, ctx) {
      get(req)
      const user = await requireSignedIn(req, ctx)
      const row = await partyFor(ctx, q(req).get('id'))
      const size = q(req).get('size') === 'thumb' ? 'thumb' : 'orig'
      if (row.user_id !== user.id && !(await canManage(req, ctx, row.event_id))) throw new ApiError(403, 'forbidden', 'Not your booking')
      const key = size === 'thumb' ? (row.photo_thumb_key || row.photo_key) : row.photo_key
      if (!key) throw new ApiError(410, 'gone', 'The photo was deleted')
      const r2 = ctx.privateR2 ? ctx.privateR2() : privateR2(ctx.env, ctx.fetch)
      if (!r2) throw new ApiError(503, 'not_ready', 'Photo storage is not switched on yet')
      const ext = /\.([a-z0-9]{2,4})$/.exec(key)?.[1] || 'jpg'
      const filename = size === 'orig' ? slugName(row.honoree_name) + '-photo.' + ext : ''
      ctx.log({ action: 'party-photo-url', by: user.id, party: row.id, size })
      return { url: await r2.presignGet(key, { expires: 300, filename }), expires_in: 300, name: filename || null }
    },

    async 'party-stage'(req, ctx) {
      post(req)
      const b = await body(req)
      const row = await partyFor(ctx, b.id)
      const user = await requireManager(req, ctx, row.event_id)
      if (b.op === 'cancel') return { ok: true, package: decorate(await svcCall(ctx, 'tkt_party_cancel', { p_id: row.id }), ctx.env) }
      if (b.op === 'flyer') {
        if (!flyerUrlAllowed(b.flyer_url, ctx.env)) throw new ApiError(400, 'validation', 'Upload the finished flyer first')
        return { ok: true, package: decorate(await svcCall(ctx, 'tkt_party_flyer_send', { p_id: row.id, p_actor: user.id, p_url: String(b.flyer_url) }), ctx.env) }
      }
      throw new ApiError(400, 'validation', 'Pick an action')
    },

    async 'party-decide'(req, ctx) {
      post(req)
      const user = await requireSignedIn(req, ctx)
      const b = await body(req)
      if (!UUID.test(String(b.id || ''))) throw new ApiError(400, 'validation', 'Unknown booking')
      return { ok: true, package: decorate(await svcCall(ctx, 'tkt_party_host_decide', { p_id: b.id, p_user_id: user.id, p_approve: b.approve === true, p_note: text(b.note, 500) || null }), ctx.env) }
    },

    async 'party-label'(req, ctx) {
      post(req)
      const user = await requireSignedIn(req, ctx)
      const b = await body(req)
      if (!UUID.test(String(b.id || ''))) throw new ApiError(400, 'validation', 'Unknown booking')
      const n = Number(b.seat_no)
      if (!Number.isInteger(n) || n < 2 || n > 10) throw new ApiError(400, 'validation', 'Pick an entry to name')
      return { ok: true, package: decorate(await svcCall(ctx, 'tkt_party_label', { p_id: b.id, p_user_id: user.id, p_seat_no: n, p_label: text(b.label, 40) || null }), ctx.env) }
    },

    async 'party-share'(req, ctx) {
      get(req)
      const slug = String(q(req).get('slug') || '').trim().toLowerCase()
      const ip = clientIp(req)
      if (ip && !allow('party-share:' + ip, 60, 60e3, ctx.now?.())) throw new ApiError(429, 'rate_limited', 'Too many tries. Wait a minute and try again')
      if (!SHARE_SLUG.test(slug)) throw new ApiError(404, 'not_found', 'That link is not valid')
      const info = await svcCall(ctx, 'tkt_party_share_info', { p_slug: slug, p_count: true })
      if (!info) throw new ApiError(404, 'not_found', 'That link is not valid')
      const ref = info.flyer_url ? flyerRef(info.flyer_url, ctx.env) : null
      return { ...info, ...(ref ? { flyer_ref: ref } : {}) }
    },
  }

  // a request with its JSON body already read, so the wrapped action can read it again
  const withBody = (req, b) => Object.create(req, { body: { value: b } })
  const wrappers = {
    // the picker shows package cards only when a package could actually be paid for here (Stripe test mode, or PARTY_PACKAGES_LIVE=on)
    quote: (orig) => async (req, ctx) => {
      const out = await orig(req, ctx)
      return out && typeof out === 'object' ? { ...out, party_packages: !paidAllowed(ctx) } : out
    },
    transfer: (orig) => async (req, ctx) => {
      const out = await orig(req, ctx)
      const svc = ctx.svc
      if (!svc || !out?.seat_id) return out
      const exp = await maybe(svc('tkt_party_extend_offer', { p_seat_id: out.seat_id }))
      if (!exp) return out                                                   // not a package entry (or the SQL is not applied): unchanged
      const token = String(out.claim_url || '').split('/').pop()
      const info = CLAIM.test(token) ? await maybe(svc('tkt_party_claim_info', { p_token: token })) : null
      const first = firstName(info?.honoree_first)
      const occ = packageOccasion(info?.package_type)   // 'celebration' for a celebration package, else 'birthday'
      const share = first && out.share
        ? { ...out.share, title: "You're invited · " + possessive(first) + ' ' + occ, text: String(out.share.text || '').replace(/sent you a ticket:/, 'invited you to ' + possessive(first) + ' ' + occ + ':') }
        : out.share
      return { ...out, expires_at: exp, share, package: true }
    },
    claim: (orig) => async (req, ctx) => {
      const svc = ctx.svc
      if (req.method === 'GET') {
        const out = await orig(req, ctx)
        const token = q(req).get('token') || ''
        const info = svc && CLAIM.test(token) ? await maybe(svc('tkt_party_claim_info', { p_token: token })) : null
        if (!info?.package) return out
        const ref = info.flyer_url ? flyerRef(info.flyer_url, ctx.env) : null
        return { ...out, package: { honoree_first: info.honoree_first, label: info.label || null, seat_no: info.seat_no, seat_count: info.seat_count, package_type: packageOccasion(info.package_type), flyer_url: info.flyer_url || null, ...(ref ? { flyer_ref: ref } : {}) } }
      }
      if (req.method !== 'POST') return orig(req, ctx)
      const b = await body(req)
      const token = String(b.token || '')
      if (svc && CLAIM.test(token)) {
        const info = await maybe(svc('tkt_party_claim_info', { p_token: token }))
        if (info?.package && !text(b.name, 120)) throw new ApiError(400, 'validation', 'Enter your name for the guest list')
      }
      return orig(withBody(req, b), ctx)
    },
  }
  return { actions, wrappers }
}
