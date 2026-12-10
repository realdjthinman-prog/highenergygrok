import assert from 'node:assert'
import { postingState } from './adminSharePosting.js'

const t = (o) => ({ enabled: true, can_post: true, ...o })
assert.equal(postingState(null).ok, false)
assert.equal(postingState({ mock: true }).ok, true)

// Site-login connections (PR #99): ready accounts, named
let s = postingState({ configured: false, posting: { source: 'connections', ready: 2, needs_reconnect: 0, targets: [
  t({ platform: 'facebook_page', display_name: 'High Energy Entertainment' }), t({ platform: 'instagram', username: 'realdjthinman', display_name: 'x' }), t({ platform: 'facebook_page', display_name: 'Off', enabled: false })] } })
assert.equal(s.ok, true); assert.equal(s.tone, 'ok'); assert.equal(s.fbName, 'High Energy Entertainment'); assert.equal(s.igName, '@realdjthinman')

// A picked account that needs posting permission
s = postingState({ posting: { source: 'connections', ready: 0, needs_reconnect: 1, targets: [t({ platform: 'facebook_page', display_name: 'P', can_post: false })] } })
assert.equal(s.ok, false); assert.equal(s.text, 'reconnect'); assert.equal(s.needsReconnect, 1)
s = postingState({ posting: { source: 'connections', ready: 1, needs_reconnect: 1, targets: [t({ platform: 'facebook_page', display_name: 'P' }), t({ platform: 'instagram', username: 'u', can_post: false })] } })
assert.equal(s.ok, true); assert.equal(s.tone, 'warn'); assert.equal(s.igName, '')

// Legacy env fallback, dry run, nothing
s = postingState({ configured: true, token: { valid: true }, page: { name: 'Pg' }, instagram: { username: 'ig' }, posting: { source: 'env', targets: null, ready: 0, needs_reconnect: 0 } })
assert.equal(s.ok, true); assert.equal(s.fbName, 'Pg'); assert.equal(s.igName, '@ig')
assert.equal(postingState({ configured: true, token: { valid: false }, posting: { source: 'env' } }).ok, false)
assert.equal(postingState({ dry_run: true, posting: { source: 'dry' } }).ok, true)
assert.equal(postingState({ configured: false, posting: { source: 'none', targets: [] } }).ok, false)
assert.equal(postingState({ configured: false }).ok, false) // older server without `posting`
console.log('adminSharePosting ok')
