// What /api/social/meta-status says about where an admin post will go. Since PR #99 posting uses the Facebook Pages and
// Instagram accounts picked at Profile -> Posting accounts (posting.source 'connections'); the META_* env is only a fallback.
// Pure: no React. Returns { ok, tone, text, fbName, igName, needsReconnect }.
export function postingState(meta) {
  if (!meta) return { ok: false, tone: 'info', text: 'Checking the posting accounts…', fbName: '', igName: '', needsReconnect: 0 }
  if (meta.mock) return { ok: true, tone: 'warn', text: 'preview', fbName: '', igName: '', needsReconnect: 0 }
  const post = meta.posting || null
  const targets = Array.isArray(post?.targets) ? post.targets.filter(t => t.enabled) : []
  const names = (platform) => targets.filter(t => (platform === 'facebook' ? t.platform === 'facebook_page' : t.platform === platform) && t.can_post).map(t => (platform === 'instagram' && t.username ? `@${t.username}` : t.display_name || t.username || '')).filter(Boolean).join(', ')
  if (post?.source === 'connections') {
    const fbName = names('facebook'), igName = names('instagram')
    const needsReconnect = post.needs_reconnect || 0
    if (!post.ready) return { ok: false, tone: 'error', text: 'reconnect', fbName, igName, needsReconnect }
    return { ok: true, tone: needsReconnect ? 'warn' : 'ok', text: needsReconnect ? 'partial' : 'connected', fbName, igName, needsReconnect }
  }
  const fbName = meta.page?.name || '', igName = meta.instagram?.username ? `@${meta.instagram.username}` : ''
  if (post?.source === 'dry' || meta.dry_run) return { ok: true, tone: 'warn', text: 'dry', fbName, igName, needsReconnect: 0 }
  if (post?.source === 'env' && meta.configured && meta.token?.valid) return { ok: true, tone: 'ok', text: 'connected', fbName, igName, needsReconnect: 0 }
  return { ok: false, tone: meta.configured ? 'error' : 'warn', text: meta.configured ? 'rejected' : 'none', fbName, igName, needsReconnect: 0 }
}
