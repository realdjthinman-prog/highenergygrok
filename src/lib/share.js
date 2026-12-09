// Share a link: native share sheet where available, otherwise copy to the clipboard.
// `copyText` (default: the url) is what the clipboard fallback copies.
// Resolves to 'shared' | 'copied' | 'cancelled' | 'failed'.
// Is the phone's own share sheet available for this link? (Web Share: iOS / Android; not most desktop browsers.)
export const canNativeShare = (url) => typeof navigator !== 'undefined' && !!navigator.share && (!navigator.canShare || navigator.canShare({ url }))

export async function shareLink({ title, text, url, copyText }) {
  if (navigator.share && (!navigator.canShare || navigator.canShare({ url }))) {
    try {
      await navigator.share({ title, text, url })
      return 'shared'
    } catch (e) {
      if (e?.name === 'AbortError') return 'cancelled'
      // fall through to copy
    }
  }
  try {
    await navigator.clipboard.writeText(copyText ?? url)
    return 'copied'
  } catch {
    // Last resort for insecure contexts / old WebViews.
    try {
      const ta = document.createElement('textarea')
      ta.value = copyText ?? url
      ta.setAttribute('readonly', '')
      ta.style.position = 'fixed'
      ta.style.opacity = '0'
      document.body.appendChild(ta)
      ta.select()
      const ok = document.execCommand('copy')
      document.body.removeChild(ta)
      return ok ? 'copied' : 'failed'
    } catch {
      return 'failed'
    }
  }
}
