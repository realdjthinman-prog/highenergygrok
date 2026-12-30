import assert from 'node:assert/strict'
import { postEventPromptEnabled, isEligibleForRecapPrompt, inEmailPromptWindow, recapPromptPath } from './postEventPrompt.js'
import { buildPostEventRecapPromptEmail } from '../../api/_lib/emailTemplates.js'

assert.equal(postEventPromptEnabled({}), false, 'off by default')
assert.equal(postEventPromptEnabled({ POST_EVENT_PROMPT_ENABLED: 'true' }), true)

const now = new Date('2027-01-02T18:00:00Z')
const pastEv = { id: 'ev-1', title: 'NYE Ball', event_date: '2026-12-31', ends_at: '2027-01-01T08:00:00Z', venue: 'Club Caribbean' }
assert.equal(isEligibleForRecapPrompt(pastEv, now), true)
assert.equal(inEmailPromptWindow(pastEv, now), true, '34h after end is inside 12h-72h window')

const cancelled = { ...pastEv, status: 'cancelled' }
assert.equal(isEligibleForRecapPrompt(cancelled, now), false)
assert.equal(recapPromptPath('ev-1'), '/events/ev-1/recap')

const mail = buildPostEventRecapPromptEmail({ ev: pastEv, name: 'Jordan', siteOrigin: 'https://highenergy.app', now })
assert.ok(mail.subject.includes('NYE Ball'))
assert.ok(mail.html.includes('https://highenergy.app/events/ev-1/recap'))
assert.ok(mail.text.includes('https://highenergy.app/events/ev-1/recap'))

console.log('postEventPrompt.test.mjs: all passed')
