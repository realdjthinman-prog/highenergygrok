// Admin social posting: one Vercel function for every /api/social/* action (Hobby allows 12 functions in total, so the
// actions share one file; the URLs are the ones in docs/admin-social/API.md).
//   GET  /api/social/meta-status          admin   Meta env + read-only Graph check + posting targets (never returns a token)
//   GET  /api/social/instagram-discovery  admin or Bearer IG_DISCOVERY_SECRET   ?username=&limit= (1-25, default 12) read-only
//   POST /api/social/caption              admin   { event_ids, include_hashtags } -> { caption } (flyer fields only)
//   POST /api/social/preview              admin   { event_ids, sizes } -> slide URLs in R2 (composed when missing)
//   GET  /api/social/slide?event_id=&size= admin  302 to the slide in R2
//   POST /api/social/post                 admin   { set_id, platforms? } post now (idempotent; never posts a set twice)
//   GET  /api/social/status?set_id=|post_id=  admin
//   GET  /api/social/sweep-health         cron    Authorization: Bearer CRON_SECRET (vercel.json, daily 16:00 UTC = 11 AM Detroit in winter)
//   GET  /api/social/tick                 cron    Authorization: Bearer CRON_SECRET (vercel.json, daily 14:00 UTC = 9 AM Detroit; Hobby plan allows daily crons only)
//   GET|POST /api/social/notify           db      sends the admin e-mail alerts the database queued for newly scheduled posts (Resend).
//                                                 Takes no input and trusts none: it only sends rows the social_sets trigger queued, to the
//                                                 admins (or ADMIN_NOTIFY_EMAILS). Poked by the trigger through pg_net; the tick also drains it.
// Admin = a signed-in Supabase user for whom he_is_admin() is true (app_admins). Every RPC re-checks that in the DB.
// The service role key is used only for the service RPCs (post_begin / claim / finish / roundup / stuck).
// Where posts go: the accounts admins picked at /admin/social (connected through the site's Facebook login; Page tokens sealed
// with META_IMPORT_TOKEN_KEY, see api/_lib/socialTargets.js), else the legacy env ids below.
// Env (server only): SUPABASE_SERVICE_ROLE_KEY, CRON_SECRET, RESEND_API_KEY / RESEND_FROM / ADMIN_NOTIFY_EMAILS (api/_lib/email.js), META_IMPORT_TOKEN_KEY, META_* (see api/_lib/meta.js), R2_* (api/_lib/r2.js),
// PUBLIC_SITE_ORIGIN (caption links), META_DRY_RUN=1 (log Graph calls; nothing is posted). No secret is logged.
import { timingSafeEqual } from 'node:crypto'
import { SUPABASE_URL, ANON_KEY, bearer, userFromToken, readJson, sendJson } from '../_lib/supabaseAdmin.js'
import { r2Config, makeR2 } from '../_lib/r2.js'
import { createGraph, metaEnv, metaStatus, redact, PENDING_REEL_CODE, formatPendingReelError, parsePendingReelContainers, isPendingReelError, stripPendingReelTag } from '../_lib/meta.js'
import { ensureSlide, SIZES, loadFlyerMedia, reelPlan, ensureReelVideo } from '../_lib/socialImage.js'
import { buildCaption, captionForSet, captionProblem, DEFAULT_SITE_ORIGIN, IG_CAPTION_MAX } from '../../src/lib/socialCaption.js'
import { handlesForCards, withMentions, userTagsFor } from '../../src/lib/socialMentions.js'
import { attachSocialHandles } from '../_lib/socialMentions.js'
import { importEnv, openConnectionTokens, openToken } from '../_lib/socialImport.js'
import { resolveTargets, tokenFor, summarize, discoveryCredentials, DISCOVERY_SCOPES, DISCOVERY_RECONNECT_MESSAGE } from '../_lib/socialTargets.js'
import { discoverySecretMatches, parseDiscoveryQuery, fetchDiscovery, scrubDiscovery } from '../_lib/instagramDiscovery.js'
import { handleSweepSubmit, handleSweepSources, handleReportEvent, handleSweepAdmin } from '../_lib/eventSweep.js'
import { drainSocialNotify } from '../_lib/socialNotify.js'
import { customOf, jpegUrls, customStoryCards, listCustom, createCustom, updateCustom } from '../_lib/socialCustom.js'
import { PLACEMENTS, placementOf, storiesOf, storySummary, withPlacement, updateFilter, makeStore, publishStories, storiesPending, STORY_PLATFORMS } from '../_lib/socialStories.js'
import { handleSweepHealth, recordSweepCheck } from '../_lib/sweepHealth.js'
import { handleDailyReport } from '../_lib/dailyReport.js'
import { validateDesignInput, checkDesignLimit, designFlyer, designErrorStatus, DesignError } from '../_lib/flyerDesigner.js'
import { makeImageGen, imageModel } from '../_lib/ideaFlyer.js'
import { renderDetails } from '../_lib/flyerDetails.js'
import { grokKey, grokModel, makeGrok } from '../_lib/grok.js'
import { validateMotionInput, checkMotionLimit, planMotion } from '../_lib/motionPlanner.js'
import { withMotionPlan } from '../../src/lib/motionPlan.js'
import {
  validateAnimateInput,
  validateStatusInput,
  validateVideoUrl,
  checkAnimateLimit,
  animatorEnv,
  startFlyerAnimation,
  pollFlyerAnimation,
} from '../_lib/flyerAnimator.js'
import { ogPreviewKeyFor, startOgPreview, queueOgPreview, matchingPreviewUrl, previewExists, isAnimationPreviewUrl, animationPreviewKeyFor, previewOwnedBy, approveAnimationPreview } from '../_lib/ogPreview.js'
import { withFlyerAnimation, flyerAnimationOf, DEFAULT_ANIMATION_TIER, DEFAULT_ANIMATION_DURATION } from '../../src/lib/flyerAnimation.js'

const HEALTH_LOOKUP = Symbol('sweep health lookup')
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const PLATFORMS = ['facebook', 'instagram']
const BUDGET_MS = 50000          // stay under maxDuration 60 s
const IG_WAIT_MS = 40000

export class ApiError extends Error { constructor(status, code, message) { super(message); this.status = status; this.code = code } }

const STATUS_FOR = { validation: 400, not_found: 404, no_flyer: 422, event_not_shareable: 422, conflict: 409, needs_review: 409, not_ready: 409, not_approvable: 409 }
// PostgREST error -> ApiError. The RPC messages start with "<code>: ".
export function rpcError(fn, status, body) {
  const msg = String(body?.message || body?.error || `HTTP ${status}`)
  if (body?.code === '42501' || /admins only|permission denied/i.test(msg)) return new ApiError(403, 'forbidden', 'Admins only')
  const m = /^([a-z_]+):\s*(.*)$/s.exec(msg)
  if (m && STATUS_FOR[m[1]]) return new ApiError(STATUS_FOR[m[1]], m[1], m[2])
  return new ApiError(502, 'db_error', `${fn} failed (${status})`)
}

function makeRpc(key, fetchImpl, asUser = false) {
  return async (fn, body = {}) => {
    const r = await fetchImpl(`${SUPABASE_URL}/rest/v1/rpc/${fn}`, {
      method: 'POST', headers: { apikey: asUser ? ANON_KEY : key, Authorization: `Bearer ${key}`, 'content-type': 'application/json' }, body: JSON.stringify(body),
    })
    const text = await r.text()
    let json = null; try { json = text ? JSON.parse(text) : null } catch { /* not json */ }
    if (!r.ok) { const e = rpcError(fn, r.status, json); e.upstreamStatus = r.status; throw e }
    return json
  }
}

const safeEqual = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && timingSafeEqual(x, y) }

export function ids(list, max = 10) {
  if (!Array.isArray(list) || !list.length) throw new ApiError(400, 'validation', 'event_ids must be a non-empty list')
  if (list.length > max) throw new ApiError(400, 'validation', `at most ${max} events`)
  if (!list.every(i => UUID.test(String(i)))) throw new ApiError(400, 'validation', 'event_ids must be UUIDs')
  if (new Set(list.map(String)).size !== list.length) throw new ApiError(400, 'validation', 'an event is listed twice')
  return list.map(String)
}

function platformsOf(p) {
  if (p == null) return null
  if (!Array.isArray(p) || !p.length || !p.every(x => PLATFORMS.includes(x))) throw new ApiError(400, 'validation', 'platforms is a list of facebook / instagram')
  return [...new Set(p)]
}

function ctxFor(deps) {
  const env = deps.env || process.env
  const fetchImpl = deps.fetch || fetch
  const log = deps.log || ((o) => console.log(JSON.stringify({ social: true, ...o })))
  const r2cfg = r2Config(env)
  const r2 = deps.r2 !== undefined ? deps.r2 : (r2cfg.ok ? makeR2(r2cfg, fetchImpl) : null)
  const meta = metaEnv(env)
  const origin = String(env.PUBLIC_SITE_ORIGIN || DEFAULT_SITE_ORIGIN).replace(/\/+$/, '')
  const now = deps.now || (() => Date.now())
  return { env, fetch: fetchImpl, log, r2, meta, origin, now, sleep: deps.sleep, graphFactory: deps.graph || createGraph, tokenKey: importEnv(env).tokenKey,
           designImage: deps.designImage, designGrok: deps.designGrok, designDetails: deps.designDetails, motionPlanner: deps.motionPlanner, flyerAnimator: deps.flyerAnimator, flyerAnimatorPoll: deps.flyerAnimatorPoll, animationApprover: deps.animationApprover,
           svc: env.SUPABASE_SERVICE_ROLE_KEY ? makeRpc(env.SUPABASE_SERVICE_ROLE_KEY, fetchImpl) : null }
}

async function requireAdmin(req, ctx) {
  const token = bearer(req)
  const user = await userFromToken(token, ctx.fetch)
  if (!user) throw new ApiError(401, 'unauthorized', 'Sign in first')
  const rpc = makeRpc(token, ctx.fetch, true)
  const ok = await rpc('he_is_admin').catch(() => false)
  if (ok !== true) throw new ApiError(403, 'forbidden', 'Admins only')
  return { user, rpc }
}

function needSvc(ctx) { if (!ctx.svc) throw new ApiError(500, 'not_configured', 'SUPABASE_SERVICE_ROLE_KEY is not set'); return ctx.svc }

// social_post_finish(..., p_requeue: true) sets scheduled_for = now() + 1 hour (meant for quota backoff).
// For a Reel container that Instagram is actively processing, pull scheduled_for back to now() so client polling
// or the cron tick can check the container without waiting an hour.
async function markPendingReelReady(postId, ctx) {
  const svcKey = ctx.env?.SUPABASE_SERVICE_ROLE_KEY
  if (!svcKey) return
  const headers = { apikey: svcKey, Authorization: `Bearer ${svcKey}`, 'content-type': 'application/json', Prefer: 'return=minimal' }
  await ctx.fetch(`${SUPABASE_URL}/rest/v1/social_posts?id=eq.${encodeURIComponent(postId)}&status=eq.scheduled`, {
    method: 'PATCH',
    headers,
    body: JSON.stringify({ scheduled_for: new Date(ctx.now()).toISOString() }),
  }).catch(() => {})
}

function decoratePost(p) {
  if (!p || typeof p !== 'object' || !isPendingReelError(p.error)) return p
  return { ...p, pending_reel: true, error: stripPendingReelTag(p.error) }
}


function storyStore(ctx) {
  const key = ctx.env.SUPABASE_SERVICE_ROLE_KEY
  if (!key) throw new ApiError(500, 'not_configured', 'SUPABASE_SERVICE_ROLE_KEY is not set')
  return ctx.storyStore || makeStore({ supabaseUrl: SUPABASE_URL, serviceKey: key, fetch: ctx.fetch })
}

async function placementFor(ctx, setId) {
  try { const s = await storyStore(ctx).getSet(setId); return { placement: placementOf(s?.filter), set: s } }
  catch (e) { ctx.log({ placement_read_failed: setId, error: String(e?.message || e).slice(0, 200) }); return { placement: 'feed', set: null } }
}

// Post every slide of the set as a story, in slide order, on each selected platform. Never touches the feed posts.
async function postStoriesForSet(setId, platforms, ctx, { deadline = ctx.now() + BUDGET_MS } = {}) {
  const store = storyStore(ctx)
  const set = await store.getSet(setId)
  if (!set) throw new ApiError(404, 'not_found', 'no such set')
  const custom = customOf(set.filter)
  const cards = custom ? customStoryCards(custom.stories) : await store.cards(setId)
  if (custom && !custom.stories.length) throw new ApiError(422, 'validation', 'this custom post has no story images')
  if (!cards.length) throw new ApiError(422, 'validation', 'the set has no events')
  const pls = (platforms && platforms.length ? platforms : (set.platforms?.length ? set.platforms : STORY_PLATFORMS)).filter(p => STORY_PLATFORMS.includes(p))
  let storyUrls = null
  const out = []
  for (const platform of pls) {
    try {
      const plan = resolveTargets(platform, await loadTargetRows(ctx, platform), ctx.meta, { now: ctx.now() })
      if (plan.error) { out.push({ platform, status: 'failed', error: `${plan.error.code}: ${plan.error.message}` }); continue }
      if (!storyUrls) storyUrls = custom ? await jpegUrls(custom.stories, ctx) : await slidesFor(cards, ctx, 'story')
      const r = await publishStories({
        setId, platform, targets: plan.targets, cards, storyUrls, store, now: ctx.now, deadline, dryRun: ctx.meta.dryRun, log: ctx.log,
        graphFor: async (t, setTok) => {
          const token = plan.source === 'connections' ? tokenFor(t, { meta: ctx.meta, tokenKey: ctx.tokenKey, openToken }) : ctx.meta.token
          setTok(token || '')
          return ctx.graphFactory({ version: ctx.meta.version, token, fetch: ctx.fetch, dryRun: ctx.meta.dryRun, sleep: ctx.sleep, now: ctx.now,
            log: (l) => { if (ctx.meta.dryRun) ctx.log({ dry_run_call: l, set_id: setId, story: true }) } })
        },
      })
      out.push(r)
    } catch (e) {
      out.push({ platform, status: 'failed', error: redact(String(e?.message || e), ctx.meta.token).slice(0, 300) })
    }
  }
  const after = await store.getSet(setId).catch(() => null)
  return { results: out, stories: storySummary(after?.filter), placement: placementOf(after?.filter) }
}

// Slide URLs for a list of cards. Dry run without R2 uses placeholder URLs so the Graph sequence can still be checked.
async function slidesFor(cards, ctx, size = 'feed') {
  if (!ctx.r2) {
    if (ctx.meta.dryRun) return cards.map(c => `https://dry-run.invalid/social/slides/${c.id}/${size}.jpg`)
    throw new ApiError(500, 'not_configured', 'R2 is not configured (R2_* env)')
  }
  const out = []
  for (const c of cards) out.push((await ensureSlide(c, size, { r2: ctx.r2, fetch: ctx.fetch, env: ctx.env })).url)
  return out
}

// Instagram Reel for a single event whose flyer is an animated video. Returns null when the post is a picture / carousel as
// before. Throws (recorded on the post) when the event HAS an animated video that cannot be posted as a Reel: the picture is
// never posted in its place. Facebook is unchanged (photos).
async function reelFor(platform, events, imageUrls, ctx) {
  if (platform !== 'instagram') return null
  const cards = await loadFlyerMedia(events, { fetch: ctx.fetch, supabaseUrl: SUPABASE_URL, serviceKey: ctx.env.SUPABASE_SERVICE_ROLE_KEY })
  const plan = reelPlan(cards)
  if (plan.problem) throw new ApiError(422, 'video_not_postable', `${plan.problem}; nothing was posted (the picture was not posted instead)`)
  if (!plan.reel) return null
  let video
  try { video = await ensureReelVideo(cards[0], plan.url, { r2: ctx.r2, fetch: ctx.fetch, env: ctx.env }) }
  catch (e) {
    if (ctx.meta.dryRun && !ctx.r2) return { videoUrl: plan.url, coverUrl: imageUrls[0] }
    throw new ApiError(422, e?.code || 'video_unavailable', `${String(e?.message || e).replace(/^[a-z_]+:\s*/, '')}; the Reel was not posted and the picture was not posted instead`)
  }
  return { videoUrl: video.url, coverUrl: imageUrls[0] }
}


// Stories-only: claim the set's rows exactly like a feed post (same locks and idempotency), then close them without posting
// the feed. The row records that it stood for stories, so the admin UI can label it.
async function claimForStoriesOnly(svc, setId, platforms, actor, ctx) {
  return svc('social_post_begin', { p_set_id: setId, p_platforms: platforms, p_actor: actor })
}

async function finishStoriesOnlyRow(post, setId, ctx, { fromTick = false, deadline = ctx.now() + BUDGET_MS } = {}) {
  const svc = needSvc(ctx)
  const r = await postStoriesForSet(setId, [post.platform], ctx, { deadline })
  const mine = (r.results || []).find(x => x.platform === post.platform)
  const st = mine?.status
  const summary = (r.stories || []).find(x => x.platform === post.platform)
  const ids = (summary?.accounts || []).flatMap(a => (a.slides || []).filter(s => s.status === 'posted').map(s => s.external_id)).filter(Boolean)
  try {
    if (st === 'posted' || st === 'already_posted') {
      await svc('social_post_finish', { p_id: post.id, p_ok: true, p_external_id: ids[0] ?? null, p_permalink: null, p_error: null, p_caption: null, p_requeue: false })
      return { id: post.id, platform: post.platform, status: 'posted', placement: 'stories', stories: summary || null }
    }
    if (st === 'scheduled' || st === 'busy') {
      await svc('social_post_finish', { p_id: post.id, p_ok: false, p_error: 'stories: not finished in this run; it continues on the next run', p_requeue: true })
      return { id: post.id, platform: post.platform, status: 'scheduled', placement: 'stories', stories: summary || null }
    }
    const err = mine?.error || summary?.error || 'stories failed'
    await svc('social_post_finish', { p_id: post.id, p_ok: false, p_error: `stories: ${err}`.slice(0, 500), p_requeue: false })
    return { id: post.id, platform: post.platform, status: 'failed', placement: 'stories', error: err, stories: summary || null }
  } catch (e) {
    ctx.log({ stories_finish_failed: post.id, error: String(e?.message || e).slice(0, 200) })
    return { id: post.id, platform: post.platform, status: st || 'failed', placement: 'stories' }
  }
}

// One claimed row (post now or the scheduler), honouring the set's placement.
async function publishClaimed(c, ctx, opts = {}) {
  const setId = c?.post?.set_id || c?.set?.id
  const { placement } = setId ? await placementFor(ctx, setId) : { placement: 'feed' }
  if (placement === 'stories') return finishStoriesOnlyRow(c.post, setId, ctx, opts)
  const feed = await publishOne(c, ctx, opts)
  if (placement !== 'both') return feed
  // Both: stories run after the feed and never change the feed result.
  const stories = await postStoriesForSet(setId, [c.post.platform], ctx, { deadline: opts.deadline }).catch(e => ({ error: String(e?.message || e).slice(0, 300) }))
  return { ...feed, placement: 'both', stories: stories.stories || [], ...(stories.error ? { story_error: stories.error } : {}) }
}

async function resumeStories(ctx, deadline) {
  const store = storyStore(ctx)
  const sets = await store.setsWithStories(20)
  const out = []
  for (const s of sets) {
    if (!storiesPending(s.filter)) continue
    if (s.status === 'scheduled' || s.status === 'draft' || s.status === 'cancelled') continue
    const pls = STORY_PLATFORMS.filter(pl => ['scheduled', 'posting'].includes(storiesOf(s.filter)[pl]?.status))
    if (deadline - ctx.now() < 12000) break
    const r = await postStoriesForSet(s.id, pls, ctx, { deadline })
    out.push({ set_id: s.id, results: r.results.map(x => ({ platform: x.platform, status: x.status })) })
  }
  return out
}

// Publish one claimed social_posts row and ALWAYS record the outcome with social_post_finish. If finish itself fails the
// row stays "posting" and social_posts_mark_stuck later fails it: a claimed row is never re-posted automatically.
// Where it goes (api/_lib/socialTargets.js resolveTargets): the posting targets an admin picked at /admin/social (Pages / IG
// accounts connected through the site's Facebook login, each posted with its own stored Page token), else the env config
// (META_PAGE_ID / META_IG_BUSINESS_ID + META_SYSTEM_USER_TOKEN), else META_DRY_RUN placeholders.
export async function publishOne({ post, set, events }, ctx, { fromTick = false, deadline = ctx.now() + BUDGET_MS } = {}) {
  const svc = needSvc(ctx)
  const calls = []
  let caption = null
  let published = null
  const finish = (ok, extra = {}) => svc('social_post_finish', {
    p_id: post.id, p_ok: ok, p_external_id: extra.external_id ?? null, p_permalink: extra.permalink ?? null,
    p_error: extra.error ?? null, p_caption: caption, p_requeue: !!extra.requeue,
  })
  try {
    if (!Array.isArray(events) || !events.length) throw new ApiError(422, 'validation', 'the set has no events')
    // Tag the DJs, promoters and venue by their stored Instagram handles: @mentions in the caption (Instagram and Facebook),
    // plus user tags on a single-image Instagram post.
    // Custom post: uploaded media instead of the anchor event's flyer, and the saved caption exactly as written.
    const custom = customOf(set?.filter)
    let userTags = []
    if (custom) {
      if (!custom.feed.length && !custom.video) throw new ApiError(422, 'validation', 'this custom post has no feed image or video')
      caption = typeof set?.caption === 'string' ? set.caption : ''
      if (!caption.trim()) throw new ApiError(400, 'validation', 'write a caption for this custom post')
    } else {
      events = await attachSocialHandles(events, ctx, SUPABASE_URL)
      const mentionHandles = handlesForCards(events)
      caption = withMentions(captionForSet(set, events, { origin: ctx.origin }), mentionHandles, { maxLen: post.platform === 'instagram' ? IG_CAPTION_MAX : 60000 }).caption
      userTags = post.platform === 'instagram' ? userTagsFor(mentionHandles) : []
    }
    const problem = captionProblem(caption, post.platform)
    if (problem) throw new ApiError(400, 'validation', problem.replace(/^validation: /, ''))
    const plan = resolveTargets(post.platform, await loadTargetRows(ctx, post.platform), ctx.meta, { now: ctx.now() })
    if (plan.error) {
      const envHint = ctx.meta.missing.length ? ` Or set ${ctx.meta.missing.join(', ')} in Vercel.` : ''
      throw new ApiError(503, plan.error.code, `${plan.error.message}${envHint}`)
    }
    if (plan.source === 'connections') return await publishToTargets({ post, events, caption, userTags, plan, fromTick, deadline, finish, calls, custom }, ctx)
    const target = plan.targets[0]
    const pendingContainers = post.platform === 'instagram' ? parsePendingReelContainers(post.error) : new Map()
    const existingContainerId = pendingContainers.get(target.account_id) || null
    const graph = ctx.graphFactory({ version: ctx.meta.version, token: ctx.meta.token, fetch: ctx.fetch, dryRun: ctx.meta.dryRun, sleep: ctx.sleep, now: ctx.now,
      log: (l) => { calls.push(l); if (ctx.meta.dryRun) ctx.log({ dry_run_call: l, post_id: post.id }) } })
    const left = deadline - ctx.now()
    if (left < 8000) {
      if (existingContainerId) {
        const pendingError = formatPendingReelError([{ accountId: target.account_id, containerId: existingContainerId }])
        const fin = await finish(false, { error: pendingError, requeue: true })
        await markPendingReelReady(post.id, ctx)
        return { id: post.id, platform: post.platform, status: 'scheduled', pending_reel: true, container_id: existingContainerId, error: stripPendingReelTag(pendingError), set_status: fin?.set_status }
      }
      await finish(false, { error: 'deferred: out of time in this run', requeue: fromTick })
      return { id: post.id, platform: post.platform, status: fromTick ? 'scheduled' : 'failed', error: 'deferred' }
    }
    let r
    if (existingContainerId) {
      r = await graph.resumeInstagramReel({ igId: target.account_id, containerId: existingContainerId, maxWaitMs: Math.min(IG_WAIT_MS, left - 5000) })
    } else {
      const imageUrls = custom ? await jpegUrls(custom.feed, ctx) : await slidesFor(events, ctx, 'feed')
      const reel = custom
        ? (custom.video ? { videoUrl: custom.video, coverUrl: imageUrls[0] || undefined } : null)
        : await reelFor(post.platform, events, imageUrls, ctx)
      r = post.platform === 'facebook'
        ? (custom?.video
          ? await graph.postFacebookVideo({ pageId: target.account_id, videoUrl: custom.video, description: caption })
          : await graph.postFacebook({ pageId: target.account_id, imageUrls, caption }))
        : reel
          ? await graph.postInstagramReel({ igId: target.account_id, videoUrl: reel.videoUrl, coverUrl: reel.coverUrl, caption, maxWaitMs: Math.min(IG_WAIT_MS, left - 5000) })
          : await graph.postInstagram({ igId: target.account_id, imageUrls, caption, maxWaitMs: Math.min(IG_WAIT_MS, left - 5000), userTags })
    }
    if (ctx.meta.dryRun) {
      const fin = await finish(false, { error: 'dry_run: META_DRY_RUN=1, nothing was posted' })
      return { id: post.id, platform: post.platform, status: 'failed', error: 'dry_run', dry_run: true, calls, set_status: fin?.set_status }
    }
    if (r?.pending) {
      const pendingError = formatPendingReelError([{ accountId: target.account_id, containerId: r.container_id }])
      const fin = await finish(false, { error: pendingError, requeue: true })
      await markPendingReelReady(post.id, ctx)
      return { id: post.id, platform: post.platform, status: 'scheduled', pending_reel: true, container_id: r.container_id, error: stripPendingReelTag(pendingError), set_status: fin?.set_status }
    }
    // Published. From here on the row must never be marked failed (a retry would post twice): try to record it twice,
    // then leave it "posting" for an admin to see rather than guess.
    published = r
    let fin = null
    try { fin = await finish(true, r) } catch { try { fin = await finish(true, r) } catch (f) { ctx.log({ finish_failed: post.id, published: r.external_id, error: redact(String(f?.message || f), ctx.meta.token).slice(0, 200) }) } }
    return { id: post.id, platform: post.platform, status: 'posted', external_id: r.external_id, permalink: r.permalink, set_status: fin?.set_status, ...(fin ? {} : { warning: 'posted, but the result could not be saved' }) }
  } catch (e) {
    if (published) return { id: post.id, platform: post.platform, status: 'posted', external_id: published.external_id, permalink: published.permalink }
    const code = e?.code || 'error'
    const msg = redact(String(e?.message || e), ctx.meta.token).slice(0, 400)
    const requeue = fromTick && code === 'meta_rate_limited'
    const error = msg.startsWith(`${code}:`) ? msg : `${code}: ${msg}`
    ctx.log({ post_failed: post.id, platform: post.platform, error })
    try { await finish(false, { error, requeue }) } catch (f) { ctx.log({ finish_failed: post.id, error: redact(String(f?.message || f), ctx.meta.token).slice(0, 200) }) }
    return { id: post.id, platform: post.platform, status: requeue ? 'scheduled' : 'failed', error, ...(ctx.meta.dryRun ? { dry_run: true, calls } : {}) }
  }
}

// Enabled posting targets for a platform (sealed tokens included; service role). null = the RPC is not deployed yet
// (migration 20261231200000 not applied): posting then behaves exactly as before (env config).
async function loadTargetRows(ctx, platform) {
  if (!ctx.svc) return null
  try { return await ctx.svc('social_post_targets_for', { p_platform: platform }) } catch (e) {
    if (e?.upstreamStatus === 404) return null
    throw e
  }
}

// One Graph post per picked account, each with that account's own Page token. Every account is booked in
// social_post_deliveries first, so a set is never posted twice to the same account (a retry only does the ones that failed).
async function publishToTargets({ post, events, caption, userTags = [], plan, fromTick, deadline, finish, calls, custom = null }, ctx) {
  const svc = needSvc(ctx)
  const dry = ctx.meta.dryRun
  const pendingContainers = post.platform === 'instagram' ? parsePendingReelContainers(post.error) : new Map()
  const needsMedia = plan.targets.some(t => !t.problem && !pendingContainers.has(t.account_id))
  const imageUrls = needsMedia ? (custom ? await jpegUrls(custom.feed, ctx) : await slidesFor(events, ctx, 'feed')) : []
  let reel = null
  let reelError = null
  if (needsMedia && custom) {
    if (custom.video) reel = { videoUrl: custom.video, coverUrl: imageUrls[0] || undefined }
  } else if (needsMedia && post.platform === 'instagram') {
    try { reel = await reelFor(post.platform, events, imageUrls, ctx) } catch (e) { reelError = e }
  }
  const results = []
  for (const t of plan.targets) {
    const base = { label: t.label, connection_id: t.connection_id, account_id: t.account_id }
    const existingContainerId = pendingContainers.get(t.account_id) || null
    if (t.problem) { results.push({ ...base, status: 'failed', code: t.problem.code, error: t.problem.message }); continue }
    if (!existingContainerId && reelError) {
      const code = reelError?.code || 'error'
      results.push({ ...base, status: 'failed', code, error: redact(String(reelError?.message || reelError), ctx.meta.token).replace(/^[a-z_]+:\s*/, '').slice(0, 300) })
      continue
    }
    const left = deadline - ctx.now()
    if (left < 8000) {
      if (existingContainerId) {
        results.push({ ...base, status: 'pending', code: PENDING_REEL_CODE, container_id: existingContainerId, error: 'Instagram is still processing the video; it will publish once ready.' })
        continue
      }
      results.push({ ...base, status: 'failed', code: 'deferred', error: 'out of time in this run; post again to finish this account' })
      continue
    }
    let delivery = null
    if (!dry) {
      delivery = await svc('social_post_delivery_begin', { p_post_id: post.id, p_connection_id: t.connection_id, p_account_id: t.account_id, p_label: t.label })
      if (delivery?.skip) {
        results.push(delivery.status === 'posted'
          ? { ...base, status: 'skipped', external_id: delivery.external_id ?? null, permalink: delivery.permalink ?? null }
          : { ...base, status: 'failed', code: 'in_progress', error: 'an earlier attempt for this account did not finish; check the Page before posting again' })
        continue
      }
    }
    let token = ''
    const done = async (ok, extra) => {
      if (!delivery?.id) return
      const args = { p_id: delivery.id, p_ok: ok, p_external_id: extra.external_id ?? null, p_permalink: extra.permalink ?? null, p_error: extra.error ?? null }
      try { await svc('social_post_delivery_finish', args) } catch { try { await svc('social_post_delivery_finish', args) } catch (f) { ctx.log({ delivery_finish_failed: delivery.id, error: redact(String(f?.message || f), token).slice(0, 200) }) } }
    }
    try {
      token = tokenFor(t, { meta: ctx.meta, tokenKey: ctx.tokenKey, openToken })
      const graph = ctx.graphFactory({ version: ctx.meta.version, token, fetch: ctx.fetch, dryRun: dry, sleep: ctx.sleep, now: ctx.now,
        log: (l) => { calls.push({ target: t.label, ...l }); if (dry) ctx.log({ dry_run_call: l, post_id: post.id, target: t.label }) } })
      const r = post.platform === 'facebook'
        ? (custom?.video
          ? await graph.postFacebookVideo({ pageId: t.account_id, videoUrl: custom.video, description: caption })
          : await graph.postFacebook({ pageId: t.account_id, imageUrls, caption }))
        : existingContainerId
          ? await graph.resumeInstagramReel({ igId: t.account_id, containerId: existingContainerId, maxWaitMs: Math.min(IG_WAIT_MS, left - 5000) })
          : reel
            ? await graph.postInstagramReel({ igId: t.account_id, videoUrl: reel.videoUrl, coverUrl: reel.coverUrl, caption, maxWaitMs: Math.min(IG_WAIT_MS, left - 5000) })
            : await graph.postInstagram({ igId: t.account_id, imageUrls, caption, maxWaitMs: Math.min(IG_WAIT_MS, left - 5000), userTags })
      if (dry) { results.push({ ...base, status: 'dry_run' }); continue }
      if (r?.pending) {
        await done(false, { error: `${PENDING_REEL_CODE}: Instagram is still processing the video (container ${r.container_id})` })
        results.push({ ...base, status: 'pending', code: PENDING_REEL_CODE, container_id: r.container_id, error: 'Instagram is still processing the video; it will publish once ready.' })
        continue
      }
      await done(true, r)
      results.push({ ...base, status: 'posted', external_id: r.external_id, permalink: r.permalink })
    } catch (e) {
      let code = e?.code || 'error'
      let msg = redact(String(e?.message || e), token).replace(/^[a-z_]+:\s*/, '').slice(0, 300)
      if (code === 'meta_invalid') { code = 'reconnect_for_posting'; msg = `Meta refused this account's token (${msg}). Reconnect with posting permission under Admin → Posting accounts.` }
      await done(false, { error: `${code}: ${msg}` })
      results.push({ ...base, status: 'failed', code, error: msg })
    }
  }
  const pub = results.map(({ connection_id, account_id, label, status, external_id, permalink, code, error }) => ({ connection_id, account_id, label, status,
    ...(external_id ? { external_id } : {}), ...(permalink ? { permalink } : {}), ...(code ? { code } : {}), ...(error ? { error } : {}) }))
  if (dry) {
    const fin = await finish(false, { error: 'dry_run: META_DRY_RUN=1, nothing was posted' })
    return { id: post.id, platform: post.platform, status: 'failed', error: 'dry_run', dry_run: true, calls, targets: pub, set_status: fin?.set_status }
  }
  const pendingTargets = results.filter(r => r.status === 'pending' && r.container_id)
  if (pendingTargets.length) {
    const labels = pendingTargets.map(r => r.label).join(', ')
    const note = `${labels}: Instagram is still processing the video; it will publish once ready.`
    const pendingError = formatPendingReelError(pendingTargets.map(r => ({ accountId: r.account_id, containerId: r.container_id })), note)
    let fin = null
    try { fin = await finish(false, { error: pendingError, requeue: true }) } catch (f) { ctx.log({ finish_failed: post.id, error: redact(String(f?.message || f)).slice(0, 200) }) }
    await markPendingReelReady(post.id, ctx)
    return { id: post.id, platform: post.platform, status: 'scheduled', pending_reel: true, error: stripPendingReelTag(pendingError), targets: pub, set_status: fin?.set_status }
  }
  const sum = summarize(results)
  if (sum.ok) {
    let fin = null
    try { fin = await finish(true, sum) } catch { try { fin = await finish(true, sum) } catch (f) { ctx.log({ finish_failed: post.id, error: redact(String(f?.message || f)).slice(0, 200) }) } }
    return { id: post.id, platform: post.platform, status: 'posted', external_id: sum.external_id, permalink: sum.permalink, targets: pub, set_status: fin?.set_status,
             ...(fin ? {} : { warning: 'posted, but the result could not be saved' }) }
  }
  // Some or all accounts failed. Accounts that did post are booked, so the row can fail safely: posting again only retries the rest.
  const requeue = fromTick && sum.rateLimitedOnly
  ctx.log({ post_failed: post.id, platform: post.platform, error: sum.error })
  let fin = null
  try { fin = await finish(false, { error: sum.error, requeue }) } catch (f) { ctx.log({ finish_failed: post.id, error: redact(String(f?.message || f)).slice(0, 200) }) }
  return { id: post.id, platform: post.platform, status: requeue ? 'scheduled' : 'failed', error: sum.error, targets: pub, set_status: fin?.set_status }
}

async function persistEventFlyerAnimation(eventId, { enabled, videoUrl, tier, duration, stageUsed, previewUrl = null }, ctx) {
  const svcKey = ctx.env.SUPABASE_SERVICE_ROLE_KEY
  if (!svcKey) throw new ApiError(503, 'not_configured', 'Service key not configured')
  const headers = { apikey: svcKey, Authorization: `Bearer ${svcKey}`, 'content-type': 'application/json' }
  const getRes = await ctx.fetch(`${SUPABASE_URL}/rest/v1/events?id=eq.${encodeURIComponent(eventId)}&select=id,flyer_url,flyer_media_type,flyer_media_url,primary_extracted`, { headers })
  if (!getRes.ok) throw new ApiError(502, 'db_error', 'Could not load event')
  const rows = await getRes.json()
  const row = Array.isArray(rows) ? rows[0] : null
  if (!row) throw new ApiError(404, 'not_found', 'Event not found')

  const existing = flyerAnimationOf(row)
  const resolvedVideoUrl = videoUrl || existing?.video_url || null
  if (enabled && isAnimationPreviewUrl(resolvedVideoUrl)) {
    throw new ApiError(400, 'preview_not_approved', 'Approve the animation preview before saving it as the flyer')
  }
  if (enabled && !resolvedVideoUrl) {
    throw new ApiError(400, 'validation', 'No animated video available for this flyer yet')
  }

  const nextExtracted = withFlyerAnimation(row.primary_extracted, resolvedVideoUrl ? {
    enabled,
    tier: tier || existing?.tier || DEFAULT_ANIMATION_TIER,
    duration: duration || existing?.duration || DEFAULT_ANIMATION_DURATION,
    video_url: resolvedVideoUrl,
    stage_used: stageUsed || existing?.stage_used || null,
  } : null)

  const patch = enabled
    ? { flyer_media_type: 'video', flyer_media_url: resolvedVideoUrl, primary_extracted: nextExtracted }
    : { flyer_media_type: 'image', flyer_media_url: null, primary_extracted: nextExtracted }

  const patchRes = await ctx.fetch(`${SUPABASE_URL}/rest/v1/events?id=eq.${encodeURIComponent(eventId)}`, {
    method: 'PATCH',
    headers: { ...headers, Prefer: 'return=minimal' },
    body: JSON.stringify(patch),
  })
  if (!patchRes.ok) throw new ApiError(502, 'db_error', 'Could not save flyer animation')
  // An animated flyer that is now the event's video flyer gets its compact <stem>-og.mp4 share preview (best effort).
  if (enabled && patch.flyer_media_type === 'video') {
    // Animations made by the Modal worker already ship with their <stem>-og.mp4 beside them: skip the extra call then.
    const shipped = matchingPreviewUrl(patch.flyer_media_url, previewUrl)
    const already = shipped ? true : await previewExists(patch.flyer_media_url, { fetchImpl: ctx.fetch })
    if (!already) await queueOgPreview(patch.flyer_media_url, ctx)
    else ctx.log({ action: 'og-preview', status: 'already_exists', skipped: true })
  }
  return patch
}

const actions = {
  // Creators: "Use AI to help design a flyer" (Create from details, Edit -> Flyers). POST { title, event_date, start_time, venue, city,
  // lineup[], genres[], occasions[], themes[], dress_code, preset, note, event_id? } -> { url, key, width, height, preset, title_ok }.
  // Signed in + allowed to create (he_can_create); with event_id also allowed to manage that event. Limited per creator.
  async 'design-flyer'(req, ctx) {
    if (req.method !== 'POST') throw new ApiError(405, 'method', 'POST only')
    const token = bearer(req)
    const user = await userFromToken(token, ctx.fetch)
    if (!user) throw new ApiError(401, 'unauthorized', 'Sign in first')
    const body = await readJson(req)
    let input
    try { input = validateDesignInput(body) } catch (e) { if (e instanceof DesignError) throw new ApiError(e.status, e.code, e.message); throw e }
    const rpc = makeRpc(token, ctx.fetch, true)
    if ((await rpc('he_can_create').catch(() => false)) !== true) throw new ApiError(403, 'forbidden', 'Creator access is needed to design flyers')
    if (input.eventId && (await rpc('he_can_manage', { p_event_id: input.eventId }).catch(() => false)) !== true) throw new ApiError(403, 'forbidden', 'Only the event\'s owner can change its flyer')
    const key = ctx.designImage ? 'injected' : grokKey(ctx.env)
    if (!key) throw new ApiError(503, 'not_configured', 'AI flyer design is not available right now.')
    if (!ctx.r2) throw new ApiError(503, 'not_configured', 'Flyer storage is not configured (R2_* env)')
    const lim = checkDesignLimit(user.id, ctx.now())
    if (!lim.ok) throw new ApiError(429, 'rate_limited', lim.message)
    try {
      const out = await designFlyer({ ...input, userId: user.id }, {
        image: ctx.designImage || makeImageGen({ key, fetchImpl: ctx.fetch }), imageModel: imageModel(ctx.env),
        grok: ctx.designGrok !== undefined ? ctx.designGrok : makeGrok({ key, fetchImpl: ctx.fetch }), model: grokModel(ctx.env),
        r2: ctx.r2, renderDetails: ctx.designDetails !== undefined ? ctx.designDetails : renderDetails, now: ctx.now, log: ctx.log, budgetMs: BUDGET_MS,
      })
      ctx.log({ action: 'design-flyer', user: user.id, preset: out.preset, title_ok: out.title_ok })
      return out
    } catch (e) {
      const m = designErrorStatus(e)
      if (m) { ctx.log({ action: 'design-flyer', user: user.id, error: m.code }); throw new ApiError(m.status, m.code, m.message) }
      throw e
    }
  },

  // Per-flyer custom vision-directed motion plan (POST /api/social/plan-motion).
  async 'plan-motion'(req, ctx) {
    if (req.method !== 'POST') throw new ApiError(405, 'method', 'POST only')
    const token = bearer(req)
    const user = await userFromToken(token, ctx.fetch)
    if (!user) throw new ApiError(401, 'unauthorized', 'Sign in first')
    const body = await readJson(req)
    const v = validateMotionInput(body)
    if (!v.ok) throw new ApiError(400, 'validation', v.error)
    const rpc = makeRpc(token, ctx.fetch, true)
    if ((await rpc('he_can_create').catch(() => false)) !== true) throw new ApiError(403, 'forbidden', 'Creator access is needed to animate flyers')
    const key = ctx.motionPlanner ? 'injected' : grokKey(ctx.env)
    if (!key) throw new ApiError(503, 'not_configured', 'Flyer animation is not available right now.')
    const lim = checkMotionLimit(user.id, ctx.now())
    if (!lim.ok) throw new ApiError(429, 'rate_limited', lim.message)
    const out = ctx.motionPlanner
      ? await ctx.motionPlanner(v)
      : await planMotion({ image: v.image, event: v.event }, { key, model: ctx.env.GROK_MOTION_MODEL || 'grok-4.3', fetchImpl: ctx.fetch })
    ctx.log({ action: 'plan-motion', user: user.id, effects: out.motion_plan?.effects?.length || 0 })
    return out
  },

  // Toggle or update an existing event's custom motion plan (POST /api/social/set-motion-plan).
  // Stores inside events.primary_extracted.motion_plan so Edit parity works before or after the SQL migration.
  async 'set-motion-plan'(req, ctx) {
    if (req.method !== 'POST') throw new ApiError(405, 'method', 'POST only')
    const token = bearer(req)
    const user = await userFromToken(token, ctx.fetch)
    if (!user) throw new ApiError(401, 'unauthorized', 'Sign in first')
    const body = await readJson(req)
    const eventId = String(body?.event_id || '').trim()
    if (!UUID.test(eventId)) throw new ApiError(400, 'validation', 'event_id must be a UUID')
    const rpc = makeRpc(token, ctx.fetch, true)
    if ((await rpc('he_can_manage', { p_event_id: eventId }).catch(() => false)) !== true) {
      throw new ApiError(403, 'forbidden', 'Only the event owner or an admin can update animation')
    }
    const svcKey = ctx.env.SUPABASE_SERVICE_ROLE_KEY
    if (!svcKey) throw new ApiError(503, 'not_configured', 'Service key not configured')
    const headers = { apikey: svcKey, Authorization: `Bearer ${svcKey}`, 'content-type': 'application/json' }
    const getRes = await ctx.fetch(`${SUPABASE_URL}/rest/v1/events?id=eq.${encodeURIComponent(eventId)}&select=id,primary_extracted`, { headers })
    if (!getRes.ok) throw new ApiError(502, 'db_error', 'Could not load event')
    const rows = await getRes.json()
    const row = Array.isArray(rows) ? rows[0] : null
    if (!row) throw new ApiError(404, 'not_found', 'Event not found')
    const nextExtracted = withMotionPlan(row.primary_extracted, body?.motion_plan || null)
    const patchRes = await ctx.fetch(`${SUPABASE_URL}/rest/v1/events?id=eq.${encodeURIComponent(eventId)}`, {
      method: 'PATCH',
      headers: { ...headers, Prefer: 'return=minimal' },
      body: JSON.stringify({ primary_extracted: nextExtracted }),
    })
    if (!patchRes.ok) throw new ApiError(502, 'db_error', 'Could not save animation')
    ctx.log({ action: 'set-motion-plan', user: user.id, event_id: eventId, enabled: !!nextExtracted.motion_plan })
    return { ok: true, primary_extracted: nextExtracted, motion_plan: nextExtracted.motion_plan || null }
  },

  // 1-tap Pro AI 6-second flyer animation (POST /api/social/animate-flyer).
  // Calls the Modal worker (Stage 1 grok-imagine-video 720p + quality gate, Stage 2 Python-agent fallback).
  // Supports both async job polling (status: 'pending', job_id) and synchronous completion (status: 'completed', video_url).
  async 'animate-flyer'(req, ctx) {
    if (req.method !== 'POST') throw new ApiError(405, 'method', 'POST only')
    const token = bearer(req)
    const user = await userFromToken(token, ctx.fetch)
    if (!user) throw new ApiError(401, 'unauthorized', 'Sign in first')
    const body = await readJson(req)
    const v = validateAnimateInput(body)
    if (!v.ok) throw new ApiError(400, 'validation', v.error)
    const rpc = makeRpc(token, ctx.fetch, true)
    if (v.eventId) {
      if ((await rpc('he_can_manage', { p_event_id: v.eventId }).catch(() => false)) !== true) {
        throw new ApiError(403, 'forbidden', 'Only the event owner or an admin can animate this flyer')
      }
    } else if ((await rpc('he_can_create').catch(() => false)) !== true) {
      throw new ApiError(403, 'forbidden', 'Creator access is needed to animate flyers')
    }
    const envCfg = animatorEnv(ctx.env)
    if (!ctx.flyerAnimator && !envCfg.configured) {
      throw new ApiError(503, 'not_configured', 'Pro AI flyer animation is not configured right now.')
    }
    const lim = checkAnimateLimit(user.id, ctx.now())
    if (!lim.ok) throw new ApiError(429, 'rate_limited', lim.message)

    const out = ctx.flyerAnimator
      ? await ctx.flyerAnimator(v)
      : await startFlyerAnimation({ ...v, userId: user.id }, { workerUrl: envCfg.workerUrl, webhookSecret: envCfg.webhookSecret, fetchImpl: ctx.fetch })

    // Preview first: the finished animation is only the preview-size <stem>-og.mp4. It is not saved as the
    // event flyer until the creator approves it (approve-flyer-animation renders and saves the full size).
    const persisted = null
    ctx.log({ action: 'animate-flyer', user: user.id, event_id: v.eventId, tier: v.tier.id, status: out.status })
    return {
      ok: true,
      ...out,
      ...(persisted ? {
        flyer_media_type: persisted.flyer_media_type,
        flyer_media_url: persisted.flyer_media_url,
        primary_extracted: persisted.primary_extracted,
      } : {}),
    }
  },

  // Poll an async Modal flyer animation job (POST /api/social/animate-status).
  async 'animate-status'(req, ctx) {
    if (req.method !== 'POST') throw new ApiError(405, 'method', 'POST only')
    const token = bearer(req)
    const user = await userFromToken(token, ctx.fetch)
    if (!user) throw new ApiError(401, 'unauthorized', 'Sign in first')
    const body = await readJson(req)
    const v = validateStatusInput(body)
    if (!v.ok) throw new ApiError(400, 'validation', v.error)
    const rpc = makeRpc(token, ctx.fetch, true)
    if (v.eventId) {
      if ((await rpc('he_can_manage', { p_event_id: v.eventId }).catch(() => false)) !== true) {
        throw new ApiError(403, 'forbidden', 'Only the event owner or an admin can update this event')
      }
    } else if ((await rpc('he_can_create').catch(() => false)) !== true) {
      throw new ApiError(403, 'forbidden', 'Creator access is needed to animate flyers')
    }
    const envCfg = animatorEnv(ctx.env)
    if (!ctx.flyerAnimatorPoll && !envCfg.configured) {
      throw new ApiError(503, 'not_configured', 'Pro AI flyer animation is not configured right now.')
    }

    const out = ctx.flyerAnimatorPoll
      ? await ctx.flyerAnimatorPoll(v)
      : await pollFlyerAnimation(v, { workerUrl: envCfg.workerUrl, webhookSecret: envCfg.webhookSecret, fetchImpl: ctx.fetch })

    // Preview first: the finished animation is only the preview-size <stem>-og.mp4. It is not saved as the
    // event flyer until the creator approves it (approve-flyer-animation renders and saves the full size).
    const persisted = null
    ctx.log({ action: 'animate-status', user: user.id, event_id: v.eventId, job_id: v.jobId, status: out.status })
    return {
      ok: out.status !== 'failed',
      ...out,
      ...(persisted ? {
        flyer_media_type: persisted.flyer_media_type,
        flyer_media_url: persisted.flyer_media_url,
        primary_extracted: persisted.primary_extracted,
      } : {}),
    }
  },

  // Toggle an existing event's Pro AI flyer video on or off (POST /api/social/set-flyer-animation).
  // Stores the MP4 in events.flyer_media_type = 'video' + events.flyer_media_url so public EventSlide / EventPage /
  // MediaViewer play it natively, and caches metadata in events.primary_extracted.flyer_animation.
  async 'set-flyer-animation'(req, ctx) {
    if (req.method !== 'POST') throw new ApiError(405, 'method', 'POST only')
    const token = bearer(req)
    const user = await userFromToken(token, ctx.fetch)
    if (!user) throw new ApiError(401, 'unauthorized', 'Sign in first')
    const body = await readJson(req)
    const eventId = String(body?.event_id || '').trim()
    if (!UUID.test(eventId)) throw new ApiError(400, 'validation', 'event_id must be a UUID')
    const rpc = makeRpc(token, ctx.fetch, true)
    if ((await rpc('he_can_manage', { p_event_id: eventId }).catch(() => false)) !== true) {
      throw new ApiError(403, 'forbidden', 'Only the event owner or an admin can update animation')
    }
    const enabled = Boolean(body?.enabled)
    const bodyVideoUrl = body?.video_url ? validateVideoUrl(body.video_url) : null
    if (body?.video_url && !bodyVideoUrl) throw new ApiError(400, 'validation', 'video_url must be an HTTPS URL')

    const persisted = await persistEventFlyerAnimation(eventId, {
      enabled,
      videoUrl: bodyVideoUrl,
      tier: body?.tier || DEFAULT_ANIMATION_TIER,
      duration: DEFAULT_ANIMATION_DURATION,
      stageUsed: body?.stage_used || null,
    }, ctx)
    ctx.log({ action: 'set-flyer-animation', user: user.id, event_id: eventId, enabled: persisted.flyer_media_type === 'video' })
    return {
      ok: true,
      flyer_media_type: persisted.flyer_media_type,
      flyer_media_url: persisted.flyer_media_url,
      primary_extracted: persisted.primary_extracted,
      flyer_animation: persisted.primary_extracted?.flyer_animation || null,
    }
  },


  // Approve an animation preview (POST /api/social/approve-flyer-animation).
  // Body { preview_url, event_id?, tier?, stage_used? }. Asks the Modal worker to write the full-size <stem>.mp4
  // beside the preview (from the stored render, no new xAI call). With event_id, saves that full-size URL as the flyer.
  // If the full-size render fails, nothing is saved and the preview stays, so the creator can retry.
  async 'approve-flyer-animation'(req, ctx) {
    if (req.method !== 'POST') throw new ApiError(405, 'method', 'POST only')
    const token = bearer(req)
    const user = await userFromToken(token, ctx.fetch)
    if (!user) throw new ApiError(401, 'unauthorized', 'Sign in first')
    const body = await readJson(req)
    const previewUrl = String(body?.preview_url || '').trim()
    const previewKey = animationPreviewKeyFor(previewUrl)
    if (!previewKey) throw new ApiError(400, 'validation', 'preview_url must be an animation preview (-og.mp4)')
    const eventId = body?.event_id == null || body?.event_id === '' ? null : String(body.event_id).trim()
    if (eventId && !UUID.test(eventId)) throw new ApiError(400, 'validation', 'event_id must be a UUID')
    const rpc = makeRpc(token, ctx.fetch, true)
    if (eventId) {
      if ((await rpc('he_can_manage', { p_event_id: eventId }).catch(() => false)) !== true) {
        throw new ApiError(403, 'forbidden', 'Only the event owner or an admin can update this event')
      }
    } else if ((await rpc('he_can_create').catch(() => false)) !== true) {
      throw new ApiError(403, 'forbidden', 'Creator access is needed to animate flyers')
    }
    if (!previewOwnedBy(previewKey, user.id)) {
      throw new ApiError(403, 'forbidden', 'That animation preview belongs to another account')
    }
    const envCfg = animatorEnv(ctx.env)
    if (!ctx.animationApprover && !envCfg.configured) {
      throw new ApiError(503, 'not_configured', 'Pro AI flyer animation is not configured right now.')
    }
    const out = ctx.animationApprover
      ? await ctx.animationApprover({ previewUrl, previewKey })
      : await approveAnimationPreview(previewKey, { workerUrl: envCfg.workerUrl, webhookSecret: envCfg.webhookSecret, fetchImpl: ctx.fetch })
    if (!out?.ok || !out.video_url) {
      ctx.log({ action: 'approve-flyer-animation', user: user.id, event_id: eventId, status: out?.status || 'failed' })
      throw new ApiError(502, 'render_failed', 'Could not make the full-size animation. The preview is kept; try approving again.')
    }
    let persisted = null
    if (eventId) {
      persisted = await persistEventFlyerAnimation(eventId, {
        enabled: true,
        videoUrl: out.video_url,
        previewUrl: out.preview_url || previewUrl,
        tier: body?.tier || DEFAULT_ANIMATION_TIER,
        duration: DEFAULT_ANIMATION_DURATION,
        stageUsed: body?.stage_used || null,
      }, ctx)
    }
    ctx.log({ action: 'approve-flyer-animation', user: user.id, event_id: eventId, status: out.status })
    return {
      ok: true,
      status: out.status,
      video_url: out.video_url,
      preview_url: out.preview_url || previewUrl,
      ...(persisted ? {
        flyer_media_type: persisted.flyer_media_type,
        flyer_media_url: persisted.flyer_media_url,
        primary_extracted: persisted.primary_extracted,
      } : {}),
    }
  },

    // Compact <stem>-og.mp4 share preview for a video flyer that was just uploaded (POST /api/social/og-preview).
  // Body { url } or { key }. Signed-in users only, and only for a file in their own u/<user id>/ folder.
  // Always answers 200 when the request is allowed: the preview is best effort and never affects the upload.
  async 'og-preview'(req, ctx) {
    if (req.method !== 'POST') throw new ApiError(405, 'method', 'POST only')
    const token = bearer(req)
    const user = await userFromToken(token, ctx.fetch)
    if (!user) throw new ApiError(401, 'unauthorized', 'Sign in first')
    const body = await readJson(req)
    const key = ogPreviewKeyFor(body?.url || body?.key)
    if (!key) throw new ApiError(400, 'validation', 'url must be an uploaded .mp4 video flyer in media storage')
    const own = new RegExp(`^u/${String(user.id).replace(/[^0-9a-f-]/gi, '')}/`, 'i')
    if (!own.test(key)) throw new ApiError(403, 'forbidden', 'Only your own uploaded flyer can get a preview')
    const envCfg = animatorEnv(ctx.env)
    if (!envCfg.configured) return { ok: false, status: 'not_configured' }
    const out = await startOgPreview(key, { workerUrl: envCfg.workerUrl, webhookSecret: envCfg.webhookSecret, fetchImpl: ctx.fetch })
    ctx.log({ action: 'og-preview', user: user.id, key, status: out.status, ok: out.ok })
    return { ...out, key }
  },

  async 'instagram-discovery'(req, ctx, res) {
    res?.setHeader('Cache-Control', 'no-store')
    let token = ''
    let storedSecrets = []
    let sweepUsername = ''
    const secrets = () => [token, ...storedSecrets, ctx.env.IG_DISCOVERY_SECRET, ctx.env.META_IMPORT_TOKEN_KEY, ctx.env.SUPABASE_SERVICE_ROLE_KEY, ctx.meta.token]
    const reply = (status, body) => { sendJson(res, status, scrubDiscovery(body, secrets())); return undefined }
    try {
      if (req.method !== 'GET') throw new ApiError(405, 'method', 'GET only')
      const internal = ctx.healthLookup === HEALTH_LOOKUP
      const sweepCall = !internal && discoverySecretMatches(req, ctx.env)
      if (!internal && !sweepCall) await requireAdmin(req, ctx)
      const q = parseDiscoveryQuery(req)
      if (q.error) throw new ApiError(400, 'validation', q.error)
      if (sweepCall) sweepUsername = q.username
      const plan = resolveTargets('instagram', await loadTargetRows(ctx, 'instagram'), ctx.meta, { now: ctx.now() })
      const candidates = (plan.targets || []).filter(t => t.source !== 'dry')
      let target = candidates.find(t => !t.problem)
      if (!target) {
        const problem = candidates[0]?.problem || plan.error
        throw new ApiError(503, problem?.code || 'meta_not_configured', problem?.message || 'No Instagram account is connected')
      }
      let unreadable = null
      let reconnect = null
      for (const candidate of candidates.filter(t => !t.problem)) {
        try {
          const cred = discoveryCredentials(candidate, { meta: ctx.meta, tokenKey: ctx.tokenKey, openConnectionTokens, now: ctx.now() })
          storedSecrets.push(...cred.secrets)
          if (cred.problem) { reconnect ||= cred.problem; continue }
          target = candidate
          token = cred.token
          reconnect = null
          break
        } catch (e) {
          unreadable ||= e
        }
      }
      if (!token && reconnect) {
        // Public OAuth client id, so an admin can enable the permission on the right Meta app.
        const appId = importEnv(ctx.env).appId
        return reply(503, { error: reconnect.code, message: reconnect.message,
          ...(/^[0-9]+$/.test(appId) ? { meta_app_id: appId, meta_app_url: 'https://developers.facebook.com/apps/' + appId + '/' } : {}) })
      }
      if (!token && unreadable) throw new ApiError(503, unreadable.code || 'meta_not_configured', 'The Instagram connection could not be opened')
      if (!token) throw new ApiError(503, 'meta_not_configured', 'No Instagram token is available')
      if (!/^[0-9]+$/.test(target.account_id)) throw new ApiError(503, 'meta_not_configured', 'Instagram account id is invalid')
      const out = await fetchDiscovery({ accountId: target.account_id, token, version: ctx.meta.version, username: q.username, limit: q.limit, fetch: ctx.fetch })
      if (target.source === 'connection' && out.status !== 200 && (out.body?.meta?.code === 190)) {
        out.body.message = DISCOVERY_RECONNECT_MESSAGE
      }
      return reply(out.status, out.body)
    } catch (e) {
      if (e instanceof ApiError) return reply(e.status, { error: e.code, message: e.message })
      ctx.log({ action: 'instagram-discovery', error: 'Unexpected error during Instagram lookup' })
      return reply(500, { error: 'server_error', message: 'Something went wrong' })
    } finally {
      // Record when the external sweep checked a known source. Admin lookups and health checks do not count.
      if (sweepUsername) await recordSweepCheck(ctx, sweepUsername)
    }
  },

  async 'sweep-health'(req, ctx, res) {
    await handleSweepHealth(req, ctx, res, async () => {
      let status = 500, body = {}
      const capture = {
        setHeader() {},
        set statusCode(v) { status = v },
        get statusCode() { return status },
        end(b) { body = JSON.parse(String(b || '{}')) },
      }
      await actions['instagram-discovery'](
        { method: 'GET', url: '/api/social/instagram-discovery?username=club_caribbean_&limit=1', headers: {} },
        { ...ctx, healthLookup: HEALTH_LOOKUP }, capture)
      return { status, body }
    })
    return undefined
  },

  async 'sweep-submit'(req, ctx, res) {
    await handleSweepSubmit(req, res, {
      bearerToken: bearer(req),
      serviceKey: ctx.env.SUPABASE_SERVICE_ROLE_KEY || '',
      env: ctx.env,
      fetchImpl: ctx.fetch,
      r2: ctx.r2 || null,
    })
    return undefined
  },

  async 'sweep-sources'(req, ctx, res) {
    await handleSweepSources(req, res, {
      bearerToken: bearer(req),
      serviceKey: ctx.env.SUPABASE_SERVICE_ROLE_KEY || '',
      env: ctx.env,
      fetchImpl: ctx.fetch,
    })
    return undefined
  },

  async 'report-event'(req, ctx, res) {
    await handleReportEvent(req, res, {
      bearerToken: bearer(req),
      serviceKey: ctx.env.SUPABASE_SERVICE_ROLE_KEY || '',
      env: ctx.env,
      fetchImpl: ctx.fetch,
    })
    return undefined
  },

  async 'sweep-admin'(req, ctx, res) {
    await handleSweepAdmin(req, res, {
      bearerToken: bearer(req),
      serviceKey: ctx.env.SUPABASE_SERVICE_ROLE_KEY || '',
      fetchImpl: ctx.fetch,
    })
    return undefined
  },

  // Admin-only, read-only flags for /admin/social. Never returns tokens or ciphertext.
  async 'instagram-discovery-status'(req, ctx, res) {
    res?.setHeader('Cache-Control', 'no-store')
    if (req.method !== 'GET') throw new ApiError(405, 'method', 'GET only')
    const { rpc } = await requireAdmin(req, ctx)
    const list = await rpc('social_post_target_list')
    const ids = new Set((Array.isArray(list) ? list : []).filter(t => t.platform === 'instagram' && t.status !== 'revoked').map(t => t.id))
    if (!ids.size) return { connections: [] }
    const jwt = bearer(req)
    const r = await ctx.fetch(`${SUPABASE_URL}/rest/v1/social_connections?select=id,scopes&platform=eq.instagram&status=neq.revoked`, {
      headers: { apikey: ANON_KEY, Authorization: `Bearer ${jwt}` },
    })
    if (!r.ok) throw new ApiError(502, 'db_error', 'Could not read Instagram lookup permissions')
    const data = await r.json()
    const rows = (Array.isArray(data) ? data : []).filter(row => ids.has(row.id))
    const svc = needSvc(ctx)
    const connections = await Promise.all(rows.map(async row => {
      const granted = Array.isArray(row.scopes) ? row.scopes.map(String) : []
      const conn = await svc('social_connection_token', { p_connection_id: row.id })
      let problem = null
      try {
        if (!conn?.token_ciphertext) throw new Error('no token')
        problem = discoveryCredentials({ source: 'connection', token_ciphertext: conn.token_ciphertext, token_kind: conn.token_kind, scopes: granted },
          { meta: ctx.meta, tokenKey: ctx.tokenKey, openConnectionTokens, now: ctx.now() }).problem
      } catch {
        problem = { missing: [], message: DISCOVERY_RECONNECT_MESSAGE }
      }
      return { id: row.id, ready: !problem, granted_scopes: granted,
               missing_scopes: DISCOVERY_SCOPES.filter(s => !granted.includes(s)), message: problem?.message || null }
    }))
    const cfg = importEnv(ctx.env)
    return { connections, meta_app_id: cfg.appId || null }
  },

  async 'meta-status'(req, ctx) {
    if (req.method !== 'GET') throw new ApiError(405, 'method', 'GET only')
    const { rpc } = await requireAdmin(req, ctx)
    const s = await metaStatus(ctx.env, { fetch: ctx.fetch })
    // Posting targets picked at /admin/social (no tokens). null = migration 20261231200000 not applied yet.
    const targets = await rpc('social_post_target_list').catch(() => null)
    const picked = Array.isArray(targets) ? targets.filter(t => t.enabled) : []
    return { ...s, r2: { configured: !!ctx.r2 },
             posting: { source: picked.length ? 'connections' : s.configured ? 'env' : s.dry_run ? 'dry' : 'none',
                        targets: Array.isArray(targets) ? targets : null, ready: picked.filter(t => t.can_post).length,
                        needs_reconnect: picked.filter(t => !t.can_post).length } }
  },

  async caption(req, ctx) {
    if (req.method !== 'POST') throw new ApiError(405, 'method', 'POST only')
    const { rpc } = await requireAdmin(req, ctx)
    const b = await readJson(req); if (!b) throw new ApiError(400, 'validation', 'JSON body required')
    const cards = await rpc('social_event_cards', { p_event_ids: ids(b.event_ids) })
    const tagged = await attachSocialHandles(Array.isArray(cards) ? cards : [], ctx, SUPABASE_URL)
    const caption = withMentions(buildCaption(cards, { includeHashtags: !!b.include_hashtags, origin: ctx.origin }), handlesForCards(tagged), { maxLen: IG_CAPTION_MAX }).caption
    return { caption, length: caption.length, instagram_ok: !captionProblem(caption, 'instagram') }
  },

  async preview(req, ctx) {
    if (req.method !== 'POST') throw new ApiError(405, 'method', 'POST only')
    const { rpc } = await requireAdmin(req, ctx)
    const b = await readJson(req); if (!b) throw new ApiError(400, 'validation', 'JSON body required')
    const sizes = b.sizes == null ? ['feed', 'story'] : b.sizes
    if (!Array.isArray(sizes) || !sizes.length || !sizes.every(s => SIZES[s])) throw new ApiError(400, 'validation', 'sizes is a list of feed / story')
    if (!ctx.r2) throw new ApiError(500, 'not_configured', 'R2 is not configured (R2_* env)')
    const cards = await rpc('social_event_cards', { p_event_ids: ids(b.event_ids) })
    const slides = []
    for (const c of cards) {
      const s = { event_id: c.id }
      for (const size of sizes) {
        try { const r = await ensureSlide(c, size, { r2: ctx.r2, fetch: ctx.fetch, env: ctx.env }); s[size] = { url: r.url, width: r.width, height: r.height } }
        catch (e) { s[size] = { error: String(e?.message || e).slice(0, 200) } }
      }
      slides.push(s)
    }
    return { slides }
  },

  async slide(req, ctx, res) {
    if (req.method !== 'GET') throw new ApiError(405, 'method', 'GET only')
    const { rpc } = await requireAdmin(req, ctx)
    const q = new URL(req.url, 'http://local').searchParams
    const id = q.get('event_id') || ''; const size = q.get('size') || 'feed'
    if (!UUID.test(id) || !SIZES[size]) throw new ApiError(400, 'validation', 'event_id (uuid) and size feed|story')
    if (!ctx.r2) throw new ApiError(500, 'not_configured', 'R2 is not configured (R2_* env)')
    const [card] = await rpc('social_event_cards', { p_event_ids: [id] })
    if (!card) throw new ApiError(404, 'not_found', 'no such event')
    const r = await ensureSlide(card, size, { r2: ctx.r2, fetch: ctx.fetch, env: ctx.env })
    res.statusCode = 302; res.setHeader('location', r.url); res.setHeader('cache-control', 'private, max-age=300'); res.end()
    return undefined
  },


  // Placement for a set: { set_id, placement: feed | stories | both }. Stored in the set's filter jsonb (no schema change).
  async placement(req, ctx) {
    if (req.method !== 'POST' && req.method !== 'GET') throw new ApiError(405, 'method', 'GET or POST only')
    await requireAdmin(req, ctx)
    const store = storyStore(ctx)
    if (req.method === 'GET') {
      const id = new URL(req.url, 'http://local').searchParams.get('set_id')
      if (!UUID.test(String(id || ''))) throw new ApiError(400, 'validation', 'set_id required')
      const s = await store.getSet(id)
      if (!s) throw new ApiError(404, 'not_found', 'no such set')
      return { set_id: id, placement: placementOf(s.filter), stories: storySummary(s.filter) }
    }
    const b = await readJson(req); if (!b) throw new ApiError(400, 'validation', 'JSON body required')
    if (!UUID.test(String(b.set_id || ''))) throw new ApiError(400, 'validation', 'set_id required')
    if (!PLACEMENTS.includes(b.placement)) throw new ApiError(400, 'validation', 'placement is feed, stories or both')
    const r = await updateFilter(store, b.set_id, (filter) => withPlacement(filter, b.placement))
    if (r.missing) throw new ApiError(404, 'not_found', 'no such set')
    return { set_id: b.set_id, placement: b.placement }
  },

  // Post as stories: { set_id, platforms? }. Posts each slide as a story, in order, and never posts or reposts the feed.
  // Works on a set that already went out to the feed (e.g. today's posted roundup).
  async stories(req, ctx) {
    if (req.method !== 'POST') throw new ApiError(405, 'method', 'POST only')
    await requireAdmin(req, ctx)
    const b = await readJson(req); if (!b) throw new ApiError(400, 'validation', 'JSON body required')
    if (!UUID.test(String(b.set_id || ''))) throw new ApiError(400, 'validation', 'set_id required')
    const pls = platformsOf(b.platforms)
    const store = storyStore(ctx)
    const s = await store.getSet(b.set_id)
    if (!s) throw new ApiError(404, 'not_found', 'no such set')
    if (s.kind === 'roundup' && !s.approved_at) throw new ApiError(409, 'not_ready', 'approve the roundup first')
    const r = await postStoriesForSet(b.set_id, pls, ctx, { deadline: ctx.now() + BUDGET_MS })
    return { set_id: b.set_id, placement: r.placement, stories: r.stories, results: r.results, ...(ctx.meta.dryRun ? { dry_run: true } : {}) }
  },

  async post(req, ctx) {
    if (req.method !== 'POST') throw new ApiError(405, 'method', 'POST only')
    const { user, rpc } = await requireAdmin(req, ctx)
    const b = await readJson(req); if (!b) throw new ApiError(400, 'validation', 'JSON body required')
    if (!UUID.test(String(b.set_id || ''))) throw new ApiError(400, 'validation', 'set_id required')
    const svc = needSvc(ctx)
    // Claims (or refuses with conflict) inside one DB transaction with the set row locked: Graph is only called for rows
    // this request now owns.
    const want = platformsOf(b.platforms)
    const { placement } = await placementFor(ctx, b.set_id)
    const deadline = ctx.now() + BUDGET_MS
    const posts = []
    let begun = null
    let stories = null
    if (placement === 'stories') {
      // Stories only: the feed is never posted. The rows social_roundup_approve / social_schedule made for the feed are claimed
      // and closed without a feed post, so the scheduler does not post them later.
      begun = await claimForStoriesOnly(svc, b.set_id, want, user.id, ctx)
      for (const p of begun.posts || []) posts.push(await finishStoriesOnlyRow(p, b.set_id, ctx, { deadline }))
    } else {
      begun = await svc('social_post_begin', { p_set_id: b.set_id, p_platforms: want, p_actor: user.id })
      for (const p of begun.posts || []) posts.push(await publishOne({ post: p, set: begun.set, events: begun.events }, ctx, { deadline }))
    }
    if (placement === 'both' || placement === 'stories') {
      const pls = [...new Set((begun.posts || []).map(p => p.platform))]
      stories = await postStoriesForSet(b.set_id, pls.length ? pls : want, ctx, { deadline }).catch(e => ({ error: String(e?.message || e).slice(0, 300) }))
    }
    const status = await rpc('social_post_status', { p_set_id: b.set_id }).catch(() => null)
    const rawPosts = status?.posts ?? posts
    return { set_id: b.set_id, set_status: status?.set_status ?? null, placement, posts: Array.isArray(rawPosts) ? rawPosts.map(decoratePost) : rawPosts, results: posts,
      ...(stories ? { stories: stories.stories || [], story_results: stories.results || [], ...(stories.error ? { story_error: stories.error } : {}) } : {}),
      ...(ctx.meta.dryRun ? { dry_run: true } : {}) }
  },

  async status(req, ctx) {
    if (req.method !== 'GET') throw new ApiError(405, 'method', 'GET only')
    const { rpc } = await requireAdmin(req, ctx)
    const q = new URL(req.url, 'http://local').searchParams
    const setId = q.get('set_id'), postId = q.get('post_id')
    if (!(setId && UUID.test(setId)) && !(postId && UUID.test(postId))) throw new ApiError(400, 'validation', 'set_id or post_id required')
    const st = await rpc('social_post_status', { p_set_id: setId && UUID.test(setId) ? setId : null, p_post_id: postId && UUID.test(postId) ? postId : null })
    const out = st && Array.isArray(st.posts) ? { ...st, posts: st.posts.map(decoratePost) } : st
    if (out?.set_id && ctx.svc) {
      const s = await storyStore(ctx).getSet(out.set_id).catch(() => null)
      if (s) return { ...out, placement: placementOf(s.filter), stories: storySummary(s.filter) }
    }
    return out
  },

  // Admin e-mail alerts for scheduled posts. See supabase/deploy/resend-admin-notify/README.md. Safe to call by anyone: no input, no
  // choice of content or recipient, and a row is sent once.
  async notify(req, ctx) {
    if (req.method !== 'GET' && req.method !== 'POST') throw new ApiError(405, 'method', 'GET or POST only')
    const out = await drainSocialNotify({ svc: ctx.svc, env: ctx.env, fetch: ctx.fetch, origin: ctx.origin, log: ctx.log })
    return out
  },

  // Daily owner report (events added, site funnel, tickets). Cron: GET with Bearer CRON_SECRET, daily 14:00 UTC = 9 AM Detroit.
  // Test: POST ?test_email=1 with Bearer IG_DISCOVERY_SECRET.
  async 'daily-report'(req, ctx, res) {
    await handleDailyReport(req, ctx, res)
    return undefined
  },

  // Custom posts (uploaded images / video + caption). Admin only. They are social_sets rows marked filter._he_custom and
  // are posted only when the signed-in admin presses Post, through the same /api/social/post path as every other set.
  async 'custom-list'(req, ctx) {
    await requireAdmin(req, ctx)
    return { sets: await listCustom({ ...ctx, supabaseUrl: SUPABASE_URL }) }
  },

  async 'custom-create'(req, ctx) {
    if (req.method !== 'POST') throw new ApiError(405, 'method', 'POST only')
    const { user } = await requireAdmin(req, ctx)
    const b = await readJson(req); if (!b) throw new ApiError(400, 'validation', 'JSON body required')
    const c = { ...ctx, supabaseUrl: SUPABASE_URL, svc: needSvc(ctx) }
    let id
    try { id = await createCustom(c, b, user.id) } catch (e) { throw new ApiError(e.status || 500, e.code || 'error', e.message) }
    if (b.placement && PLACEMENTS.includes(b.placement)) {
      await updateFilter(storyStore(ctx), id, (filter) => withPlacement(filter, b.placement))
    }
    const sets = await listCustom(c)
    return { id, set: sets.find(x => x.id === id) || null }
  },

  async 'custom-update'(req, ctx) {
    if (req.method !== 'POST') throw new ApiError(405, 'method', 'POST only')
    await requireAdmin(req, ctx)
    const b = await readJson(req); if (!b) throw new ApiError(400, 'validation', 'JSON body required')
    if (!UUID.test(String(b.id || ''))) throw new ApiError(400, 'validation', 'id required')
    const c = { ...ctx, supabaseUrl: SUPABASE_URL, svc: needSvc(ctx) }
    try { await updateCustom(c, b.id, b) } catch (e) { throw new ApiError(e.status || 500, e.code || 'error', e.message) }
    if (b.placement && PLACEMENTS.includes(b.placement)) {
      await updateFilter(storyStore(ctx), b.id, (filter) => withPlacement(filter, b.placement))
    }
    const sets = await listCustom(c)
    return { id: b.id, set: sets.find(x => x.id === b.id) || null }
  },

  async tick(req, ctx) {
    const secret = ctx.env.CRON_SECRET
    const auth = req.headers?.authorization || ''
    if (!secret || !safeEqual(auth, `Bearer ${secret}`)) throw new ApiError(401, 'unauthorized', 'unauthorized')
    const svc = needSvc(ctx)
    const deadline = ctx.now() + BUDGET_MS
    const stuck = await svc('social_posts_mark_stuck', { p_minutes: 15 })
    const roundup = await svc('social_roundup_ensure', {})
    const claimed = await svc('social_posts_claim_due', { p_limit: 2 })
    const results = []
    for (const c of claimed || []) results.push(await publishClaimed(c, ctx, { fromTick: true, deadline }))
    // Continue story slides a previous run could not finish in its time budget (never starts stories for a set still scheduled).
    const resumed = await resumeStories(ctx, deadline).catch(e => ({ error: String(e?.message || e).slice(0, 200) }))
    // Backstop for the admin e-mail alerts (a poke from the database can be lost). Never affects the tick's own result.
    const notify = ctx.now() > deadline - 15000 ? { skipped: 'out_of_time' }
      : await drainSocialNotify({ svc, env: ctx.env, fetch: ctx.fetch, origin: ctx.origin, log: ctx.log, limit: 2 }).catch(() => ({ skipped: 'error' }))
    return {
      ...(notify.skipped === 'no_resend_key' || notify.skipped === 'rpc_unavailable' ? {} : { notify }),
      roundup: roundup?.roundup ?? null, stuck, claimed: (claimed || []).length,
      stories: resumed,
      posted: results.filter(r => r.status === 'posted').length, failed: results.filter(r => r.status === 'failed').length,
      requeued: results.filter(r => r.status === 'scheduled').length, ...(ctx.meta.dryRun ? { dry_run: true } : {}),
    }
  },
}

export default async function handler(req, res, deps = {}) {
  const action = String(req.query?.action || new URL(req.url || '/', 'http://local').pathname.split('/').filter(Boolean).pop() || '')
  const fn = Object.hasOwn(actions, action) ? actions[action] : null
  if (!fn) return sendJson(res, 404, { error: 'not_found', message: 'unknown action' })
  const ctx = ctxFor(deps)
  try {
    const out = await fn(req, ctx, res)
    if (out !== undefined) return sendJson(res, 200, out)
  } catch (e) {
    if (e instanceof ApiError) return sendJson(res, e.status, { error: e.code, message: e.message })
    ctx.log({ action, error: redact(String(e?.message || e), ctx.meta.token).slice(0, 300) })
    return sendJson(res, 500, { error: 'server_error', message: 'Something went wrong' })
  }
}
