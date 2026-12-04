// Ticket links in the data are often typed loosely ("JERKXJOLLOF.COM", "Posh.vip"). Return a safe https URL or ''.
export function externalUrl(raw) {
  let s = String(raw ?? '').trim()
  if (!s || /\s/.test(s)) return ''
  if (!/^https?:\/\//i.test(s)) {
    if (/^[a-z][a-z0-9+.-]*:/i.test(s)) return ''           // mailto:, javascript:, etc.
    if (!/^[^/]+\.[a-z]{2,}(\/|$|\?|#)/i.test(s)) return ''  // not a domain
    s = 'https://' + s
  }
  try { return new URL(s).href } catch { return '' }
}
