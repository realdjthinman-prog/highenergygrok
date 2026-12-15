import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { useAuth } from '../lib/auth'
import { loadEventById } from '../lib/events'
import { eventTitle } from '../lib/text'
import { formatDateRange, formatTimeRange } from '../lib/eventTime'
import { flyerSrc } from '../lib/flyer'
import { SITES, LINK_SITES, RESTRICTED_SITES } from '../lib/listingSites'
import { siteKit, kitWarnings, mailtoHref, wordCount } from '../lib/listingKit'
import { renderListingImage, downloadBlob } from '../lib/listingImage'
import { loadListingStatus, persistListingSite } from '../lib/listingApi'
import { postedCount, normalizeListingUrl, setSite } from '../lib/listingStatus'
import { showToast } from '../lib/toast'
import { CheckIcon, ClipboardIcon, DownloadIcon, ExternalIcon, MailIcon, ChevronDownIcon, ChevronUpIcon, WarnIcon } from '../components/Icons'

// /admin/events/<id>/listings : the Listing kit. For each outside event calendar: the event's copy in that site's own format (title,
// descriptions inside its limits, Detroit date and time, venue, age, price or free RSVP, the tagged highenergy.app link), the flyer in the
// size it wants, a Copy button per field, the submission page, and a "Posted" box with the listing's address. Admins only; nothing is posted for you.
async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true } catch { /* older browsers / blocked: fall through */ }
  try {
    const ta = document.createElement('textarea')
    ta.value = text; ta.setAttribute('readonly', ''); ta.style.position = 'fixed'; ta.style.opacity = '0'
    document.body.appendChild(ta); ta.select(); const ok = document.execCommand('copy'); ta.remove(); return ok
  } catch { return false }
}
const kb = (n) => (n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB')

function CopyButton({ text, label = 'Copy', testid }) {
  const [done, setDone] = useState(false)
  const t = useRef(0)
  useEffect(() => () => clearTimeout(t.current), [])
  return (
    <button type="button" disabled={!text} data-testid={testid}
      onClick={async () => { const ok = await copyText(text); if (ok) { setDone(true); clearTimeout(t.current); t.current = setTimeout(() => setDone(false), 1600) } else showToast({ text: 'Could not copy. Select the text and copy it.' }) }}
      className="touch inline-flex shrink-0 items-center gap-1.5 rounded-control bg-raised px-3 text-[13px] font-semibold ring-1 ring-white/10 disabled:opacity-40">
      {done ? <CheckIcon width="15" height="15" className="text-primary" /> : <ClipboardIcon width="15" height="15" />}{done ? 'Copied' : label}
    </button>
  )
}

function FieldRow({ f }) {
  const len = f.value.length, words = wordCount(f.value)
  const counter = f.maxWords ? words + ' / ' + f.maxWords + ' words' : f.max ? len + ' / ' + f.max : f.multiline ? words + ' words' : ''
  return (
    <li className="py-2.5" data-testid="kit-field" data-key={f.key} data-over={f.over ? 'yes' : 'no'}>
      <div className="flex items-center justify-between gap-2">
        <span className="text-[12px] font-semibold uppercase tracking-wide text-gray-400">{f.label}</span>
        <span className="flex items-center gap-2">
          {counter && <span className={'text-[11.5px] tabular-nums ' + (f.over ? 'font-semibold text-red-300' : 'text-gray-500')}>{counter}</span>}
          <CopyButton text={f.value} testid="kit-copy" />
        </span>
      </div>
      <p className={'mt-1.5 whitespace-pre-wrap break-words rounded-control bg-black/25 px-3 py-2 text-[13.5px] leading-snug ring-1 ring-white/10 ' + (f.value ? '' : 'text-gray-500')}>{f.value || 'Nothing on the event for this yet.'}</p>
      {f.note && <p className="mt-1 text-[12px] text-amber-300/90">{f.note}</p>}
    </li>
  )
}

function ImageRow({ ev, spec }) {
  const [state, setState] = useState({ busy: false, err: '', info: '', preview: '' })
  useEffect(() => () => { if (state.preview) URL.revokeObjectURL(state.preview) }, [state.preview])
  const make = async () => {
    setState((s) => ({ ...s, busy: true, err: '' }))
    try {
      const r = await renderListingImage(ev, spec)
      downloadBlob(r.blob, r.filename)
      setState({ busy: false, err: '', info: r.width + '×' + r.height + ' · ' + kb(r.bytes), preview: URL.createObjectURL(r.blob) })
    } catch (e) { setState((s) => ({ ...s, busy: false, err: e?.message || 'Could not make the picture.' })) }
  }
  return (
    <div className="flex items-center gap-3 py-2.5" data-testid="kit-image" data-image={spec.id}>
      {state.preview ? <img src={state.preview} alt="" className="h-14 w-14 shrink-0 rounded-md object-cover ring-1 ring-white/10" /> : <div className="h-14 w-14 shrink-0 rounded-md bg-black/30 ring-1 ring-white/10" />}
      <div className="min-w-0 flex-1">
        <p className="text-[13.5px] font-semibold">{spec.label}</p>
        <p className="text-[12px] text-gray-400">{state.err ? <span className="text-red-300">{state.err}</span> : state.info || (spec.w ? 'The whole flyer, centred, never cropped.' : 'Same shape as the flyer, shrunk to fit.')}</p>
        {spec.hint && <p className="text-[11.5px] text-gray-500">{spec.hint}</p>}
      </div>
      <button type="button" onClick={make} disabled={state.busy || !ev.flyer_url} className="touch inline-flex shrink-0 items-center gap-1.5 rounded-control bg-brand px-3 text-[13px] font-bold text-brand-fg disabled:opacity-50" data-testid="kit-image-download">
        <DownloadIcon width="15" height="15" />{state.busy ? 'Making…' : 'Download'}
      </button>
    </div>
  )
}

const HOW = { form: 'Web form', email: 'Email', dashboard: 'Event builder' }

function SiteCard({ ev, site, over, open, onToggle, row, onSave, index }) {
  const kit = useMemo(() => siteKit(ev, site, over), [ev, site, over])
  const [url, setUrl] = useState(row?.url || '')
  useEffect(() => { setUrl(row?.url || '') }, [row?.url])
  const posted = row?.posted === true
  const mail = kit.email ? mailtoHref(kit.email) : ''
  const problems = kit.fields.filter(f => f.over).length
  return (
    <section className={'card overflow-hidden ' + (posted ? 'ring-1 ring-primary/40' : '')} data-testid="kit-site" data-site={site.id} data-posted={posted ? 'yes' : 'no'}>
      <button type="button" onClick={onToggle} aria-expanded={open} className="flex w-full items-center gap-3 p-4 text-left">
        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-raised text-[12px] font-bold tabular-nums">{posted ? <CheckIcon width="15" height="15" className="text-primary" /> : index}</span>
        <span className="min-w-0 flex-1">
          <span className="block font-display text-[17px] font-semibold leading-tight">{site.name}</span>
          <span className="mt-0.5 block text-[12px] text-gray-400">{[site.free ? 'Free' : '', site.account ? 'Account once' : 'No account', HOW[site.how], site.review].filter(Boolean).join(' · ')}</span>
        </span>
        {problems > 0 && <span className="shrink-0 rounded-full bg-red-500/15 px-2 py-0.5 text-[11px] text-red-300">{problems} too long</span>}
        {open ? <ChevronUpIcon width="18" height="18" /> : <ChevronDownIcon width="18" height="18" />}
      </button>
      {open && (
        <div className="space-y-3 border-t border-white/10 px-4 pb-4 pt-3">
          <p className="text-[13.5px] text-gray-300">{site.summary}</p>
          <p className={'rounded-control px-3 py-2 text-[12.5px] ' + (site.group === 'link' ? 'bg-primary/10 text-primary' : 'bg-amber-500/10 text-amber-300')} data-testid="kit-linkout"><strong>Link back to highenergy.app:</strong> {site.linkOut}</p>
          <div className="flex flex-wrap gap-2">
            <a href={site.submitUrl} target="_blank" rel="noopener noreferrer" className="touch inline-flex items-center gap-1.5 rounded-control bg-brand px-4 text-[14px] font-bold text-brand-fg" data-testid="kit-open">Open submission page <ExternalIcon width="16" height="16" /></a>
            {mail && <a href={mail} className="touch inline-flex items-center gap-1.5 rounded-control bg-raised px-4 text-[14px] font-semibold ring-1 ring-white/10" data-testid="kit-mailto"><MailIcon width="16" height="16" />Open email draft</a>}
            <CopyButton text={kit.text} label="Copy everything" testid="kit-copy-all" />
          </div>
          {mail && <p className="text-[12px] text-gray-400">The email draft opens in your email app. Nothing is sent until you press send. Attach the flyer below.</p>}
          <ul className="divide-y divide-white/10" data-testid="kit-fields">{kit.fields.map((f) => <FieldRow key={f.key} f={f} />)}</ul>
          {kit.images.length > 0 && <div className="divide-y divide-white/10 rounded-control ring-1 ring-white/10 px-3">{kit.images.map((s) => <ImageRow key={s.id} ev={ev} spec={s} />)}</div>}
          {site.notes?.length > 0 && <ul className="list-disc space-y-1 pl-5 text-[12.5px] text-gray-400">{site.notes.map((n) => <li key={n}>{n}</li>)}</ul>}
          <p className="text-[11.5px] text-gray-500">Sources: {site.sources.map((u, i) => <span key={u}>{i ? ' · ' : ''}<a href={u} target="_blank" rel="noopener noreferrer" className="underline">{new URL(u).hostname.replace(/^www\./, '')}</a></span>)}</p>
          <div className="rounded-control bg-black/25 p-3 ring-1 ring-white/10" data-testid="kit-posted">
            <label className="flex items-center gap-2.5 text-[14px] font-semibold">
              <input type="checkbox" checked={posted} onChange={(e) => onSave(site.id, { posted: e.target.checked })} className="h-5 w-5 accent-[hsl(var(--brand))]" data-testid="kit-posted-box" />
              Posted on {site.name}{posted && row?.at ? <span className="text-[12px] font-normal text-gray-400"> · {new Date(row.at).toLocaleDateString('en-US', { timeZone: 'America/Detroit', month: 'short', day: 'numeric' })}</span> : null}
            </label>
            <input type="url" inputMode="url" value={url} placeholder="Paste the listing’s address once it is live" onChange={(e) => setUrl(e.target.value)}
              onBlur={() => { const n = normalizeListingUrl(url); if (url.trim() && !n) { showToast({ text: 'That does not look like a web address.' }); return } if (n !== (row?.url || '')) onSave(site.id, { url: n }) }}
              className="mt-2 min-h-[44px] w-full rounded-control bg-raised px-3 text-[14px] ring-1 ring-white/10" aria-label={site.name + ' listing address'} data-testid="kit-url" />
          </div>
        </div>
      )}
    </section>
  )
}

export default function ListingKit() {
  const { id } = useParams()
  const auth = useAuth()
  const [state, setState] = useState({ loading: true, ev: null, error: '' })
  const [status, setStatus] = useState({})
  const [remote, setRemote] = useState(false)
  const [open, setOpen] = useState('')
  const [age, setAge] = useState(null) // null = use what the event says
  useEffect(() => {
    if (!auth.isAdmin) return undefined
    let live = true
    setState({ loading: true, ev: null, error: '' })
    loadEventById(id).then((r) => { if (live) setState({ loading: false, ev: r.ev || null, error: r.error || '' }) })
    loadListingStatus(id).then((r) => { if (live) { setStatus(r.status); setRemote(r.remote) } })
    return () => { live = false }
  }, [id, auth.isAdmin])
  const evId = state.ev?.id
  // the box and the address change on screen at once; the browser copy and the table follow
  const statusRef = useRef({})
  statusRef.current = status
  const save = useCallback(async (siteId, patch) => {
    const next = setSite(statusRef.current, siteId, patch)
    statusRef.current = next; setStatus(next)
    setRemote(await persistListingSite(evId || id, next, siteId))
  }, [evId, id])
  const over = useMemo(() => (age === null ? {} : { age }), [age])

  if (!auth.ready || (auth.user && !auth.accessReady)) return <p className="p-6 text-sm text-gray-400" role="status">Loading…</p>
  if (!auth.isAdmin) return <div className="page-content mx-auto card p-5 text-sm text-gray-400">Admins only. <Link to="/" className="text-primary">Back to events</Link></div>
  if (state.loading) return <p className="p-6 text-sm text-gray-400" role="status">Loading the event…</p>
  if (state.error || !state.ev) return <div className="page-content mx-auto card p-5 text-sm text-gray-400">{state.error || 'We could not find that event.'} <Link to="/me/events" className="text-primary">Back to My events</Link></div>
  const ev = state.ev
  const warnings = kitWarnings(ev, over)
  const ids = SITES.map((s) => s.id)
  const done = postedCount(ids, status)
  const show = (list, start) => list.map((s, i) => <SiteCard key={s.id} ev={ev} site={s} over={over} index={start + i} open={open === s.id} onToggle={() => setOpen(open === s.id ? '' : s.id)} row={status[s.id]} onSave={save} />)
  return (
    <div className="page-content mx-auto max-w-3xl space-y-4" data-testid="listing-kit">
      <div>
        <Link to="/me/events" className="text-sm text-gray-400">← My events</Link>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight">Listing kit</h1>
        <p className="mt-1 text-sm text-gray-400">Copy for each outside event calendar, ready to paste. Every link goes back to highenergy.app for the RSVP or tickets, tagged so we can see which site sends people. You post it yourself; nothing is sent from here.</p>
      </div>
      <div className="card flex gap-3 p-3">
        {ev.flyer_url ? <img src={flyerSrc(ev.flyer_url, { w: 320 })} alt="" className="h-24 w-[4.5rem] shrink-0 rounded-md object-cover ring-1 ring-white/10" /> : <div className="h-24 w-[4.5rem] shrink-0 rounded-md bg-black/30" />}
        <div className="min-w-0 flex-1">
          <p className="truncate font-display text-[18px] font-semibold">{eventTitle(ev)}</p>
          <p className="truncate text-[13px] text-gray-400">{[formatDateRange(ev), formatTimeRange(ev.start_time, ev.end_time) && formatTimeRange(ev.start_time, ev.end_time) + ' ET'].filter(Boolean).join(' · ')}</p>
          <p className="truncate text-[13px] text-gray-400">{[ev.venue, ev.venue_address].filter(Boolean).join(' · ')}</p>
          <p className="mt-2 text-[13px] font-semibold" data-testid="kit-progress">{done} of {ids.length} posted</p>
          <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-white/10"><div className="h-full rounded-full bg-brand" style={{ width: Math.round((done / ids.length) * 100) + '%' }} /></div>
        </div>
      </div>
      {warnings.length > 0 && (
        <div className="card space-y-1 p-3 text-[13px] text-amber-300" role="status" data-testid="kit-warnings">
          <p className="flex items-center gap-1.5 font-semibold"><WarnIcon width="15" height="15" />Check before you post</p>
          <ul className="list-disc pl-5 text-amber-300/90">{warnings.map((w) => <li key={w.key}>{w.text}</li>)}</ul>
        </div>
      )}
      <div className="card p-3">
        <label htmlFor="kit-age" className="block text-[12px] font-semibold uppercase tracking-wide text-gray-400">Age policy used in the copy</label>
        <input id="kit-age" value={age === null ? (siteKit(ev, SITES[0]).fields.find(f => f.key === 'ageLine')?.value || '') : age} onChange={(e) => setAge(e.target.value)} placeholder="21+, 18+, All ages"
          className="mt-1.5 min-h-[44px] w-full rounded-control bg-raised px-3 text-[14px] ring-1 ring-white/10" data-testid="kit-age" />
        <p className="mt-1 text-[12px] text-gray-500">Events do not store an age policy yet, so this is picked up from the description when it says 21+ / 18+ / all ages. Change it here to change every site’s copy (not saved to the event).</p>
      </div>
      <p className="text-[12px] text-gray-500" data-testid="kit-saved-where">{remote ? 'Posted boxes are saved to your account.' : 'Posted boxes are saved on this device (the database table is optional, see supabase/deploy/listing-kit).'}</p>
      <h2 className="pt-1 font-display text-[15px] font-semibold uppercase tracking-wide text-gray-300">Link straight back to highenergy.app</h2>
      <div className="space-y-3">{show(LINK_SITES, 1)}</div>
      <h2 className="pt-2 font-display text-[15px] font-semibold uppercase tracking-wide text-gray-300">RSVP stays on their site</h2>
      <p className="text-[12.5px] text-gray-400">These two want guests to register on their own checkout, so guests would not land in our list. Use them only on purpose.</p>
      <div className="space-y-3">{show(RESTRICTED_SITES, LINK_SITES.length + 1)}</div>
    </div>
  )
}
