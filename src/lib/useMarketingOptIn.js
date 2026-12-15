import { useCallback, useEffect, useState } from 'react'
import { optInView } from './emailMarketing'
import { getMyConsent, recordMarketingConsent } from './emailApi'

// Remembered per account for the session, so the checkbox does not flash on every sheet.
const cache = new Map()

// The marketing opt-in box for one screen. checked starts false ALWAYS. show is false while loading, when the e-mail tools are not switched on yet, and when the
// account already opted in. record(email?) is called after the booking went through: it saves only when the box is ticked, and never throws.
export function useMarketingOptIn(user, source) {
  const uid = user?.id || ''
  const [state, setState] = useState(() => (uid ? cache.get(uid) : undefined))
  const [checked, setChecked] = useState(false)
  useEffect(() => {
    if (!uid) { setState(undefined); return }
    if (cache.has(uid)) { setState(cache.get(uid)); return }
    let live = true
    getMyConsent().then((s) => { cache.set(uid, s); if (live) setState(s) }, () => { if (live) setState({ not_ready: true }) })
    return () => { live = false }
  }, [uid])
  const show = optInView(state).show
  const record = useCallback(async (email, src) => {
    if (!checked || !show) return { ok: false, skipped: true }
    const r = await recordMarketingConsent({ optIn: true, source: src || source, email })
    if (r?.ok && r.marketing_opt_in) { const next = { ...(cache.get(uid) || {}), opt_in: true }; cache.set(uid, next); setState(next) }
    return r
  }, [checked, show, source, uid])
  return { show, checked, setChecked, record }
}
export const forgetConsentCache = () => cache.clear()
