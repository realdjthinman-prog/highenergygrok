// The browser side of api/rsvp/[action].js email-* actions. Pure helpers live in emailMarketing.js (no network, unit-tested).
import { call } from './rsvpApi'

// ── guests ──
// Record the box the guest ticked, after the booking itself went through. Never throws and never blocks a booking.
export async function recordMarketingConsent({ optIn = true, source = 'other', email } = {}) {
  try { return await call('email-consent', { method: 'POST', auth: true, body: { opt_in: optIn === true, source, ...(email ? { email } : {}) } }) } catch { return { ok: false } }
}
export const getMyConsent = () => call('email-consent-mine', { auth: true })
export const unsubscribeByToken = (token) => call('email-unsub', { method: 'POST', query: `?t=${encodeURIComponent(token)}`, body: {} })

// ── admin ──
export const emailSettings = () => call('email-settings', { auth: true })
export const saveEmailSettings = (patch) => call('email-settings', { method: 'POST', auth: true, body: patch })
export const emailOptions = () => call('email-options', { auth: true })
export const emailAudience = (b) => call('email-audience', { method: 'POST', auth: true, body: b })
export const emailPreview = (b) => call('email-preview', { method: 'POST', auth: true, body: b })
export const emailTest = (b) => call('email-test', { method: 'POST', auth: true, body: b })
export const emailSend = (b) => call('email-send', { method: 'POST', auth: true, body: b })
export const emailDrain = (campaignId) => call('email-drain', { method: 'POST', auth: true, body: { campaign_id: campaignId } })
export const emailCampaigns = () => call('email-campaigns', { auth: true })
export const emailCampaign = (id) => call('email-campaigns', { auth: true, query: `?id=${encodeURIComponent(id)}` })

