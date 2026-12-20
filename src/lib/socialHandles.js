// Social handles (Instagram, Facebook, TikTok): '@name', 'name' or a pasted profile link -> the bare handle.
// Mirrors public.he_clean_social_handle in the verified promoter / VIP invites migration.

const clean = (v) => String(v ?? '').trim()

export function normalizeInstagram(input) {
  let s = clean(input)
  if (!s) return ''
  const m = s.match(/^(?:https?:\/\/)?(?:[a-z0-9-]+\.)?(?:instagram\.com|instagr\.am)\/([^/?#\s]+)/i)
  if (m) s = m[1]
  else if (/[/:]/.test(s)) return ''
  s = s.replace(/^@+/, '').toLowerCase()
  return /^[a-z0-9._]{1,30}$/.test(s) ? s : ''
}

export function normalizeTikTok(input) {
  let s = clean(input)
  if (!s) return ''
  const m = s.match(/^(?:https?:\/\/)?(?:[a-z0-9-]+\.)?tiktok\.com\/@?([^/?#\s]+)/i)
  if (m) s = m[1]
  else if (/[/:]/.test(s)) return ''
  s = s.replace(/^@+/, '').toLowerCase()
  return /^[a-z0-9._]{1,30}$/.test(s) ? s : ''
}

export function normalizeFacebook(input) {
  let s = clean(input)
  if (!s) return ''
  if (/facebook\.com|fb\.com/i.test(s)) {
    const id = s.match(/[?&]id=([0-9]+)/i)
    if (id) return id[1]
  }
  const m = s.match(/^(?:https?:\/\/)?(?:[a-z0-9-]+\.)?(?:facebook\.com|fb\.com|fb\.me)\/(?:pages\/[^/]+\/|people\/[^/]+\/|profile\.php\/?)?([^/?#\s]+)/i)
  if (m) s = m[1]
  else if (/[/:]/.test(s)) return ''
  s = s.replace(/^@+/, '')
  if (['profile.php', 'pages', 'people', 'groups', 'share'].includes(s.toLowerCase())) return ''
  return /^[A-Za-z0-9.]{1,80}$/.test(s) ? s : ''
}

export const SOCIALS = [
  { key: 'instagram', label: 'Instagram', normalize: normalizeInstagram, url: (h) => 'https://instagram.com/' + encodeURIComponent(h) },
  { key: 'facebook', label: 'Facebook', normalize: normalizeFacebook, url: (h) => (/^[0-9]+$/.test(h) ? 'https://facebook.com/profile.php?id=' + h : 'https://facebook.com/' + encodeURIComponent(h)) },
  { key: 'tiktok', label: 'TikTok', normalize: normalizeTikTok, url: (h) => 'https://www.tiktok.com/@' + encodeURIComponent(h) },
]

export const normalizeSocial = (key, input) => (SOCIALS.find(s => s.key === key)?.normalize || (() => ''))(input)
export const socialUrl = (key, handle) => { const s = SOCIALS.find(x => x.key === key); return s && handle ? s.url(String(handle).replace(/^@/, '')) : '' }

// Filled-in socials of a profile -> [{ key, label, handle, url }]
export function profileSocials(p) {
  return SOCIALS.map(s => ({ key: s.key, label: s.label, handle: clean(p?.[s.key]).replace(/^@/, '') }))
    .filter(s => s.handle)
    .map(s => ({ ...s, url: socialUrl(s.key, s.handle) }))
}

// Which typed socials are not valid handles (empty is fine). -> ['facebook', ...]
export function socialProblems(form) {
  return SOCIALS.filter(s => clean(form?.[s.key]) && !s.normalize(form[s.key])).map(s => s.key)
}
