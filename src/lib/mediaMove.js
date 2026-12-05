// Drives api/media-migrate.js from the admin button on /profile: seed, then a keys preflight, then copy until
// nothing is left, then verify until nothing is left. Each call works for ~40 s; the loop stops when a call
// processes nothing. A failed preflight throws and never starts the copy.
export async function runMediaMove({ token, fetchImpl = fetch, onProgress = () => {}, maxCalls = 200 }) {
  const call = async (action) => {
    const r = await fetchImpl('/api/media-migrate', { method: 'POST', headers: { 'content-type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify({ action }) })
    const j = await r.json().catch(() => ({}))
    if (!r.ok) throw new Error(j.error || `media-migrate ${action} failed (${r.status})`)
    return j
  }
  let last = await call('seed'); onProgress('listed', last)
  let calls = 1
  last = await call('check'); onProgress('check', last); calls++
  if (!last.ok) throw new Error(last.error || last.keys || 'R2 keys are not working')
  for (const action of ['copy', 'verify']) {
    for (;;) {
      if (++calls > maxCalls) throw new Error('Stopped after too many calls; press the button again to continue')
      last = await call(action); onProgress(action, last)
      if (!last.processed) break
    }
  }
  return last.status
}

export function summarize(status) {
  const b = status?.by_status || {}
  const total = status?.total || 0
  const verified = b.verified || 0
  const problems = (b.failed || 0) + (b.dead || 0) + (b.too_large || 0)
  return { total, verified, copied: b.copied || 0, pending: b.pending || 0, problems, gb: ((status?.bytes_copied || 0) / 1024 ** 3).toFixed(2),
    done: total > 0 && verified + (b.dead || 0) === total && !(b.failed || b.too_large) }
}
