import assert from 'node:assert/strict'
import { defaultTikTokSettings, validateTikTokForm, tiktokDisclosureLabel } from './promoterSocialApi.js'

const def = defaultTikTokSettings()
assert.equal(def.privacy_level, '')
assert.equal(def.allow_comment, false)
assert.equal(def.allow_duet, false)
assert.equal(def.allow_stitch, false)
assert.equal(def.commercial_content, false)
assert.equal(def.consent_accepted, false)

const info = { privacy_level_options: ['PUBLIC_TO_EVERYONE', 'SELF_ONLY'] }
assert.ok(validateTikTokForm(def, info).length >= 2)
assert.equal(validateTikTokForm({ ...def, privacy_level: 'PUBLIC_TO_EVERYONE', consent_accepted: true }, info).length, 0)
assert.ok(validateTikTokForm({ ...def, privacy_level: 'SELF_ONLY', commercial_content: true, brand_content: true, consent_accepted: true }, info).length > 0)

assert.equal(tiktokDisclosureLabel({ commercial_content: true, brand_organic: true, brand_content: false }), 'Your post will be labeled as "Promotional content".')
assert.equal(tiktokDisclosureLabel({ commercial_content: true, brand_organic: false, brand_content: true }), 'Your post will be labeled as "Paid partnership".')

console.log('promoterSocialApi.test.mjs ok')
