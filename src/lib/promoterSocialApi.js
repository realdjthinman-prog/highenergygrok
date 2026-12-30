// Client API and pure validation helpers for per-promoter social posting (Facebook, Instagram, TikTok).
// Tokens are never returned by the server or stored in the browser.
import { supabase } from './supabase'

export const TIKTOK_PRIVACY_LABELS = {
  PUBLIC_TO_EVERYONE: 'Everyone (Public)',
  MUTUAL_FOLLOW_FRIENDS: 'Friends',
  FOLLOWER_OF_CREATOR: 'Followers',
  SELF_ONLY: 'Only me (Private)',
}

export const TIKTOK_MUSIC_POLICY_URL = 'https://www.tiktok.com/legal/page/global/music-usage-confirmation/en'
export const TIKTOK_BRANDED_CONTENT_POLICY_URL = 'https://www.tiktok.com/legal/page/global/bc-policy/en'

export function platformDisplayName(platform) {
  if (platform === 'facebook_page') return 'Facebook Page'
  if (platform === 'instagram') return 'Instagram'
  if (platform === 'tiktok') return 'TikTok'
  return String(platform || '')
}

export function defaultTikTokSettings() {
  return {
    privacy_level: '', // REQUIRED: no default privacy level per TikTok UX Guidelines
    allow_comment: false, // REQUIRED: unchecked by default
    allow_duet: false, // REQUIRED: unchecked by default
    allow_stitch: false, // REQUIRED: unchecked by default
    commercial_content: false, // REQUIRED: off by default
    brand_organic: false,
    brand_content: false,
    consent_accepted: false,
  }
}

export function validateTikTokForm(settings, creatorInfo) {
  const errors = []
  if (!creatorInfo) {
    errors.push('Loading TikTok creator settings...')
    return errors
  }
  if (!settings?.privacy_level) {
    errors.push('Choose who can view your TikTok post.')
  }
  if (settings?.commercial_content && !settings?.brand_organic && !settings?.brand_content) {
    errors.push('Select Your Brand, Branded Content, or both for commercial content disclosure.')
  }
  if (settings?.commercial_content && settings?.brand_content && settings?.privacy_level === 'SELF_ONLY') {
    errors.push('Branded Content cannot be set to Only me (Private).')
  }
  if (!settings?.consent_accepted) {
    errors.push('Accept TikTok\'s posting confirmation to publish.')
  }
  return errors
}

export function tiktokDisclosureLabel(settings) {
  if (!settings?.commercial_content) return null
  if (settings.brand_content) return 'Your post will be labeled as "Paid partnership".'
  if (settings.brand_organic) return 'Your post will be labeled as "Promotional content".'
  return null
}

async function getAccessToken() {
  const { data } = await supabase.auth.getSession()
  return data?.session?.access_token || ''
}

async function callApi(action, { method = 'GET', query = null, body = null } = {}) {
  const token = await getAccessToken()
  if (!token) throw new Error('Please sign in first.')
  const qs = query ? `?${new URLSearchParams(query).toString()}` : ''
  const res = await fetch(`/api/promoter-social/${action}${qs}`, {
    method,
    credentials: 'same-origin',
    headers: {
      Authorization: `Bearer ${token}`,
      ...(body != null ? { 'content-type': 'application/json' } : {}),
    },
    ...(body != null ? { body: JSON.stringify(body) } : {}),
  })
  const json = await res.json().catch(() => ({}))
  if (!res.ok) {
    const err = new Error(json?.message || json?.error || `Request failed (${res.status})`)
    err.code = json?.error || 'request_failed'
    err.status = res.status
    throw err
  }
  return json
}

export function getPromoterSocialStatus() {
  return callApi('status', { method: 'GET' })
}

export function getPromoterSocialEvent(eventId) {
  return callApi('event', { method: 'GET', query: { event_id: eventId } })
}

export function startPromoterSocialConnect(provider, returnTo) {
  return callApi('connect', { method: 'POST', body: { provider, return_to: returnTo } })
}

export function disconnectPromoterSocialAccount(accountId) {
  return callApi('disconnect', { method: 'POST', body: { account_id: accountId } })
}

export function fetchTikTokCreatorInfo(accountId) {
  return callApi('tiktok-creator-info', { method: 'GET', query: { account_id: accountId } })
}

export function publishPromoterSocialPost(payload) {
  return callApi('post', { method: 'POST', body: payload })
}

export function checkPromoterSocialPostStatus(eventId, postId) {
  return callApi('post-status', { method: 'POST', body: { event_id: eventId, post_id: postId } })
}
