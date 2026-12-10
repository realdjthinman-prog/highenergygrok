// Follow alerts: the user's own settings, this device's push subscription and the recent alerts (notifications kind follow_alert).
// Server side: supabase/migrations/20261231100000_follow_alerts.sql + supabase/functions/follow-alerts.
import { supabase } from './supabase'
import { isIOS, isStandalone } from './install'
import { pushState, subscriptionArgs, urlBase64ToUint8Array, vapidPublicKey } from './pushSupport'

export async function getAlertSettings() {
  const { data, error } = await supabase.rpc('get_notification_settings')
  if (error) throw error
  return data
}

export async function setEmailAlerts(on) {
  const { data, error } = await supabase.rpc('set_notification_settings', { p_email_alerts: !!on })
  if (error) throw error
  return data
}

export function devicePushState() {
  if (typeof window === 'undefined') return 'unsupported'
  return pushState({
    hasServiceWorker: 'serviceWorker' in navigator,
    hasPushManager: 'PushManager' in window,
    hasNotification: 'Notification' in window,
    isIOS: isIOS(),
    standalone: isStandalone(),
    permission: window.Notification?.permission,
  })
}

async function registration() {
  // the app's service worker (vite-plugin-pwa); it imports /push-sw.js, which shows the alerts
  const reg = await Promise.race([navigator.serviceWorker.ready, new Promise((_, rej) => setTimeout(() => rej(new Error('no_sw')), 8000))])
  if (!reg?.pushManager) throw new Error('unsupported')
  return reg
}

export async function currentDeviceSubscribed() {
  try {
    if (devicePushState() !== 'available') return false
    const reg = await registration()
    return !!(await reg.pushManager.getSubscription())
  } catch { return false }
}

// Ask permission (must run from a tap), subscribe this browser and save it for the signed-in user.
export async function enablePush() {
  const perm = await Notification.requestPermission()
  if (perm !== 'granted') throw new Error(perm === 'denied' ? 'denied' : 'dismissed')
  const reg = await registration()
  const sub = (await reg.pushManager.getSubscription())
    || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(vapidPublicKey()) })
  const args = subscriptionArgs(sub.toJSON(), navigator.userAgent)
  if (!args) throw new Error('unsupported')
  const { data, error } = await supabase.rpc('save_push_subscription', args)
  if (error) throw error
  return data
}

// Phone alerts off: forget this device (and switch the setting off when it was the last one).
export async function disablePush() {
  let endpoint = null
  try {
    const reg = await registration()
    const sub = await reg.pushManager.getSubscription()
    endpoint = sub?.endpoint || null
    if (sub) await sub.unsubscribe()
  } catch { /* no worker: still switch the setting off */ }
  if (endpoint) {
    const { data, error } = await supabase.rpc('delete_push_subscription', { p_endpoint: endpoint })
    if (error) throw error
    return data
  }
  const { data, error } = await supabase.rpc('set_notification_settings', { p_push_alerts: false })
  if (error) throw error
  return data
}

export async function recentAlerts(limit = 5) {
  const { data, error } = await supabase.from('notifications').select('id, event_id, title, body, created_at, read_at')
    .eq('kind', 'follow_alert').order('created_at', { ascending: false }).limit(limit)
  if (error) return []
  return data || []
}

export async function markAlertsRead(ids) {
  if (!ids?.length) return
  await supabase.rpc('mark_notifications_read', { p_ids: ids })
}

export async function unsubscribeEmail(token) {
  const { data, error } = await supabase.rpc('alerts_unsubscribe', { p_token: token })
  if (error) throw error
  return data === true
}
