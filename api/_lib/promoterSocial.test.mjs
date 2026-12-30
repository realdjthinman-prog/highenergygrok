import assert from 'node:assert/strict'
import { createHash, createHmac, randomBytes } from 'node:crypto'
import {
  promoterSocialEnv,
  isPromoterAllowed,
  sealToken,
  openToken,
  generatePkce,
  signOAuthState,
  verifyOAuthState,
  buildOAuthCookie,
  readOAuthCookie,
  buildMetaAuthorizeUrl,
  exchangeMetaOAuthCode,
  parseMetaSignedRequest,
  buildPromoterEventCaption,
  buildEventMediaOptions,
  META_PROMOTER_SCOPES,
} from './promoterSocial.js'
import { createGraph } from './meta.js'

const KEY_HEX = randomBytes(32).toString('hex')
const KEY_BUF = Buffer.from(KEY_HEX, 'hex')

// 1. Feature flag + allow-list
{
  const offCfg = promoterSocialEnv({ PROMOTER_SOCIAL_ENABLED: '0', PROMOTER_SOCIAL_ALLOWLIST: '*' })
  assert.equal(isPromoterAllowed(offCfg, { id: 'u1', email: 'a@b.com', is_admin: true }), false)

  const listCfg = promoterSocialEnv({
    PROMOTER_SOCIAL_ENABLED: '1',
    PROMOTER_SOCIAL_ALLOWLIST: 'uuid-1, Promo@Example.com',
    TOKEN_ENCRYPTION_KEY: KEY_HEX,
    META_IMPORT_APP_ID: 'app1',
    META_IMPORT_APP_SECRET: 'sec1',
    TIKTOK_CLIENT_KEY: 'tk1',
    TIKTOK_CLIENT_SECRET: 'tsec1',
  })
  assert.equal(listCfg.meta.configured, true)
  assert.equal(listCfg.tiktok.configured, true)
  assert.equal(isPromoterAllowed(listCfg, { id: 'uuid-1', email: 'x@y.com', is_admin: false }), true)
  assert.equal(isPromoterAllowed(listCfg, { id: 'uuid-2', email: 'promo@example.com', is_admin: false }), true)
  assert.equal(isPromoterAllowed(listCfg, { id: 'uuid-3', email: 'other@example.com', is_admin: false }), false)
  assert.equal(isPromoterAllowed(listCfg, { id: 'uuid-4', email: 'admin@example.com', is_admin: true }), false, 'admins are not auto-allowed')

  const allCfg = promoterSocialEnv({ PROMOTER_SOCIAL_ENABLED: 'true', PROMOTER_SOCIAL_ALLOWLIST: '*' })
  assert.equal(isPromoterAllowed(allCfg, { id: 'anyone', email: 'x@y.com', is_admin: false }), true)
}

// 2. AES-256-GCM token encryption
{
  const secret = 'EAAG_super_secret_page_token_123456'
  const sealed = sealToken(secret, KEY_BUF)
  assert.ok(sealed.startsWith('v1.'))
  assert.ok(!sealed.includes(secret))
  assert.equal(openToken(sealed, KEY_BUF), secret)
  assert.throws(() => openToken(sealed, randomBytes(32)))
  assert.throws(() => openToken(sealed.slice(0, -2) + 'xx', KEY_BUF))
}

// 3. PKCE S256
{
  const pkce = generatePkce()
  assert.equal(pkce.method, 'S256')
  const expected = createHash('sha256').update(pkce.verifier).digest().toString('base64url')
  assert.equal(pkce.challenge, expected)
}

// 4. Signed OAuth state + encrypted HttpOnly cookie
{
  const now = 1_700_000_000_000
  const st = signOAuthState({ u: 'u1', p: 'tiktok', n: 'nonce1', r: '/me/events/e1/share' }, 'state-secret', now)
  const parsed = verifyOAuthState(st, 'state-secret', now + 5000)
  assert.equal(parsed.u, 'u1')
  assert.equal(parsed.p, 'tiktok')
  assert.equal(verifyOAuthState(st, 'wrong-secret', now + 5000), null)
  assert.equal(verifyOAuthState(st, 'state-secret', now + 11 * 60 * 1000), null)

  const setCookie = buildOAuthCookie({ n: 'nonce1', v: 'verifier1' }, KEY_BUF)
  assert.ok(setCookie.includes('HttpOnly'))
  assert.ok(setCookie.includes('Secure'))
  const readBack = readOAuthCookie(setCookie.split(';')[0], KEY_BUF)
  assert.deepEqual(readBack, { n: 'nonce1', v: 'verifier1' })
}

// 5. Meta authorize URL + code exchange
{
  const cfg = promoterSocialEnv({
    PROMOTER_SOCIAL_ENABLED: '1',
    TOKEN_ENCRYPTION_KEY: KEY_HEX,
    META_IMPORT_APP_ID: '12345',
    META_IMPORT_APP_SECRET: 'meta_sec',
  })
  const authUrl = new URL(buildMetaAuthorizeUrl(cfg, 'st1'))
  assert.equal(authUrl.searchParams.get('client_id'), '12345')
  assert.equal(authUrl.searchParams.get('scope'), META_PROMOTER_SCOPES.join(','))
  assert.equal(authUrl.searchParams.get('auth_type'), 'rerequest')

  const calls = []
  const fakeFetch = async (url) => {
    calls.push(url)
    if (url.includes('/oauth/access_token') && url.includes('code=')) {
      return { ok: true, status: 200, json: async () => ({ access_token: 'short_tok' }) }
    }
    if (url.includes('fb_exchange_token')) {
      return { ok: true, status: 200, json: async () => ({ access_token: 'long_user_tok', expires_in: 5184000 }) }
    }
    if (url.includes('/me?')) {
      return { ok: true, status: 200, json: async () => ({ id: 'meta_u1', name: 'Thinman', permissions: { data: [{ permission: 'pages_manage_posts', status: 'granted' }] } }) }
    }
    if (url.includes('/me/accounts')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          data: [{
            id: 'page_1',
            name: 'High Energy',
            access_token: 'page_tok_1',
            instagram_business_account: { id: 'ig_1', username: 'realdjthinman', name: 'DJ Thinman' },
          }],
        }),
      }
    }
    throw new Error('unexpected url ' + url)
  }
  const ex = await exchangeMetaOAuthCode(cfg, 'code123', fakeFetch)
  assert.equal(ex.metaUserId, 'meta_u1')
  assert.equal(ex.accounts.length, 2)
  assert.equal(ex.accounts[0].platform, 'facebook_page')
  assert.equal(ex.accounts[1].platform, 'instagram')
  assert.equal(ex.accounts[1].username, 'realdjthinman')
}

// 6. Meta signed_request parsing
{
  const payload = Buffer.from(JSON.stringify({ algorithm: 'HMAC-SHA256', user_id: 'meta_99', issued_at: 123 })).toString('base64url')
  const sig = createHmac('sha256', 'my_secret').update(payload).digest().toString('base64url')
  const parsed = parseMetaSignedRequest(`${sig}.${payload}`, 'my_secret')
  assert.equal(parsed.user_id, 'meta_99')
  assert.equal(parseMetaSignedRequest(`${sig}.${payload}`, 'wrong_secret'), null)
}

// 7. Caption + media options + postFacebookVideo
{
  const ev = {
    id: 'e1',
    title: 'NYE Boss Fi Every Boss',
    venue: 'Club Caribbean',
    city: 'Detroit',
    starts_at: '2026-12-31T21:30:00-05:00',
    slug: 'nye-boss',
    flyer_url: 'https://cdn.highenergy.app/flyer.jpg',
    flyer_media_type: 'video',
    flyer_media_url: 'https://cdn.highenergy.app/flyer.mp4',
  }
  const cap = buildPromoterEventCaption(ev, 'https://highenergy.app')
  assert.ok(cap.includes('NYE Boss Fi Every Boss'))
  assert.ok(cap.includes('https://highenergy.app/nye-boss'))

  const media = buildEventMediaOptions(ev)
  assert.equal(media.length, 2)
  assert.equal(media[0].kind, 'video')
  assert.equal(media[1].kind, 'image')

  const g = createGraph({ token: 'tok', dryRun: true })
  const fbVid = await g.postFacebookVideo({ pageId: 'p1', videoUrl: 'https://cdn.highenergy.app/flyer.mp4', description: 'hi' })
  assert.equal(fbVid.kind, 'video')
  assert.ok(fbVid.external_id.startsWith('dry_'))
}

// 8. Meta credentials come from the Events Import app (or PROMOTER_META_* override), never META_APP_*
{
  const adminOnly = promoterSocialEnv({ PROMOTER_SOCIAL_ENABLED: '1', TOKEN_ENCRYPTION_KEY: KEY_HEX, META_APP_ID: 'admin_app', META_APP_SECRET: 'admin_sec' })
  assert.equal(adminOnly.meta.configured, false, 'admin-posting META_APP_* must not configure promoter posting')
  const imp = promoterSocialEnv({ PROMOTER_SOCIAL_ENABLED: '1', TOKEN_ENCRYPTION_KEY: KEY_HEX, META_APP_ID: 'admin_app', META_APP_SECRET: 'admin_sec', META_IMPORT_APP_ID: 'import_app', META_IMPORT_APP_SECRET: 'import_sec' })
  assert.equal(imp.meta.appId, 'import_app')
  assert.equal(imp.meta.appSecret, 'import_sec')
  assert.equal(imp.meta.configured, true)
  const ovr = promoterSocialEnv({ TOKEN_ENCRYPTION_KEY: KEY_HEX, META_IMPORT_APP_ID: 'import_app', META_IMPORT_APP_SECRET: 'import_sec', PROMOTER_META_APP_ID: 'ovr_app', PROMOTER_META_APP_SECRET: 'ovr_sec' })
  assert.equal(ovr.meta.appId, 'ovr_app')
  assert.equal(new URL(buildMetaAuthorizeUrl(ovr, 's')).searchParams.get('client_id'), 'ovr_app')
  assert.deepEqual([...imp.meta.deletionSecrets].sort(), ['admin_sec', 'import_sec'])

  const mk = (secret, uid) => {
    const payload = Buffer.from(JSON.stringify({ algorithm: 'HMAC-SHA256', user_id: uid })).toString('base64url')
    return createHmac('sha256', secret).update(payload).digest().toString('base64url') + '.' + payload
  }
  assert.equal(parseMetaSignedRequest(mk('import_sec', 'u_imp'), imp.meta.deletionSecrets).user_id, 'u_imp')
  assert.equal(parseMetaSignedRequest(mk('admin_sec', 'u_adm'), imp.meta.deletionSecrets).user_id, 'u_adm')
  assert.equal(parseMetaSignedRequest(mk('other_sec', 'u_x'), imp.meta.deletionSecrets), null)
  assert.equal(parseMetaSignedRequest(mk('import_sec', 'u_imp'), []), null)
}

console.log('promoterSocial.test.mjs ok')
