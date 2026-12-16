import { ShieldIcon } from './Icons'

// "Verified · highenergy.app": shown on pass links and tickets so a guest can tell the real page from a copy on another site. It only renders
// on the real domain (or a preview / local build of this app); a cloned page on another host would have to fake it, and the e-mails and the door
// tell guests to trust tickets on highenergy.app only.
const HOSTS = /(^|\.)highenergy\.app$|\.vercel\.app$|^localhost$|^127\.0\.0\.1$/
export const onRealSite = () => { try { return HOSTS.test(window.location.hostname) } catch { return false } }

export default function SiteMark({ className = '' }) {
  if (!onRealSite()) return null
  return (
    <span className={'inline-flex items-center gap-1 rounded-full bg-emerald-400/10 px-2 py-0.5 text-[11.5px] font-semibold text-emerald-300 ring-1 ring-emerald-400/30 ' + className} data-testid="site-verified" title="This page is on highenergy.app">
      <ShieldIcon width="12" height="12" aria-hidden="true" />Verified · highenergy.app
    </span>
  )
}
