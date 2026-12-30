import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import {
  buildTikTokAuthorizeUrl,
  exchangeTikTokOAuthCode,
  refreshTikTokAccessToken,
  validateTikTokPostSettings,
  publishTikTokPost,
  verifyTikTokWebhookSignature,
  needsTokenRefresh,
} from './tiktok.js'
import { promoterSocialEnv } from './promoterSocial.js'

const cfg = promoterSocialEnv({
  PROMOTER_SOCIAL_ENABLED: '1',
  TOKEN_ENCRYPTION_KEY: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
  TIKTOK_CLIENT_KEY: 'tt_key',
  TIKTOK_CLIENT_SECRET: 'tt_sec',
})

// 1. Authorize URL has PKCE S256 & scopes
{
  const u = new URL(buildTikTokAuthorizeUrl(cfg, { state: 's1', codeChallenge: 'chal1' }))
  assert.equal(u.searchParams.get('client_key'), 'tt_key')
  assert.equal(u.searchParams.get('code_challenge'), 'chal1')
  assert.equal(u.searchParams.get('code_challenge_method'), 'S256')
  assert.ok(u.searchParams.get('scope').includes('video.publish'))
}

// 2. Token exchange + refresh
{
  const fakeFetch = async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      access_token: 'tt_acc',
      refresh_token: 'tt_ref',
      open_id: 'open_1',
      scope: 'user.info.basic,video.publish',
      expires_in: 86400,
      refresh_expires_in: 31536000,
    }),
  })
  const tok = await exchangeTikTokOAuthCode(cfg, { code: 'c1', codeVerifier: 'v1' }, fakeFetch)
  assert.equal(tok.open_id, 'open_1')
  assert.equal(tok.refresh_token, 'tt_ref')

  const ref = await refreshTikTokAccessToken(cfg, 'tt_ref', fakeFetch)
  assert.equal(ref.access_token, 'tt_acc')
}

// 3. Audit-required UX validation rules
{
  const creatorInfo = {
    privacy_level_options: ['PUBLIC_TO_EVERYONE', 'MUTUAL_FOLLOW_FRIENDS', 'SELF_ONLY'],
    comment_disabled: false,
    duet_disabled: true,
    stitch_disabled: false,
  }
  // Missing privacy_level (no default allowed)
  assert.throws(() => validateTikTokPostSettings({ privacy_level: '', consent_accepted: true }, creatorInfo, 'video'), /privacy level/)
  // Commercial content on without brand_organic or brand_content
  assert.throws(() => validateTikTokPostSettings({
    privacy_level: 'PUBLIC_TO_EVERYONE',
    commercial_content: true,
    brand_organic: false,
    brand_content: false,
    consent_accepted: true,
  }, creatorInfo, 'video'), /Your Brand, Branded Content/)
  // Branded content cannot be SELF_ONLY
  assert.throws(() => validateTikTokPostSettings({
    privacy_level: 'SELF_ONLY',
    commercial_content: true,
    brand_content: true,
    consent_accepted: true,
  }, creatorInfo, 'video'), /Branded Content visibility cannot be set to private/)
  // Consent required
  assert.throws(() => validateTikTokPostSettings({
    privacy_level: 'PUBLIC_TO_EVERYONE',
    consent_accepted: false,
  }, creatorInfo, 'video'), /Music Usage Confirmation/)

  // Valid settings: duet forced false because creatorInfo.duet_disabled === true
  const valid = validateTikTokPostSettings({
    privacy_level: 'PUBLIC_TO_EVERYONE',
    allow_comment: true,
    allow_duet: true,
    allow_stitch: false,
    commercial_content: true,
    brand_organic: true,
    brand_content: false,
    consent_accepted: true,
  }, creatorInfo, 'video')
  assert.equal(valid.allow_comment, true)
  assert.equal(valid.allow_duet, false)
  assert.equal(valid.brand_organic, true)
}

// 4. Dry-run publish + webhook signature + refresh window
{
  const creatorInfo = { privacy_level_options: ['PUBLIC_TO_EVERYONE'], comment_disabled: false, duet_disabled: false, stitch_disabled: false }
  const out = await publishTikTokPost({
    accessToken: 'tok',
    mediaKind: 'video',
    mediaUrl: 'https://highenergy.app/flyer.mp4',
    caption: 'NYE Party',
    settings: { privacy_level: 'PUBLIC_TO_EVERYONE', consent_accepted: true },
    creatorInfo,
    dryRun: true,
  })
  assert.equal(out.dry_run, true)
  assert.equal(out.status, 'posted')

  const raw = JSON.stringify({ event: 'authorization.removed', user_openid: 'o1' })
  const ts = '1700000000'
  const sig = createHmac('sha256', 'wh_sec').update(`${ts}.${raw}`).digest('hex')
  assert.equal(verifyTikTokWebhookSignature(raw, `t=${ts},s=${sig}`, 'wh_sec'), true)
  assert.equal(verifyTikTokWebhookSignature(raw, `t=${ts},s=deadbeef`, 'wh_sec'), false)

  assert.equal(needsTokenRefresh(new Date(Date.now() + 60_000).toISOString()), true)
  assert.equal(needsTokenRefresh(new Date(Date.now() + 3600_000).toISOString()), false)
}

console.log('tiktok.test.mjs ok')
