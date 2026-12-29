// Admin posting accounts (/admin/social): what each connected Page / Instagram account can do, and the notice after the
// Facebook login comes back. Pure; unit-tested in postingTargets.test.mjs. The rows come from social_post_target_list()
// (migration 20261231200000_admin_posting_targets.sql): no tokens, only flags.

const nameOf = (t) => (t?.username ? `@${t.username}` : t?.display_name || t?.account_id || 'Account')

export function platformLabel(p) { return p === 'facebook_page' ? 'Facebook Page' : p === 'instagram' ? 'Instagram' : p }

// -> { tone: ok|warn|off, label, hint }
export function targetState(t) {
  if (!t) return { tone: 'off', label: 'Unknown', hint: '' }
  if (t.status && t.status !== 'active') return { tone: 'warn', label: 'Reconnect', hint: 'Meta stopped accepting this connection. Connect Facebook for posting again.' }
  if (t.auth_kind === 'instagram_login') return { tone: 'warn', label: 'Not for posting', hint: 'Connected with Instagram Login. Connect Facebook for posting to post to it.' }
  if (!t.has_token) return { tone: 'warn', label: 'Reconnect', hint: 'No stored token. Connect Facebook for posting again.' }
  if (!t.can_post) {
    const miss = Array.isArray(t.missing_scopes) && t.missing_scopes.length ? ` (missing ${t.missing_scopes.join(', ')})` : ''
    return { tone: 'warn', label: 'Needs posting permission', hint: `Connected for import only${miss}. Connect Facebook for posting and allow posting.` }
  }
  return t.enabled ? { tone: 'ok', label: 'Posting here', hint: '' } : { tone: 'off', label: 'Ready', hint: 'Turn on to include it in admin posts.' }
}

// Separate from posting state: an Instagram account can still publish while its lookups need a reconnect.
export function discoveryLabel(d) {
  if (!d) return ''
  if (d.ready) return 'Instagram lookups enabled'
  return 'Reconnect to enable Instagram lookups'
}

export function groupTargets(rows) {
  const list = Array.isArray(rows) ? rows : []
  return {
    facebook: list.filter(t => t.platform === 'facebook_page').map(t => ({ ...t, name: nameOf(t), state: targetState(t) })),
    instagram: list.filter(t => t.platform === 'instagram').map(t => ({ ...t, name: nameOf(t), state: targetState(t) })),
  }
}

// Picked accounts per platform that will actually be posted to / that need a reconnect first.
export function summaryOf(rows) {
  const on = (Array.isArray(rows) ? rows : []).filter(t => t.enabled)
  return { posting: on.filter(t => t.can_post).length, blocked: on.filter(t => !t.can_post).length,
           facebook: on.filter(t => t.platform === 'facebook_page' && t.can_post).length, instagram: on.filter(t => t.platform === 'instagram' && t.can_post).length }
}

const ERRORS = {
  access_denied: 'Facebook login was cancelled.',
  no_pages: 'Facebook did not share any Pages. Connect again and select your Pages (and their Instagram accounts) on the Facebook screen.',
  csrf: 'That login expired or was opened in another browser. Try again.',
  state_expired: 'That login took too long. Try again.',
  bad_state: 'That login could not be verified. Try again.',
  import_disabled: 'Facebook connect is switched off on the server (META_IMPORT_ENABLED).',
  meta_not_configured: 'The Meta app is not configured on the server.',
  account_taken: 'One of those accounts is already connected by someone else.',
}
// ?connected=n | ?error=code[&missing=a,b] -> { tone, text } | null
export function callbackNotice(search) {
  const q = new URLSearchParams(search || '')
  if (q.get('connected')) {
    const n = Number(q.get('connected')) || 0
    return { tone: 'ok', text: `Connected ${n} account${n === 1 ? '' : 's'}. Turn on the ones admin posts should go to.` }
  }
  const e = q.get('error')
  if (!e) return null
  const missing = (q.get('missing') || '').split(',').filter(x => /^[a-z_]+$/.test(x))
  return { tone: 'error', text: `${ERRORS[e] || 'Facebook login did not finish.'}${missing.length ? ` Not granted: ${missing.join(', ')}.` : ''}` }
}
