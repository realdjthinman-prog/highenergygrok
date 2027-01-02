// Story placement for admin social sets (roundups and manual sets).
//
// Each set can be posted as Feed (today's behaviour, the default), Stories, or Both. The choice and the story results live in
// the set's existing social_sets.filter jsonb, under two reserved keys, so no schema change is needed:
//   filter._he_placement = 'feed' | 'stories' | 'both'
//   filter._he_stories   = { [platform]: { status, error, started_at, updated_at, accounts: { [account_id]: { label, status, error,
//                            slides: [{ index, event_id, key, status, container_id, photo_id, external_id, permalink, image_url,
//                                        error, claimed_at, posted_at }] } } } }
// social_posts rows stay the feed posts: their idempotency keys and the one-live-post-per-platform rule are untouched, so a
// stories run never reposts a feed. Story slides carry their own idempotency key "<set>:<platform>:<account>:story:<n>:<event>".
// The reserved keys are kept when an admin edit replaces the filter (see keepReserved in api/social/[action].js).
import { redact } from './meta.js'

export const PLACEMENTS = ['feed', 'stories', 'both']
export const PLACEMENT_KEY = '_he_placement'
export const STORIES_KEY = '_he_stories'
export const STORY_PLATFORMS = ['facebook', 'instagram']
export const STORY_NOTE = 'Stories post without captions; add link stickers from your phone.'
const STALE_MS = 10 * 60 * 1000

export function placementOf(filter) {
  const p = filter && typeof filter === 'object' ? filter[PLACEMENT_KEY] : null
  return PLACEMENTS.includes(p) ? p : 'feed'
}

export function storiesOf(filter) {
  const s = filter && typeof filter === 'object' ? filter[STORIES_KEY] : null
  return s && typeof s === 'object' && !Array.isArray(s) ? s : {}
}

export function withPlacement(filter, placement) {
  const f = { ...(filter && typeof filter === 'object' ? filter : {}) }
  if (placement === 'feed') delete f[PLACEMENT_KEY]
  else f[PLACEMENT_KEY] = placement
  return f
}

// Carry the reserved keys from the stored filter into a replacement filter (an admin edit must not drop the placement or results).
export function keepReserved(stored, next) {
  if (!next || typeof next !== 'object') return next
  const out = { ...next }
  for (const k of [PLACEMENT_KEY, STORIES_KEY, '_he_custom']) {
    if (stored && typeof stored === 'object' && stored[k] !== undefined && out[k] === undefined) out[k] = stored[k]
  }
  return out
}

export const slideKey = (setId, platform, accountId, index, eventId) => `${setId}:${platform}:${accountId}:story:${index + 1}:${eventId}`

const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v)

// Roll a platform's status up from its accounts.
export function rollupAccounts(accounts) {
  const list = Object.values(accounts || {})
  if (!list.length) return 'scheduled'
  if (list.some(a => a.status === 'posting')) return 'posting'
  if (list.every(a => a.status === 'posted')) return 'posted'
  if (list.some(a => a.status === 'scheduled')) return 'scheduled'
  return 'failed'
}

function rollupSlides(slides) {
  if (!slides.length) return 'scheduled'
  if (slides.every(s => s.status === 'posted')) return 'posted'
  if (slides.some(s => s.status === 'posting')) return 'posting'
  if (slides.some(s => s.status === 'scheduled' || s.status === 'posting')) return slides.some(s => s.status === 'posted' || s.status === 'failed') ? 'failed' : 'scheduled'
  return 'failed'
}

// Public view for the admin UI: one row per platform, with per-slide results.
export function storySummary(filter) {
  const st = storiesOf(filter)
  const out = []
  for (const platform of STORY_PLATFORMS) {
    const p = st[platform]
    if (!isObj(p)) continue
    const accounts = Object.entries(p.accounts || {}).map(([account_id, a]) => ({
      account_id, label: a.label || null, status: a.status, error: a.error || null,
      slides: (a.slides || []).map(s => ({ index: s.index, event_id: s.event_id, status: s.status, external_id: s.external_id || null,
        permalink: s.permalink || null, image_url: s.image_url || null, error: s.error || null, posted_at: s.posted_at || null })),
    }))
    const slides = accounts[0]?.slides || []
    out.push({ platform, placement: 'story', status: p.status, error: p.error || null, posted: slides.filter(s => s.status === 'posted').length,
      total: slides.length, accounts, updated_at: p.updated_at || null })
  }
  return out
}

// Does this set still have story work that a later run should continue (time ran out, or a Reel-like wait)?
export function storiesPending(filter) {
  const st = storiesOf(filter)
  return STORY_PLATFORMS.some(pl => isObj(st[pl]) && ['scheduled', 'posting'].includes(st[pl].status) && st[pl].started_at)
}

// ───────── storage (service role, PostgREST) ─────────
export function makeStore({ supabaseUrl, serviceKey, fetch: fetchImpl = fetch }) {
  const headers = (extra = {}) => ({ apikey: serviceKey, Authorization: `Bearer ${serviceKey}`, 'content-type': 'application/json', ...extra })
  async function req(path, init = {}) {
    const r = await fetchImpl(`${supabaseUrl}/rest/v1/${path}`, { ...init, headers: headers(init.headers) })
    const text = await r.text()
    let json = null; try { json = text ? JSON.parse(text) : null } catch { /* not json */ }
    if (!r.ok) throw new Error(`db ${r.status}: ${String(json?.message || text).slice(0, 200)}`)
    return json
  }
  return {
    async getSet(setId) {
      const rows = await req(`social_sets?id=eq.${encodeURIComponent(setId)}&select=id,kind,name,status,filter,platforms,approved_at,scheduled_for,updated_at`)
      return Array.isArray(rows) ? rows[0] || null : null
    },
    // Compare-and-set on updated_at: only writes when nobody changed the set since it was read.
    async casFilter(setId, expectedUpdatedAt, filter) {
      const rows = await req(`social_sets?id=eq.${encodeURIComponent(setId)}&updated_at=eq.${encodeURIComponent(expectedUpdatedAt)}`, {
        method: 'PATCH', headers: { Prefer: 'return=representation' }, body: JSON.stringify({ filter, updated_at: new Date().toISOString() }),
      })
      return Array.isArray(rows) && rows.length ? rows[0] : null
    },
    async cards(setId) {
      const items = await req(`social_set_items?set_id=eq.${encodeURIComponent(setId)}&select=event_id,sort_order&order=sort_order.asc`)
      const ids = (items || []).map(i => i.event_id)
      if (!ids.length) return []
      const evs = await req(`events?id=in.(${ids.join(',')})&select=id,flyer_url,flyer_hash`)
      const byId = new Map((evs || []).map(e => [e.id, e]))
      return ids.map(id => byId.get(id)).filter(Boolean)
    },
    async setsWithStories(limit = 20) {
      return (await req(`social_sets?filter->_he_stories=not.is.null&select=id,status,filter,scheduled_for&order=updated_at.desc&limit=${limit}`)) || []
    },
  }
}

// Read-modify-write the set filter under compare-and-set. fn(filter, set) returns the new filter, or null to write nothing.
export async function updateFilter(store, setId, fn, { tries = 6 } = {}) {
  for (let i = 0; i < tries; i++) {
    const set = await store.getSet(setId)
    if (!set) return { missing: true }
    const next = await fn(set.filter || {}, set)
    if (next == null) return { set, unchanged: true }
    const saved = await store.casFilter(setId, set.updated_at, next)
    if (saved) return { set: { ...set, ...saved } }
  }
  throw new Error('conflict: the set kept changing; try again')
}

// ───────── publishing ─────────
// graph: createGraph(...) result (uses graph.call). storyUrls: 1080x1920 public URLs, one per slide, in slide order.
// targets: resolveTargets(...).targets. Persists progress before and after every publish so a retry never posts a slide twice.
export async function publishStories({ setId, platform, targets, cards, storyUrls, store, graphFor, now = () => Date.now(), deadline = Infinity, log = () => {}, dryRun = false }) {
  const results = []
  // 1. Claim: make sure every target/slide slot exists, and take the slots that are not posted yet.
  let claimed = false
  let claimNote = null
  const upd = await updateFilter(store, setId, (filter) => {
    const st = { ...storiesOf(filter) }
    const p = { ...(isObj(st[platform]) ? st[platform] : {}), accounts: { ...(st[platform]?.accounts || {}) } }
    const busy = Object.values(p.accounts).some(a => a.status === 'posting' && a.claimed_at && now() - Date.parse(a.claimed_at) < STALE_MS)
    if (busy) { claimNote = 'stories for this platform are already being posted'; return null }
    let anyTodo = false
    for (const t of targets) {
      const prev = p.accounts[t.account_id] || {}
      const prevSlides = Array.isArray(prev.slides) ? prev.slides : []
      const slides = cards.map((c, i) => {
        const key = slideKey(setId, platform, t.account_id, i, c.id)
        const old = prevSlides.find(s => s.key === key)
        if (old && old.status === 'posted') return old
        if (old && old.status === 'posting') {
          // An earlier run died mid-slide. If it had started publishing, Meta may have posted it: never post it again automatically.
          if (old.publishing) return { ...old, status: 'failed', error: 'interrupted: this story may have been published; check the account before posting it again' }
          return { ...old, status: 'scheduled', error: null }
        }
        if (old && old.status === 'failed' && /^interrupted:/.test(old.error || '')) return old
        if (old && old.status === 'failed') { anyTodo = true; return { ...old, status: 'scheduled', publishing: false, error: null } }
        anyTodo = true
        return { index: i, event_id: c.id, key, status: 'scheduled', container_id: old?.container_id || null, photo_id: old?.photo_id || null, image_url: storyUrls[i] || null }
      })
      // Slides whose event left the set are not posted again; keep posted ones for the record.
      p.accounts[t.account_id] = { ...prev, label: t.label || prev.label || null, slides, status: 'posting', claimed_at: new Date(now()).toISOString(), error: null }
    }
    const allPosted = targets.every(t => (p.accounts[t.account_id]?.slides || []).every(s => s.status === 'posted'))
    if (allPosted && !anyTodo) {
      for (const t of targets) p.accounts[t.account_id].status = 'posted'
      p.status = 'posted'
      st[platform] = p
      claimNote = 'already_posted'
      return { ...filter, [STORIES_KEY]: st }
    }
    claimed = true
    p.status = 'posting'
    p.started_at = p.started_at || new Date(now()).toISOString()
    p.updated_at = new Date(now()).toISOString()
    st[platform] = p
    return { ...filter, [STORIES_KEY]: st }
  })
  if (upd.missing) throw new Error('not_found: no such set')
  if (!claimed) {
    const set = await store.getSet(setId)
    return { platform, status: claimNote === 'already_posted' ? 'posted' : 'busy', note: claimNote, stories: storySummary(set?.filter) }
  }

  const save = (mutate) => updateFilter(store, setId, (filter) => {
    const st = { ...storiesOf(filter) }
    const p = { ...(st[platform] || {}), accounts: { ...(st[platform]?.accounts || {}) } }
    mutate(p)
    p.updated_at = new Date(now()).toISOString()
    st[platform] = p
    return { ...filter, [STORIES_KEY]: st }
  })
  const patchSlide = (accountId, index, patch) => save((p) => {
    const a = p.accounts[accountId]; if (!a) return
    a.slides = a.slides.map(s => (s.index === index ? { ...s, ...patch } : s))
  })

  for (const t of targets) {
    let token = ''
    const acct = { account_id: t.account_id, label: t.label || null }
    if (t.problem) {
      await save((p) => { const a = p.accounts[t.account_id]; if (a) { a.status = 'failed'; a.error = t.problem.message; a.slides = a.slides.map(s => s.status === 'posted' ? s : { ...s, status: 'failed', error: t.problem.message }) } })
      results.push({ ...acct, status: 'failed', error: t.problem.message })
      continue
    }
    let graph
    try { graph = await graphFor(t, (tok) => { token = tok }) } catch (e) {
      const msg = String(e?.message || e).slice(0, 300)
      await save((p) => { const a = p.accounts[t.account_id]; if (a) { a.status = 'failed'; a.error = msg } })
      results.push({ ...acct, status: 'failed', error: msg })
      continue
    }
    let stopped = null
    for (let i = 0; i < cards.length; i++) {
      const set = await store.getSet(setId)
      const slide = storiesOf(set?.filter)[platform]?.accounts?.[t.account_id]?.slides?.find(s => s.index === i)
      if (!slide || slide.status === 'posted' || slide.status === 'failed') continue
      if (stopped) continue
      if (deadline - now() < 10000) { stopped = 'deferred'; continue }
      const url = storyUrls[i]
      try {
        if (!/^https:\/\//.test(String(url || ''))) throw new Error('story image is missing')
        let published
        if (platform === 'instagram') {
          let cid = slide.container_id
          if (!cid) {
            await graph.igQuota(t.account_id)
            const c = await graph.call('POST', `${t.account_id}/media`, { media_type: 'STORIES', image_url: url }, { safe: true })
            if (!c?.id) throw new Error('Instagram did not return a story container id')
            cid = c.id
            await patchSlide(t.account_id, i, { container_id: cid, status: 'posting', claimed_at: new Date(now()).toISOString() })
          }
          await graph.waitForContainer(cid, Math.min(deadline - 4000, now() + 25000), 'story')
          await patchSlide(t.account_id, i, { publishing: true })
          const pub = await graph.call('POST', `${t.account_id}/media_publish`, { creation_id: cid }, { safe: false })
          let permalink = null
          if (!dryRun) { try { permalink = (await graph.call('GET', pub.id, { fields: 'permalink' }))?.permalink || null } catch { /* stored without one */ } }
          published = { external_id: pub.id, permalink }
        } else {
          let pid = slide.photo_id
          if (!pid) {
            const r = await graph.call('POST', `${t.account_id}/photos`, { url, published: false }, { safe: true })
            if (!r?.id) throw new Error('Facebook did not return a photo id')
            pid = r.id
            await patchSlide(t.account_id, i, { photo_id: pid, status: 'posting', claimed_at: new Date(now()).toISOString() })
          }
          await patchSlide(t.account_id, i, { publishing: true })
          const r = await graph.call('POST', `${t.account_id}/photo_stories`, { photo_id: pid }, { safe: false })
          published = { external_id: r.post_id || r.id, permalink: null }
        }
        if (dryRun) {
          await patchSlide(t.account_id, i, { status: 'scheduled', publishing: false, container_id: null, photo_id: null, error: 'dry_run: META_DRY_RUN=1, nothing was posted' })
          stopped = 'dry_run'
          continue
        }
        await patchSlide(t.account_id, i, { ...published, status: 'posted', publishing: false, error: null, posted_at: new Date(now()).toISOString(), image_url: url })
      } catch (e) {
        const code = e?.code || 'error'
        const msg = redact(String(e?.message || e), token).replace(/^[a-z_]+:\s*/, '').slice(0, 300)
        log({ story_failed: setId, platform, slide: i + 1, error: msg })
        // A failure before publishing leaves the slide retryable; a failure of the publish call itself is also retryable only if
        // Meta answered with an error (it did not publish). A network error during publish is uncertain: mark interrupted.
        const uncertain = /network:/.test(msg)
        await patchSlide(t.account_id, i, uncertain
          ? { status: 'failed', publishing: true, error: `interrupted: ${msg}; check the account before posting this story again` }
          : { status: 'failed', publishing: false, error: `${code}: ${msg}`, ...(platform === 'instagram' && /could not process|EXPIRED/.test(msg) ? { container_id: null } : {}) })
        if (code === 'meta_rate_limited' || code === 'meta_invalid') stopped = 'failed'
      }
    }
    await save((p) => {
      const a = p.accounts[t.account_id]; if (!a) return
      if (stopped === 'deferred') a.slides = a.slides.map(s => (s.status === 'scheduled' ? s : s))
      a.status = stopped === 'deferred' && a.slides.some(s => s.status === 'scheduled') ? 'scheduled' : rollupSlides(a.slides)
      if (stopped === 'dry_run') { a.status = 'scheduled'; a.error = 'dry_run: META_DRY_RUN=1, nothing was posted' }
      else a.error = a.slides.filter(s => s.status === 'failed').map(s => `slide ${s.index + 1}: ${s.error}`).join('; ').slice(0, 500) || (a.status === 'scheduled' ? 'deferred: out of time in this run; it continues on the next run' : null)
      results.push({ ...acct, status: a.status, error: a.error })
    })
  }
  let final = null
  await save((p) => {
    for (const t of targets) { const a = p.accounts[t.account_id]; if (a && a.status === 'posting') a.status = rollupSlides(a.slides) }
    p.status = rollupAccounts(Object.fromEntries(targets.map(t => [t.account_id, p.accounts[t.account_id]]).filter(([, a]) => a)))
    p.error = targets.map(t => p.accounts[t.account_id]?.error).filter(Boolean).join(' | ').slice(0, 500) || null
    final = p.status
  })
  const set = await store.getSet(setId)
  return { platform, status: final, stories: storySummary(set?.filter), results }
}
