import assert from 'node:assert/strict'
import { createHmac, randomBytes } from 'node:crypto'
import handler from '../promoter-social/[action].js'

const KEY_HEX = randomBytes(32).toString('hex')
const USER_ID = '11111111-1111-4111-8111-111111111111'
const EVENT_ID = '22222222-2222-4222-8222-222222222222'
const ACC_FB = '33333333-3333-4333-8333-333333333333'
const ACC_TT = '44444444-4444-4444-8444-444444444444'

function makeRes() {
  const headers = {}
  return {
    statusCode: 200,
    writableEnded: false,
    body: '',
    headers,
    setHeader(k, v) { headers[k.toLowerCase()] = v },
    end(chunk) { if (chunk) this.body += chunk; this.writableEnded = true },
    json() { return JSON.parse(this.body || '{}') },
  }
}

const baseEnv = {
  PROMOTER_SOCIAL_ENABLED: '1',
  PROMOTER_SOCIAL_ALLOWLIST: USER_ID,
  PROMOTER_SOCIAL_DRY_RUN: '1',
  TOKEN_ENCRYPTION_KEY: KEY_HEX,
  META_APP_ID: 'm_app',
  META_APP_SECRET: 'm_sec',
  TIKTOK_CLIENT_KEY: 't_key',
  TIKTOK_CLIENT_SECRET: 't_sec',
  PUBLIC_SITE_ORIGIN: 'https://highenergy.app',
}

// 1. GET status -> allowed for allow-listed user
{
  const req = { method: 'GET', url: '/api/promoter-social/status', query: { action: 'status' }, headers: { authorization: 'Bearer tok' } }
  const res = makeRes()
  const svc = async (fn) => {
    if (fn === 'promoter_social_user_info') return { id: USER_ID, email: 'p@test.com', is_admin: false }
    if (fn === 'promoter_social_list_accounts') return []
    throw new Error('unexpected rpc ' + fn)
  }
  await handler(req, res, { env: baseEnv, svc, userFromToken: async () => ({ id: USER_ID }) })
  assert.equal(res.statusCode, 200)
  assert.equal(res.json().enabled, true)
  assert.equal(res.json().allowed, true)
  assert.equal(res.json().dry_run, true)
}

// 2. POST connect (tiktok) sets HttpOnly cookie & returns TikTok PKCE authorize_url
{
  const req = {
    method: 'POST',
    url: '/api/promoter-social/connect',
    query: { action: 'connect' },
    headers: { authorization: 'Bearer tok' },
    body: { provider: 'tiktok', return_to: `/me/events/${EVENT_ID}/share` },
  }
  const res = makeRes()
  const svc = async (fn) => {
    if (fn === 'promoter_social_user_info') return { id: USER_ID, email: 'p@test.com', is_admin: false }
    throw new Error('unexpected rpc ' + fn)
  }
  await handler(req, res, { env: baseEnv, svc, userFromToken: async () => ({ id: USER_ID }) })
  assert.equal(res.statusCode, 200)
  assert.ok(res.json().authorize_url.includes('https://www.tiktok.com/v2/auth/authorize/'))
  assert.ok(res.headers['set-cookie'].includes('he_ps_oauth='))
  assert.ok(res.headers['set-cookie'].includes('HttpOnly'))
}

// 3. POST post (dry run across Facebook Page + TikTok with audit settings)
{
  const posts = []
  const req = {
    method: 'POST',
    url: '/api/promoter-social/post',
    query: { action: 'post' },
    headers: { authorization: 'Bearer tok' },
    body: {
      event_id: EVENT_ID,
      account_ids: [ACC_FB, ACC_TT],
      caption: 'NYE Party at Club Caribbean',
      media_kind: 'video',
      media_url: 'https://cdn.highenergy.app/nye.mp4',
      tiktok_settings: {
        privacy_level: 'PUBLIC_TO_EVERYONE',
        allow_comment: true,
        allow_duet: false,
        allow_stitch: false,
        commercial_content: false,
        consent_accepted: true,
      },
    },
  }
  const res = makeRes()
  const svc = async (fn, args) => {
    if (fn === 'promoter_social_user_info') return { id: USER_ID, email: 'p@test.com', is_admin: false }
    if (fn === 'promoter_social_get_event_for_user') {
      return {
        id: EVENT_ID,
        title: 'NYE',
        flyer_url: 'https://cdn.highenergy.app/nye.jpg',
        flyer_media_type: 'video',
        flyer_media_url: 'https://cdn.highenergy.app/nye.mp4',
        media: [],
      }
    }
    if (fn === 'promoter_social_get_account_with_tokens') {
      if (args.p_account_id === ACC_FB) {
        return { account: { id: ACC_FB, platform: 'facebook_page', external_account_id: 'pg_1', display_name: 'My Page' }, access_token_enc: 'v1.x.y.z' }
      }
      return { account: { id: ACC_TT, platform: 'tiktok', external_account_id: 'open_1', display_name: 'My TT', username: 'mytt' }, access_token_enc: 'v1.x.y.z' }
    }
    if (fn === 'promoter_social_create_post') {
      const row = { id: 'p_' + (posts.length + 1), platform: args.p_platform, status: 'posting', dry_run: args.p_dry_run }
      posts.push(row)
      return row
    }
    if (fn === 'promoter_social_finish_post') {
      const row = posts.find(p => p.id === args.p_post_id)
      Object.assign(row, { status: args.p_status, external_post_id: args.p_external_post_id, error_code: args.p_error_code })
      return row
    }
    if (fn === 'promoter_social_list_event_posts') return posts
    throw new Error('unexpected rpc ' + fn)
  }
  await handler(req, res, { env: baseEnv, svc, userFromToken: async () => ({ id: USER_ID }), log: () => {} })
  assert.equal(res.statusCode, 200)
  assert.equal(res.json().results.length, 2)
  assert.equal(res.json().results[0].status, 'posted')
  assert.equal(res.json().results[1].status, 'posted')
}

// 4. Meta data-deletion GET 200 check + POST signed_request
{
  const getReq = { method: 'GET', url: '/api/promoter-social/meta-data-deletion', query: { action: 'meta-data-deletion' }, headers: {} }
  const getRes = makeRes()
  await handler(getReq, getRes, { env: baseEnv, log: () => {} })
  assert.equal(getRes.statusCode, 200)

  const payload = Buffer.from(JSON.stringify({ algorithm: 'HMAC-SHA256', user_id: 'meta_u7' })).toString('base64url')
  const sig = createHmac('sha256', 'm_sec').update(payload).digest().toString('base64url')
  const postReq = {
    method: 'POST',
    url: '/api/promoter-social/meta-data-deletion',
    query: { action: 'meta-data-deletion' },
    headers: {},
    body: { signed_request: `${sig}.${payload}` },
  }
  const postRes = makeRes()
  const svc = async (fn, args) => {
    assert.equal(fn, 'promoter_social_delete_provider_user')
    assert.equal(args.p_provider, 'meta')
    assert.equal(args.p_provider_user_id, 'meta_u7')
    return { accounts_deleted: 2, confirmation_code: args.p_code }
  }
  await handler(postReq, postRes, { env: baseEnv, svc, log: () => {} })
  assert.equal(postRes.statusCode, 200)
  assert.ok(postRes.json().url.includes('/api/promoter-social/deletion-status?code='))
  assert.ok(postRes.json().confirmation_code)
}

console.log('promoterSocialAction.test.mjs ok')
