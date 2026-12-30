// Meta Graph API client for admin social posting (Facebook Page + Instagram professional account).
// Sequence follows the original app's server/social-poster.ts, with its bugs fixed:
//   Facebook, 2-10 images: POST /{page}/photos {url, published:false} per slide, then POST /{page}/feed {message, attached_media}
//   Facebook, 1 image:     POST /{page}/photos {url, caption} (a normal photo post)
//   Instagram, 1 image:    POST /{ig}/media {image_url, caption} -> poll status_code -> POST /{ig}/media_publish
//   Instagram, 1 video:    POST /{ig}/media {media_type: REELS, video_url, caption, cover_url, share_to_feed} -> poll status_code -> media_publish
//   Instagram carousel:    POST /{ig}/media {image_url, is_carousel_item} per slide -> poll each -> POST /{ig}/media
//                          {media_type: CAROUSEL, children, caption} -> poll until FINISHED -> media_publish
// Fixes: status_code is polled (the original slept 3-5 s and hoped); a failed child fails the post (the original quietly
// posted fewer flyers); the publishing quota is checked first; only calls that create nothing public are retried.
// Secrets: the token goes only in the request (JSON body for POST, query for GET). It is never logged, never returned,
// and scrubbed from any error text. META_DRY_RUN=1 logs every call (token redacted) and returns fake ids instead.
export const DEFAULT_GRAPH_VERSION = 'v24.0'
export const GRAPH_HOST = 'https://graph.facebook.com'
export const MAX_SLIDES = 10

export const PENDING_REEL_CODE = 'reel_processing'
const PENDING_REEL_RE = /\[ig_reel:([^\]]+)\]/
const SAFE_ID = /^[A-Za-z0-9_.-]{1,80}$/

export function isPendingReelError(text) {
  return typeof text === 'string' && text.startsWith(`${PENDING_REEL_CODE}:`) && PENDING_REEL_RE.test(text)
}

export function parsePendingReelContainers(text) {
  const out = new Map()
  if (typeof text !== 'string') return out
  const m = text.match(PENDING_REEL_RE)
  if (!m) return out
  for (const part of m[1].split(',')) {
    const eq = part.indexOf('=')
    if (eq <= 0) continue
    const acct = part.slice(0, eq).trim()
    const cid = part.slice(eq + 1).trim()
    if (SAFE_ID.test(acct) && SAFE_ID.test(cid)) out.set(acct, cid)
  }
  return out
}

export function stripPendingReelTag(text) {
  if (typeof text !== 'string') return text
  return text.replace(/\s*\[ig_reel:[^\]]+\]/g, '').trim()
}

export function formatPendingReelError(containers, note = 'Instagram is still processing the video; it will publish once ready.') {
  const list = containers instanceof Map
    ? [...containers.entries()].map(([accountId, containerId]) => ({ accountId, containerId }))
    : Array.isArray(containers) ? containers : []
  const pairs = []
  for (const item of list) {
    const acct = String(item?.accountId || '').trim()
    const cid = String(item?.containerId || '').trim()
    if (SAFE_ID.test(acct) && SAFE_ID.test(cid)) pairs.push(`${acct}=${cid}`)
  }
  const tag = pairs.length ? ` [ig_reel:${pairs.join(',')}]` : ''
  const prefix = `${PENDING_REEL_CODE}: `
  const maxNote = Math.max(20, 500 - prefix.length - tag.length)
  const cleanNote = stripPendingReelTag(String(note || 'Instagram is still processing the video; it will publish once ready.')).replace(/^[a-z_]+:\s*/i, '').slice(0, maxNote)
  return `${prefix}${cleanNote}${tag}`
}

export class GraphError extends Error {
  constructor(code, message, { status = 0, graphCode = null, subcode = null, transient = false } = {}) {
    super(`${code}: ${message}`)
    this.code = code; this.status = status; this.graphCode = graphCode; this.subcode = subcode; this.transient = transient
  }
}

// 190 bad/expired token, 102 session, 10 / 200-299 permission, 3 capability. Code 100 (bad parameter) stays meta_error.
const INVALID = new Set([190, 102, 10, 200, 3])
const RATE = new Set([4, 17, 32, 613, 9, 80001, 80002])
const RATE_SUB = new Set([2207042]) // IG: content publishing limit reached

export function redact(value, token) {
  let s = typeof value === 'string' ? value : JSON.stringify(value)
  if (token) s = s.split(token).join('[redacted]')
  return s.replace(/(access_token["']?\s*[:=]\s*["']?)[^"'&\s,}]+/gi, '$1[redacted]').replace(/\bEAA[A-Za-z0-9]{20,}\b/g, '[redacted]')
}

export function mapGraphError(status, body, token) {
  const e = body?.error || {}
  const code = Number(e.code) || null
  const sub = Number(e.error_subcode) || null
  const msg = redact(String(e.error_user_msg || e.message || `HTTP ${status}`), token).slice(0, 300)
  const transient = !!e.is_transient || status >= 500 || code === 1 || code === 2
  if (code && (INVALID.has(code) || (code > 200 && code < 300))) return new GraphError('meta_invalid', msg, { status, graphCode: code, subcode: sub })
  if ((code && RATE.has(code)) || (sub && RATE_SUB.has(sub)) || status === 429) return new GraphError('meta_rate_limited', msg, { status, graphCode: code, subcode: sub, transient: true })
  return new GraphError('meta_error', msg, { status, graphCode: code, subcode: sub, transient })
}

export function metaEnv(env = process.env) {
  const t = (k) => (env[k] == null ? '' : String(env[k]).trim())
  const cfg = {
    appId: t('META_APP_ID'), appSecret: t('META_APP_SECRET'), pageId: t('META_PAGE_ID'), igId: t('META_IG_BUSINESS_ID'),
    token: t('META_SYSTEM_USER_TOKEN'), version: t('META_GRAPH_VERSION') || DEFAULT_GRAPH_VERSION,
    dryRun: /^(1|true|yes)$/i.test(t('META_DRY_RUN')),
  }
  cfg.missing = Object.entries({ META_APP_ID: cfg.appId, META_APP_SECRET: cfg.appSecret, META_PAGE_ID: cfg.pageId, META_IG_BUSINESS_ID: cfg.igId, META_SYSTEM_USER_TOKEN: cfg.token })
    .filter(([, v]) => !v).map(([k]) => k)
  cfg.configured = cfg.missing.length === 0
  if (!/^v\d+\.\d+$/.test(cfg.version)) cfg.version = DEFAULT_GRAPH_VERSION
  return cfg
}

const defaultSleep = (ms) => new Promise(r => setTimeout(r, ms))

export function createGraph({ version = DEFAULT_GRAPH_VERSION, token, fetch: fetchImpl = fetch, dryRun = false, log = () => {}, sleep = defaultSleep,
                              now = () => Date.now(), retries = 2 } = {}) {
  if (!token && !dryRun) throw new GraphError('meta_not_configured', 'META_SYSTEM_USER_TOKEN is not set')
  let dry = 0
  const base = `${GRAPH_HOST}/${version}`

  function fake(method, path, params) {
    dry += 1
    if (method === 'GET' && params.fields?.includes('status_code')) return { id: path, status_code: 'FINISHED' }
    if (method === 'GET' && path.endsWith('/content_publishing_limit')) return { data: [{ quota_usage: 0, config: { quota_total: 50 } }] }
    if (method === 'GET' && params.fields?.includes('permalink')) return { id: path, permalink: null, permalink_url: null }
    if (method === 'GET') return { id: path.split('/')[0], name: 'dry run', username: 'dry_run' }
    if (path.endsWith('/feed')) return { id: `${path.split('/')[0]}_dry${dry}` }
    if (path.endsWith('/photos')) return params.published === false ? { id: `dry_photo_${dry}` } : { id: `dry_photo_${dry}`, post_id: `${path.split('/')[0]}_dry${dry}` }
    if (path.endsWith('/media_publish')) return { id: `dry_media_${dry}` }
    return { id: `dry_container_${dry}` }
  }

  // safe = creates nothing public (GETs, unpublished photos, containers), so a transient failure may be retried.
  async function call(method, path, params = {}, { safe = method === 'GET' } = {}) {
    log({ graph: method, path, params: JSON.parse(redact(params, token)), dry_run: dryRun })
    if (dryRun) return fake(method, path, params)
    let attempt = 0
    for (;;) {
      attempt += 1
      let r, body
      try {
        if (method === 'GET') {
          const q = new URLSearchParams({ ...Object.fromEntries(Object.entries(params).map(([k, v]) => [k, String(v)])), access_token: token })
          r = await fetchImpl(`${base}/${path}?${q}`, { method: 'GET' })
        } else {
          r = await fetchImpl(`${base}/${path}`, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...params, access_token: token }) })
        }
        body = await r.json().catch(() => ({}))
      } catch (e) {
        const err = new GraphError('meta_error', `network: ${redact(String(e?.message || e), token).slice(0, 200)}`, { transient: true })
        if (safe && attempt <= retries) { await sleep(500 * attempt); continue }
        throw err
      }
      if (r.ok && !body?.error) return body
      const err = mapGraphError(r.status, body, token)
      if (safe && err.transient && err.code !== 'meta_rate_limited' && attempt <= retries) { await sleep(500 * attempt); continue }
      throw err
    }
  }

  // Poll a container until FINISHED / PUBLISHED. ERROR / EXPIRED fail.
  // Past the deadline: returnPending=true returns 'IN_PROGRESS' (caller keeps container id to resume later);
  // otherwise throws meta_timeout (row fails, nothing posted).
  async function waitForContainer(id, deadline, what = 'image', { returnPending = false } = {}) {
    let wait = 1000
    for (;;) {
      const s = await call('GET', id, { fields: 'status_code,status' })
      const code = String(s?.status_code || '').toUpperCase()
      if (code === 'FINISHED' || code === 'PUBLISHED') return code
      if (code === 'ERROR' || code === 'EXPIRED') throw new GraphError('meta_error', `Instagram could not process the ${what} (${code}${s?.status ? `: ${redact(String(s.status), token).slice(0, 120)}` : ''})`)
      if (now() + wait > deadline) {
        if (returnPending) return 'IN_PROGRESS'
        throw new GraphError('meta_timeout', `Instagram was still processing the ${what}; nothing was published. Try again in a few minutes.`)
      }
      await sleep(wait)
      wait = Math.min(wait + 1000, 5000)
    }
  }

  function checkUrls(urls) {
    const list = (Array.isArray(urls) ? urls : []).filter(Boolean)
    if (!list.length) throw new GraphError('validation', 'no images to post')
    if (list.length > MAX_SLIDES) throw new GraphError('validation', `at most ${MAX_SLIDES} images per post`)
    for (const u of list) if (!/^https:\/\//.test(u)) throw new GraphError('validation', 'images must be public https URLs')
    return list
  }

  async function facebookPermalink(postId, pageId) {
    try {
      const r = await call('GET', postId, { fields: 'permalink_url' })
      if (r?.permalink_url) return r.permalink_url
    } catch { /* fall through */ }
    const [p, s] = String(postId).split('_')
    return s ? `https://www.facebook.com/${p || pageId}/posts/${s}` : null
  }

  async function postFacebook({ pageId, imageUrls, caption }) {
    const urls = checkUrls(imageUrls)
    if (urls.length === 1) {
      const r = await call('POST', `${pageId}/photos`, { url: urls[0], caption, published: true }, { safe: false })
      const id = r.post_id || r.id
      return { external_id: id, permalink: await facebookPermalink(id, pageId), kind: 'photo' }
    }
    const media = []
    for (const url of urls) {
      const r = await call('POST', `${pageId}/photos`, { url, published: false }, { safe: true })
      if (!r?.id) throw new GraphError('meta_error', 'Facebook did not return a photo id')
      media.push({ media_fbid: r.id })
    }
    const r = await call('POST', `${pageId}/feed`, { message: caption, attached_media: media }, { safe: false })
    return { external_id: r.id, permalink: await facebookPermalink(r.id, pageId), kind: 'album' }
  }


  async function postFacebookVideo({ pageId, videoUrl, description }) {
    if (!/^https:\/\//.test(String(videoUrl || ''))) throw new GraphError('validation', 'video must be a public https URL')
    const r = await call('POST', `${pageId}/videos`, { file_url: videoUrl, description: description || '', published: true }, { safe: false })
    const id = r.id
    return { external_id: id, permalink: await facebookPermalink(id, pageId), kind: 'video' }
  }

  async function igQuota(igId) {
    const r = await call('GET', `${igId}/content_publishing_limit`, { fields: 'quota_usage,config' })
    const d = Array.isArray(r?.data) ? r.data[0] : null
    const used = Number(d?.quota_usage), total = Number(d?.config?.quota_total)
    if (Number.isFinite(used) && Number.isFinite(total) && total > 0 && used >= total) throw new GraphError('meta_rate_limited', `Instagram publishing limit reached (${used}/${total} in 24 hours)`)
    return { used: Number.isFinite(used) ? used : null, total: Number.isFinite(total) ? total : null }
  }

  // Check an existing Reel container and publish it once FINISHED. If Instagram is still processing past the wait budget,
  // returns { pending: true, container_id, kind: 'reel' } so the caller keeps the container id and checks again later
  // without creating a duplicate container or duplicate Instagram post.
  async function resumeInstagramReel({ igId, containerId, maxWaitMs = 40000 }) {
    const cid = String(containerId || '').trim()
    if (!cid) throw new GraphError('validation', 'Reel container id is required')
    const deadline = now() + maxWaitMs
    const status = await waitForContainer(cid, deadline, 'video', { returnPending: true })
    if (status === 'IN_PROGRESS') return { pending: true, container_id: cid, kind: 'reel' }
    if (status === 'PUBLISHED') return { external_id: cid, permalink: null, kind: 'reel', already_published: true }
    const pub = await call('POST', `${igId}/media_publish`, { creation_id: cid }, { safe: false })
    let permalink = null
    try { permalink = (await call('GET', pub.id, { fields: 'permalink' }))?.permalink || null } catch { /* stored without one */ }
    // kind stays 'photo' in the database row (social_posts.kind only allows photo / carousel / album); the permalink shows it is a Reel.
    return { external_id: pub.id, permalink, kind: 'reel' }
  }

  // Reel: POST /{ig}/media {media_type: REELS, video_url, caption, cover_url, share_to_feed} -> poll until FINISHED -> media_publish.
  // Video processing takes longer than an image: if still IN_PROGRESS at maxWaitMs, returns { pending: true, container_id }
  // instead of abandoning the container. Passing containerId resumes that container without creating a second one.
  async function postInstagramReel({ igId, videoUrl, coverUrl, caption, maxWaitMs = 40000, containerId = null }) {
    if (containerId) return resumeInstagramReel({ igId, containerId, maxWaitMs })
    if (!/^https:\/\//.test(String(videoUrl || ''))) throw new GraphError('validation', 'the Reel video must be a public https URL')
    if (coverUrl && !/^https:\/\//.test(String(coverUrl))) throw new GraphError('validation', 'the Reel cover must be a public https URL')
    await igQuota(igId)
    const params = { media_type: 'REELS', video_url: videoUrl, caption, share_to_feed: true, ...(coverUrl ? { cover_url: coverUrl } : {}) }
    const c = await call('POST', `${igId}/media`, params, { safe: true })
    if (!c?.id) throw new GraphError('meta_error', 'Instagram did not return a Reel container id')
    return resumeInstagramReel({ igId, containerId: c.id, maxWaitMs })
  }

  // userTags: [{ username, x, y }] for a single image (Meta's user_tags: public usernames + position). If Instagram refuses
  // the tags (an account that can't be tagged, a bad username), the image is posted again without them: a tag never blocks a post.
  async function postInstagram({ igId, imageUrls, caption, maxWaitMs = 40000, userTags = null }) {
    const urls = checkUrls(imageUrls)
    const deadline = now() + maxWaitMs
    await igQuota(igId)
    let creation
    if (urls.length === 1) {
      const tags = Array.isArray(userTags) && userTags.length ? JSON.stringify(userTags) : null
      let c
      try {
        c = await call('POST', `${igId}/media`, { image_url: urls[0], caption, ...(tags ? { user_tags: tags } : {}) }, { safe: true })
      } catch (e) {
        if (!tags) throw e
        log({ user_tags_rejected: String(e?.message || e).slice(0, 200) })
        c = await call('POST', `${igId}/media`, { image_url: urls[0], caption }, { safe: true })
      }
      if (!c?.id) throw new GraphError('meta_error', 'Instagram did not return a container id')
      await waitForContainer(c.id, deadline)
      creation = c.id
    } else {
      const children = []
      for (const url of urls) {
        const c = await call('POST', `${igId}/media`, { image_url: url, is_carousel_item: true }, { safe: true })
        if (!c?.id) throw new GraphError('meta_error', 'Instagram did not return a carousel item id')
        children.push(c.id)
      }
      for (const id of children) await waitForContainer(id, deadline)
      const c = await call('POST', `${igId}/media`, { media_type: 'CAROUSEL', children: children.join(','), caption }, { safe: true })
      if (!c?.id) throw new GraphError('meta_error', 'Instagram did not return a carousel container id')
      await waitForContainer(c.id, deadline)
      creation = c.id
    }
    const pub = await call('POST', `${igId}/media_publish`, { creation_id: creation }, { safe: false })
    let permalink = null
    try { permalink = (await call('GET', pub.id, { fields: 'permalink' }))?.permalink || null } catch { /* stored without one */ }
    return { external_id: pub.id, permalink, kind: urls.length === 1 ? 'photo' : 'carousel' }
  }

  return { call, waitForContainer, postFacebook, postFacebookVideo, postInstagram, postInstagramReel, resumeInstagramReel, igQuota, get dryRun() { return dryRun } }
}

// Read-only connection check for GET /api/social/meta-status. Never returns the token.
export async function metaStatus(env = process.env, { fetch: fetchImpl = fetch, log } = {}) {
  const cfg = metaEnv(env)
  const out = {
    configured: cfg.configured, missing: cfg.missing, graph_version: cfg.version, dry_run: cfg.dryRun,
    page: { id: cfg.pageId || null, name: null, connected: false },
    instagram: { id: cfg.igId || null, username: null, connected: false },
    token: { present: !!cfg.token, valid: null },
  }
  if (!cfg.token || !cfg.pageId) return out
  const g = createGraph({ version: cfg.version, token: cfg.token, fetch: fetchImpl, log })
  try {
    const p = await g.call('GET', cfg.pageId, { fields: 'id,name,instagram_business_account' })
    out.page = { id: p.id || cfg.pageId, name: p.name || null, connected: true }
    out.token.valid = true
    const linked = p.instagram_business_account?.id || null
    out.instagram.linked_to_page = linked ? linked === cfg.igId : false
  } catch (e) {
    if (e.code === 'meta_invalid') { out.token.valid = false; out.error = e.message; return out }
    out.error = e.message
  }
  if (cfg.igId) {
    try {
      const i = await g.call('GET', cfg.igId, { fields: 'id,username' })
      out.instagram = { ...out.instagram, id: i.id || cfg.igId, username: i.username || null, connected: true }
      if (out.token.valid === null) out.token.valid = true
    } catch (e) {
      if (e.code === 'meta_invalid') out.token.valid = false
      out.instagram.error = e.message
    }
  }
  return out
}
