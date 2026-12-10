import assert from 'node:assert/strict'
import { pushState, urlBase64ToUint8Array, subscriptionArgs, vapidPublicKey, DEFAULT_VAPID_PUBLIC_KEY, alertsNotReady, settingsLine } from './pushSupport.js'

const full = { hasServiceWorker: true, hasPushManager: true, hasNotification: true, isIOS: false, standalone: false, permission: 'default' }
assert.equal(pushState(full), 'available')
assert.equal(pushState({ ...full, permission: 'denied' }), 'denied')
assert.equal(pushState({ ...full, hasPushManager: false }), 'unsupported')
assert.equal(pushState({ ...full, isIOS: true }), 'ios-install', 'iOS Safari tab: install first')
assert.equal(pushState({ ...full, isIOS: true, standalone: true }), 'available', 'iOS Home Screen app')
assert.equal(pushState({ ...full, isIOS: true, standalone: true, hasPushManager: false }), 'unsupported', 'iOS < 16.4')
assert.equal(pushState(), 'unsupported')

const key = urlBase64ToUint8Array(DEFAULT_VAPID_PUBLIC_KEY)
assert.equal(key.length, 65, 'uncompressed P-256 point')
assert.equal(key[0], 4)
assert.equal(vapidPublicKey({}), DEFAULT_VAPID_PUBLIC_KEY)
assert.equal(vapidPublicKey({ VITE_VAPID_PUBLIC_KEY: ' abc ' }), 'abc')

const json = { endpoint: 'https://fcm.googleapis.com/fcm/send/x', keys: { p256dh: 'B'.repeat(87), auth: 'a'.repeat(22) } }
assert.deepEqual(subscriptionArgs(json, 'UA'), { p_endpoint: json.endpoint, p_p256dh: 'B'.repeat(87), p_auth: 'a'.repeat(22), p_user_agent: 'UA' })
assert.equal(subscriptionArgs({ ...json, endpoint: 'http://x' }), null)
assert.equal(subscriptionArgs({ endpoint: json.endpoint, keys: {} }), null)
assert.equal(subscriptionArgs(null), null)

assert.equal(alertsNotReady({ code: 'PGRST202', message: 'Could not find the function public.get_notification_settings' }), true)
assert.equal(alertsNotReady({ code: '42501', message: 'permission denied' }), false)
assert.equal(alertsNotReady(null), false)

assert.equal(settingsLine({ email_alerts: true, push_alerts: true }), 'Alerts on: email and phone')
assert.equal(settingsLine({ email_alerts: false, push_alerts: false }), 'Only in the app')
console.log('pushSupport: ok')
