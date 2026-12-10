import { useEffect, useRef, useState } from 'react'
import { supabase } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { FLYER_ACCEPT, FLYER_ACCEPT_LABEL } from '../lib/flyerMedia'
import { prepareFlyerMedia, uploadFlyerMedia } from '../lib/flyerMediaBrowser'
import { callAnalyseFlyer } from '../lib/analyseFlyerApi'
import { precheckDuplicate, serverFingerprint, sha256OfBlob } from '../lib/fingerprintClient'
import { addFlyerArgs, discardAdded, flyerReadLines, readFlyerForEvent } from '../lib/addFlyer'
import { describeResult, discardsUpload } from '../lib/submitResult'
import { friendlyCreateError } from '../lib/createErrors'
import { flagErrorKind } from '../lib/contentFlags'
import { acceptRules } from '../lib/contentFlagsApi'
import { errorCode } from '../lib/roles'
import { showToast } from '../lib/toast'
import { DiffTable } from './SubmitResult'
import ContentFlagSheet from './ContentFlagSheet'

const btn = 'touch rounded-control bg-raised px-3 text-sm disabled:opacity-50'
const primary = 'min-h-[48px] flex-1 rounded-control bg-brand px-4 font-bold text-brand-fg disabled:opacity-50'

// Owner / admin: add one more flyer to an event that already exists (one flyer per entertainer, a new promo, ...), without going
// through Create. Pick a file -> it is read and compared with THIS event (nothing is saved yet) -> you see what differs and add
// it. Logic lives in lib/addFlyer.js (node-tested); this is only the screen. onAdded() is called after a flyer was added.
export default function AddFlyer({ ev, onAdded }) {
  const auth = useAuth()
  const [phase, setPhase] = useState('idle') // idle | working | review | saving | done
  const [note, setNote] = useState('')
  const [error, setError] = useState('')
  const [info, setInfo] = useState(null) // { title, body } when nothing was added (duplicate, blocked, pending)
  const [read, setRead] = useState(null)
  const [preview, setPreview] = useState(null)
  const [flagSheet, setFlagSheet] = useState(null)
  const input = useRef(null)
  const previewRef = useRef(null)
  useEffect(() => () => { if (previewRef.current) URL.revokeObjectURL(previewRef.current) }, [])

  const deps = () => ({
    supabase, prepareFlyerMedia, uploadFlyerMedia, serverFingerprint, sha256OfBlob, precheckDuplicate,
    analyse: callAnalyseFlyer, auth: { accessToken: auth.accessToken, userId: auth.user?.id || '' },
  })

  function reset() {
    if (previewRef.current) { URL.revokeObjectURL(previewRef.current); previewRef.current = null }
    setPreview(null); setRead(null); setPhase('idle'); setNote('')
  }

  async function fail(err, uploaded) {
    if (uploaded) discardAdded(supabase, { media: uploaded })
    const kind = flagErrorKind(err)
    if (kind) { setFlagSheet({ kind }); reset(); return }
    const gate = errorCode(err)
    if (gate === 'he_cannot_create') auth.refreshAccess?.()
    if (/^he_(restricted|banned|post_cap|pending_limit)$/.test(gate)) auth.refreshAccount?.()
    setError(friendlyCreateError(err, 'publish').text)
    reset()
  }

  async function onFile(e) {
    const f = e.target.files?.[0]
    e.target.value = ''
    if (!f) return
    setError(''); setInfo(null)
    if (!auth.user) return setError('Sign in to add a flyer.')
    reset()
    setPhase('working'); setNote('Preparing the flyer')
    const url = URL.createObjectURL(f)
    previewRef.current = url; setPreview(url)
    try {
      const r = await readFlyerForEvent({ file: f, ev, deps: deps(), onStep: setNote })
      if (r.stage === 'blocked') { discardAdded(supabase, r); setFlagSheet({ kind: 'blocked', strikes: r.mod.strikes }); return reset() }
      if (r.stage === 'duplicate') { discardAdded(supabase, r); setInfo({ title: r.assessment.title, body: r.assessment.body }); return reset() }
      setRead(r); setPhase('review')
    } catch (err) { await fail(err, err?.uploaded) }
  }

  function cancel() { discardAdded(supabase, read); reset() }

  async function add() {
    if (!read) return
    setPhase('saving'); setError('')
    try {
      const { data: res, error: err } = await supabase.rpc('submit_flyer', addFlyerArgs(read, ev))
      if (err) throw err
      const d = describeResult(res)
      if (discardsUpload(res)) discardAdded(supabase, read)
      if (res?.action === 'added_promo') {
        const id = res.media_id
        showToast({
          text: res.review ? 'Added. A content check flagged it, so an admin will look at it.' : 'Added as another flyer for this event.',
          ...(id ? { actionLabel: 'Undo', onAction: () => supabase.rpc('remove_event_media', { p_media_id: id })
            .then(({ error: e }) => { showToast({ text: e ? `Couldn’t undo: ${e.message}` : 'Removed that flyer and what it added.' }); onAdded?.() }) } : {}),
        })
        reset(); onAdded?.(res)
        return
      }
      // anything else means nothing was added: say why in the owner's words
      setInfo({ title: d.title, body: d.body || res?.message || '' })
      reset()
    } catch (err) { await fail(err, read.media); }
  }

  const lines = read ? flyerReadLines(read.analysis) : []
  const a = read?.assessment
  return (
    <div className="space-y-3 border-b border-white/10 p-3" data-testid="add-flyer">
      <input ref={input} type="file" accept={FLYER_ACCEPT} className="sr-only" onChange={onFile} data-testid="add-flyer-input" aria-label={`Add a flyer (${FLYER_ACCEPT_LABEL})`} />
      {phase === 'idle' && (
        <div className="flex items-center gap-3">
          <p className="min-w-0 flex-1 text-xs text-gray-400">One flyer per entertainer? Add each one here. They stay together on this event.</p>
          <button type="button" className="touch shrink-0 rounded-control bg-brand px-4 text-sm font-bold text-brand-fg" onClick={() => input.current?.click()}>Add a flyer</button>
        </div>
      )}
      {(phase === 'working' || phase === 'saving') && (
        <div className="flex items-center gap-3" role="status" aria-live="polite">
          {preview && <img src={preview} alt="" className="h-16 w-12 shrink-0 rounded object-cover" />}
          <p className="text-sm text-gray-300">{phase === 'saving' ? 'Adding…' : `${note}…`}</p>
        </div>
      )}
      {(phase === 'review') && read && a && (
        <section className={`space-y-3 rounded-control p-3 ring-1 ${a.tone === 'warn' ? 'ring-amber-400/60' : 'ring-white/10'}`} aria-label={a.title} data-testid="add-flyer-review" data-kind={a.kind}>
          <div className="flex gap-3">
            {preview && <img src={preview} alt="New flyer" className="h-24 w-[4.5rem] shrink-0 rounded-md object-cover" />}
            <div className="min-w-0">
              <h3 className="font-display text-base font-bold">{a.title}</h3>
              <p className="mt-1 text-sm text-gray-300">{a.body}</p>
            </div>
          </div>
          {lines.length > 0 && (
            <dl className="grid grid-cols-[auto,1fr] gap-x-3 gap-y-0.5 text-sm" data-testid="flyer-read">
              <dt className="col-span-2 text-xs text-gray-400">This flyer says</dt>
              {lines.map(([k, v]) => <div key={k} className="contents"><dt className="text-gray-400">{k}</dt><dd className="min-w-0 break-words">{v}</dd></div>)}
            </dl>
          )}
          {a.rows.length > 0 && <DiffTable diff={read.diff} />}
          {a.note && <p className="text-xs text-gray-400">{a.note}</p>}
          <div className="flex flex-wrap gap-2">
            {a.canAdd && <button type="button" onClick={add} className={primary} data-testid="add-flyer-confirm">{a.addLabel}</button>}
            {a.kind === 'different_event' && <a href="/create" className="inline-flex min-h-[48px] items-center rounded-control bg-raised px-4">Post it as its own event</a>}
            <button type="button" onClick={cancel} className="min-h-[48px] rounded-control bg-raised px-4">Cancel</button>
          </div>
        </section>
      )}
      {info && (
        <div className="rounded-control bg-raised p-3 text-sm" role="status" data-testid="add-flyer-info">
          <p className="font-semibold">{info.title}</p>
          {info.body && <p className="mt-1 text-gray-300">{info.body}</p>}
          <button type="button" className={`${btn} mt-2`} onClick={() => setInfo(null)}>OK</button>
        </div>
      )}
      {error && <p className="text-sm text-red-400" role="alert">{error}</p>}
      <ContentFlagSheet sheet={flagSheet} onClose={() => setFlagSheet(null)} onAccept={async () => { await acceptRules(); setFlagSheet(null) }} />
    </div>
  )
}
