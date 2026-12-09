// Minimal xAI chat-completions caller shared by the idea routes and scripts. The key comes from the caller's env and is never logged.
export const GROK_URL = 'https://api.x.ai/v1/chat/completions'
export const grokKey = (env = process.env) => String(env.XAI_API_KEY || env.GROK_API_KEY || '').trim()
export const grokModel = (env = process.env, fallback = 'grok-4.3') => String(env.GROK_MODEL || fallback).trim()

export function makeGrok({ key, fetchImpl = fetch } = {}) {
  return async function callGrok(body, { timeoutMs = 55000 } = {}) {
    if (!key) { const e = new Error('XAI_API_KEY is not set'); e.code = 'not_configured'; throw e }
    let res
    try {
      res = await fetchImpl(GROK_URL, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
        body: JSON.stringify(body), signal: AbortSignal.timeout(Math.max(1000, timeoutMs)) })
    } catch (e) {
      const err = new Error(/abort|timeout/i.test(String(e?.name || e?.message)) ? 'Grok took too long' : 'Grok could not be reached'); err.code = 'grok_unavailable'; throw err
    }
    const text = await res.text()
    if (!res.ok) { const err = new Error(`Grok API ${res.status}: ${text.replace(/\s+/g, ' ').slice(0, 160)}`); err.code = 'grok_error'; throw err }
    try { return JSON.parse(text) } catch { const err = new Error('Grok returned something unreadable'); err.code = 'grok_error'; throw err }
  }
}
