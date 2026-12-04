// Pure helpers (no React, no browser APIs) so both the app and the edge middleware can use them.
const PREFIXES = /^(dj|mc|deejay|selecta|the)\s+/

export function normalizeName(name) {
  let s = String(name ?? '')
    .normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  const stripped = s.replace(PREFIXES, '')
  if (stripped) s = stripped
  return s.replace(/\s+/g, '') // "Sound Station" == "Soundstation"
}

// Entertainers on an event as [{ key, name, id? }], de-duplicated.
export function entertainersOf(ev) {
  const raw = ev?.performers ?? ev?.entertainers
  const out = []
  const seen = new Set()
  for (const p of Array.isArray(raw) ? raw : []) {
    const name = String(typeof p === 'string' ? p : p?.name ?? '').trim()
    const key = normalizeName(name)
    if (!key || seen.has(key)) continue
    seen.add(key)
    out.push({ key, name, ...(p && typeof p === 'object' && p.id ? { id: p.id } : {}) })
  }
  return out
}

