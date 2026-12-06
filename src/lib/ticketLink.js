// Classify a ticket URL: in-app (relative paths and highenergy* hosts) vs a new tab vs nothing.
// Ticket links in the data are often typed loosely ("JERKXJOLLOF.COM", "Posh.vip", "/tickets").

const HIGHENERGY_HOST = /(^|\.)highenergy/i

function pathOf(url) {
  return `${url.pathname}${url.search}${url.hash}` || '/'
}

function pathFromRelative(s) {
  try {
    return pathOf(new URL(s, 'https://highenergy.app'))
  } catch {
    return ''
  }
}

// A hostname like "posh.vip" or "JERKXJOLLOF.COM/foo" — not a site path.
const LOOKS_LIKE_DOMAIN = /^[^/]+\.[a-z]{2,}(\/|$|\?|#)/i

export function classifyTicketHref(raw, siteOrigin = '') {
  const s = String(raw ?? '').trim()
  if (!s || /\s/.test(s)) return { kind: 'none', href: '', path: '' }
  // mailto:, javascript:, etc.
  if (/^[a-z][a-z0-9+.-]*:/i.test(s) && !/^https?:\/\//i.test(s)) return { kind: 'none', href: '', path: '' }

  if (s.startsWith('/') || s.startsWith('./') || s.startsWith('../')) {
    const path = pathFromRelative(s)
    return path ? { kind: 'internal', href: path, path } : { kind: 'none', href: '', path: '' }
  }

  const hasScheme = /^https?:\/\//i.test(s)
  if (!hasScheme && !LOOKS_LIKE_DOMAIN.test(s)) {
    const path = pathFromRelative(s.startsWith('/') ? s : `/${s}`)
    return path ? { kind: 'internal', href: path, path } : { kind: 'none', href: '', path: '' }
  }

  const href = hasScheme ? s : `https://${s}`
  let url
  try { url = new URL(href) } catch { return { kind: 'none', href: '', path: '' } }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return { kind: 'none', href: '', path: '' }

  const origin = String(siteOrigin || '').replace(/\/$/, '')
  const internal = (origin && url.origin === origin) || HIGHENERGY_HOST.test(url.hostname)
  if (internal) {
    const path = pathOf(url)
    return { kind: 'internal', href: path, path }
  }
  return { kind: 'external', href: url.href, path: '' }
}
