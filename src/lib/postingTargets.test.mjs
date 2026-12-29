import assert from 'node:assert/strict'
import { callbackNotice, discoveryLabel, groupTargets, platformLabel, summaryOf, targetState } from './postingTargets.js'

const t = (o) => ({ id: 'x', platform: 'facebook_page', auth_kind: 'facebook_login', status: 'active', has_token: true, can_post: true, enabled: false, missing_scopes: [], display_name: 'Brand', ...o })
assert.equal(targetState(t({})).label, 'Ready')
assert.equal(targetState(t({ enabled: true })).tone, 'ok')
assert.equal(targetState(t({ can_post: false, missing_scopes: ['pages_manage_posts'] })).label, 'Needs posting permission')
assert.match(targetState(t({ can_post: false, missing_scopes: ['pages_manage_posts'] })).hint, /missing pages_manage_posts/)
assert.equal(targetState(t({ status: 'reauth_needed' })).label, 'Reconnect')
assert.equal(targetState(t({ has_token: false })).label, 'Reconnect')
assert.equal(targetState(t({ auth_kind: 'instagram_login', platform: 'instagram' })).label, 'Not for posting')
assert.equal(targetState(null).tone, 'off')
assert.equal(platformLabel('facebook_page'), 'Facebook Page'); assert.equal(platformLabel('instagram'), 'Instagram')
{
  const g = groupTargets([t({}), t({ id: 'i', platform: 'instagram', username: 'brand' })])
  assert.equal(g.facebook.length, 1); assert.equal(g.instagram[0].name, '@brand'); assert.equal(groupTargets(null).facebook.length, 0)
}
assert.deepEqual(summaryOf([t({ enabled: true }), t({ enabled: true, can_post: false }), t({ platform: 'instagram', enabled: true }), t({})]), { posting: 2, blocked: 1, facebook: 1, instagram: 1 })
assert.equal(callbackNotice('?connected=2').tone, 'ok'); assert.match(callbackNotice('?connected=1').text, /1 account\./)
assert.match(callbackNotice('?error=no_pages&missing=pages_manage_posts,<x>').text, /Not granted: pages_manage_posts\.$/)
assert.match(callbackNotice('?error=weird').text, /did not finish/)
assert.equal(callbackNotice(''), null)
assert.equal(discoveryLabel({ ready: false }), 'Reconnect to enable Instagram lookups')
assert.equal(discoveryLabel({ ready: true }), 'Instagram lookups enabled')
assert.equal(discoveryLabel(undefined), '')
console.log('postingTargets: all tests passed')
