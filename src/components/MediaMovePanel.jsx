// Admin-only: one button that copies every flyer, video and audio file into Cloudflare R2 and checks each copy
// (docs/r2-media/DEPLOY.md step 12). Safe to press again: finished files are skipped.
import { useState } from 'react'
import { supabase } from '../lib/supabase'
import { runMediaMove, summarize } from '../lib/mediaMove'

export default function MediaMovePanel() {
  const [busy, setBusy] = useState(false)
  const [line, setLine] = useState('')
  const [keysLine, setKeysLine] = useState('')
  const [keysOk, setKeysOk] = useState(null)
  const [result, setResult] = useState(null)
  const [error, setError] = useState('')

  async function start() {
    setBusy(true); setError(''); setResult(null); setKeysLine(''); setKeysOk(null)
    try {
      const token = (await supabase.auth.getSession())?.data?.session?.access_token
      if (!token) throw new Error('Sign in again first')
      const status = await runMediaMove({ token, onProgress: (step, j) => {
        if (step === 'check') {
          if (j.ok) { setKeysLine('R2 keys OK'); setKeysOk(true) }
          return
        }
        const s = summarize(j.status)
        setLine(step === 'listed' ? `Listed ${s.total} files` : step === 'copy' ? `Copying… ${s.copied + s.verified} of ${s.total} copied` : `Checking… ${s.verified} of ${s.total} verified`)
      } })
      setResult({ ...summarize(status), problemsList: status?.problems || [] })
    } catch (e) { setError(String(e.message || e)) }
    setBusy(false)
  }

  return (
    <section className="card p-5 space-y-3" aria-label="Move media to R2">
      <div>
        <p className="font-medium">Move media to Cloudflare R2</p>
        <p className="text-xs text-gray-400">Copies every flyer, video and audio file to R2 and checks each copy. Nothing on the site changes until you paste the rewrite SQL.</p>
      </div>
      <button type="button" disabled={busy} onClick={start} className="min-h-[44px] w-full rounded-control bg-brand px-4 text-sm font-bold text-brand-fg disabled:opacity-60">
        {busy ? 'Working… keep this page open' : result ? 'Run again' : 'Copy media to R2'}
      </button>
      {keysLine && <p className={`text-sm ${keysOk ? 'text-green-400' : 'text-red-400'}`}>{keysLine}</p>}
      {busy && line && <p className="text-sm text-gray-300">{line}</p>}
      {result && (
        <div className="text-sm">
          <p className={result.done ? 'text-green-400' : 'text-yellow-300'}>Verified: {result.verified} of {result.total} ({result.gb} GB){result.problems ? ` · ${result.problems} not copied` : ''}</p>
          {result.problemsList.length > 0 && (
            <ul className="mt-2 space-y-1 text-xs text-gray-400">
              {result.problemsList.map(p => <li key={p.key} className="break-all">{p.status}: {p.key} ({p.error})</li>)}
            </ul>
          )}
        </div>
      )}
      {error && <p className="text-sm text-red-400">{error}</p>}
    </section>
  )
}
