import { useCallback, useEffect, useRef, useState } from 'react'
import { pt } from '../lib/pointerCopy'
import { Link } from 'react-router-dom'
import { useAuth } from '../lib/auth'
import { listEventIdeas, updateEventIdea, eventIdeaOptions, seedIdea, generateIdeaBatch, createIdeaPerson, createIdeaVenue, generateIdeaFlyer, publishIdeaDraft, pitchIdeaConcepts, ideaPeopleMedia } from '../lib/eventIdeasApi'
import { IDEA_TABS, SOURCE_LABEL, DOW_SHORT, PERSON_TYPES, ideaDateLabel, ideaErrorText, ideaPatch, searchPeople, seedBody, seedErrorText, flyerErrorText, refsNote, sourceCredits, paletteGroups, paletteTitle, recentDirections, rememberDirection, directionLine, publishErrorText, publishState, conceptForm, conceptVenue, conceptFacts, conceptMissing, recentConcepts, rememberConcept, conceptSourceNote, MEDIA_CHOICES, mediaBody, mediaTooBig, shrinkImage, mediaNote } from '../lib/eventIdeas'
import { styleOptions, defaultStyle, FLYER_FORMATS, FLYER_TEXT_MODES, DEFAULT_TEXT_MODE } from '../lib/ideaFlyerStyles'
import { flyerSrc } from '../lib/flyer'
import { eventTitle } from '../lib/text'
import { CheckIcon, CloseIcon, PencilIcon, SparkleIcon, RefreshIcon, DownloadIcon, WarnIcon } from '../components/Icons'

// Admin "Ideas": concept events suggested from the event history (lineups, venues, recurring nights, seasons), each with real
// style-reference flyers. A pitch tool only: nothing here is published. Admins only (the database refuses everyone else).
// New ideas: "New idea" (seed any or no details; Grok fills the rest via /api/admin/ideas?action=seed), "Generate 3" (action=batch),
// or scripts/generate_event_ideas.mjs (docs/event-generation/README.md). Each card can make a proposed flyer (IdeaFlyer ->
// /api/admin/ideas?action=flyer): pick a look (one of the idea's reference flyers or a preset), shape and text mode; preview, Regenerate.
export default function AdminIdeas() {
  const auth = useAuth()
  const [tab, setTab] = useState('new')
  const [rows, setRows] = useState(null)
  const [error, setError] = useState('')
  const [options, setOptions] = useState(null)
  const load = useCallback(async () => {
    setError('')
    try { setRows(await listEventIdeas(tab, 100)) } catch (e) { setError(ideaErrorText(e)); setRows([]) }
  }, [tab])
  useEffect(() => { if (auth.isAdmin) { setRows(null); load() } }, [load, auth.isAdmin])
  const needOptions = useCallback(() => { if (!options) eventIdeaOptions().then(setOptions, () => setOptions({ venues: [], people: [] })) }, [options])
  const [seeding, setSeeding] = useState(false)
  const [openId, setOpenId] = useState(null)
  const [batch, setBatch] = useState({ busy: false, note: '' })
  // a person / venue created inline joins the pickers everywhere on the page
  const addOption = useCallback((kind, item) => setOptions(o => {
    const base = o || { venues: [], people: [] }
    const list = base[kind] || []
    return list.some(x => x.id === item.id) ? base : { ...base, [kind]: [...list, item].sort((a, b) => String(a.name).localeCompare(String(b.name))) }
  }), [])
  async function runBatch() {
    setBatch({ busy: true, note: '' })
    try {
      const r = await generateIdeaBatch(3)
      setBatch({ busy: false, note: `Added ${r.accepted} idea${r.accepted === 1 ? '' : 's'}.` })
      if (tab === 'new') load(); else setTab('new')
    } catch (e) { setBatch({ busy: false, note: seedErrorText(e) }) }
  }
  function seeded(r) {
    setSeeding(false); setOpenId(r.id)
    if (tab === 'new') load(); else setTab('new')
  }

  if (!auth.ready || (auth.user && !auth.accessReady)) return <p className="p-6 text-sm text-gray-400" role="status">Loading…</p>
  if (!auth.isAdmin) return <div className="page-content mx-auto card p-5 text-sm text-gray-400">Admins only. <Link to="/" className="text-primary">Back to events</Link></div>

  return (
    <div className="page-content mx-auto space-y-4" data-testid="admin-ideas">
      <div>
        <Link to="/profile" className="text-sm text-gray-400">← Profile</Link>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight">Event ideas</h1>
        <p className="text-sm text-gray-400">Concept events built from your lineups, venues, recurring nights and seasons. Only admins see these; nothing is posted.</p>
      </div>
      <div className="flex gap-1 rounded-full bg-raised p-1" role="tablist">
        {IDEA_TABS.map(([k, label]) => (
          <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)}
            className={`flex min-h-[40px] flex-1 items-center justify-center rounded-full text-sm font-semibold transition-colors ${tab === k ? 'bg-primary text-primary-foreground' : 'text-gray-300'}`}>{label}</button>
        ))}
      </div>
      {seeding ? <SeedForm options={options} addOption={addOption} onCancel={() => setSeeding(false)} onDone={seeded} />
        : (
          <div className="flex gap-2">
            <button type="button" onClick={() => { needOptions(); setSeeding(true) }} className="min-h-[44px] flex-[1.4] rounded-control bg-brand font-bold text-brand-fg" data-testid="idea-new">+ New idea</button>
            <button type="button" onClick={runBatch} disabled={batch.busy} className="min-h-[44px] flex-1 rounded-control bg-raised text-sm font-semibold disabled:opacity-50" data-testid="idea-batch">{batch.busy ? 'Generating… (up to a minute)' : 'Generate 3'}</button>
          </div>
        )}
      {batch.note && <p className="text-sm text-gray-400" role="status">{batch.note}</p>}
      {error && <p className="card p-3 text-sm text-red-400" role="alert">{error}</p>}
      {rows === null ? <p className="text-sm text-gray-400" role="status">Loading…</p>
        : rows.length === 0 ? <div className="card p-5 text-center text-sm text-gray-400">{tab === 'new' ? pt('No new ideas. Tap New idea or Generate 3.') : tab === 'saved' ? 'Nothing saved yet.' : tab === 'published' ? 'No drafted events yet. Generate a flyer on an idea, then Publish as draft.' : 'Nothing dismissed.'}</div>
        : <ul className="space-y-3">{rows.map(r => <IdeaCard key={r.id} idea={r} onChanged={load} options={options} needOptions={needOptions} addOption={addOption} startEditing={r.id === openId} />)}</ul>}
    </div>
  )
}

function IdeaCard({ idea, onChanged, options, needOptions, addOption, startEditing }) {
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [editing, setEditing] = useState(!!startEditing)
  const ref = useRef(null)
  useEffect(() => { if (startEditing) { needOptions(); setEditing(true); ref.current?.scrollIntoView?.({ block: 'start', behavior: 'smooth' }) } }, [startEditing])
  const warnings = idea.inputs?.warnings || []
  const locked = idea.inputs?.locked || []
  async function setStatus(status) {
    setBusy(status); setError('')
    try { await updateEventIdea(idea.id, status, null); onChanged() } catch (e) { setError(ideaErrorText(e)) } finally { setBusy('') }
  }
  return (
    <li ref={ref} className="card p-4" data-testid="idea-card">
      <div className="flex items-start justify-between gap-2">
        <p className="font-display text-base font-bold leading-snug">{idea.title}</p>
        <span className="shrink-0 rounded-full bg-primary/15 px-2.5 py-1 text-[11px] font-semibold text-primary">{SOURCE_LABEL[idea.pattern_source] || 'Idea'}</span>
      </div>
      <p className="text-[13px] text-gray-400">{[ideaDateLabel(idea), idea.venue].filter(Boolean).join(' · ')}{idea.edited ? ' · edited' : ''}</p>
      {idea.lineup?.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-1.5">{idea.lineup.map(p => <span key={p.id} className="rounded-full bg-raised px-2.5 py-1 text-[12px]">{p.name}</span>)}</div>
      )}
      {(idea.themes?.length > 0 || idea.vibe?.length > 0) && (
        <p className="mt-2 text-[12px] text-gray-400">{[...(idea.themes || []), ...(idea.vibe || [])].map(t => `#${t.replace(/\s+/g, '')}`).join('  ')}</p>
      )}
      {idea.why && <p className="mt-2 text-[13px] text-foreground/85">{idea.why}</p>}
      {(locked.length > 0 || idea.inputs?.test) && (
        <p className="mt-2 text-[11px] text-gray-500">{idea.inputs?.test ? 'Test idea · ' : ''}{locked.length ? `Your details kept: ${[...new Set(locked.map(k => LOCK_LABEL[k] || k))].join(', ')}` : ''}</p>
      )}
      {warnings.length > 0 && (
        <ul className="mt-2 space-y-1 rounded-control bg-amber-500/10 p-2 text-[12px] text-amber-300" data-testid="idea-warnings">
          {warnings.map((w, i) => <li key={i}>⚠ {w}</li>)}
        </ul>
      )}
      {idea.style_refs?.length > 0 && (
        <div className="mt-3">
          <p className="mb-1 text-[11px] uppercase tracking-wide text-gray-500">Style references</p>
          <div className="flex gap-2 overflow-x-auto">
            {idea.style_refs.map(s => (
              <Link key={s.event_id} to={`/?focus=${encodeURIComponent(s.event_id)}`} title={eventTitle({ title: s.title })} className="shrink-0">
                <img src={flyerSrc(s.flyer_url, { w: 320 })} alt={eventTitle({ title: s.title })} className="h-28 w-20 rounded-md object-cover" loading="lazy" />
              </Link>
            ))}
          </div>
        </div>
      )}
      {idea.published_event_id && <DraftedLink />}
      <IdeaFlyer idea={idea} options={options} needOptions={needOptions} addOption={addOption} />
      {editing ? <EditIdea idea={idea} options={options} addOption={addOption} onDone={(changed) => { setEditing(false); if (changed) onChanged() }} />
        : (
          <div className="mt-3 flex gap-2">
            {idea.status !== 'dismissed' && (
              <button type="button" onClick={() => setStatus('dismissed')} disabled={!!busy} className="flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-control bg-raised text-sm font-semibold disabled:opacity-50" data-testid="idea-dismiss">
                <CloseIcon width="16" height="16" /> {busy === 'dismissed' ? 'Dismissing…' : 'Dismiss'}
              </button>
            )}
            <button type="button" onClick={() => { needOptions(); setEditing(true) }} className="flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-control bg-raised text-sm font-semibold" data-testid="idea-edit">
              <PencilIcon width="16" height="16" /> Edit
            </button>
            {idea.status === 'saved' ? (
              <button type="button" onClick={() => setStatus('new')} disabled={!!busy} className="flex min-h-[44px] flex-[1.3] items-center justify-center gap-1.5 rounded-control bg-raised text-sm font-semibold disabled:opacity-50">Unsave</button>
            ) : (
              <button type="button" onClick={() => setStatus('saved')} disabled={!!busy} className="flex min-h-[44px] flex-[1.3] items-center justify-center gap-1.5 rounded-control bg-brand text-sm font-bold text-brand-fg disabled:opacity-50" data-testid="idea-save">
                <CheckIcon width="16" height="16" /> {busy === 'saved' ? 'Saving…' : idea.status === 'dismissed' ? 'Restore & save' : 'Save'}
              </button>
            )}
          </div>
        )}
      {error && <p className="mt-2 text-sm text-red-400" role="alert">{error}</p>}
    </li>
  )
}

// "Generate flyer": style picker, shape + text mode, preview, Regenerate, loading and error-with-retry. Until the flyer SQL is applied
// the result is not saved on the idea (saved: false), so it lives in this component's state for the session.
function IdeaFlyer({ idea, options, needOptions = () => {}, addOption = () => {} }) {
  const [mode, setMode] = useState('concept')   // 'concept' (round 7: typed facts -> 3 pitched concepts -> vector flyer) | 'classic' (AI art modes)
  const [lastConcept, setLastConcept] = useState(null)
  const saved = (idea.flyers || []).filter(f => f?.url)
  const [open, setOpen] = useState(!!idea.flyer_url)
  const [style, setStyle] = useState(() => defaultStyle(idea))
  const [format, setFormat] = useState('portrait')
  const [text, setText] = useState(DEFAULT_TEXT_MODE)
  const [photos, setPhotos] = useState(false)  // optional: 1-2 related openly licensed photos (Openverse); off unless an admin turns it on
  const [note, setNote] = useState('')          // optional tweak for the next run, e.g. "darker background"
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [lastRefs, setLastRefs] = useState(null)
  const [lastSources, setLastSources] = useState([])
  const [lastPalette, setLastPalette] = useState(null)
  const [lastDetails, setLastDetails] = useState(null)       // details style of the newest flyer (response.details_style)
  const [lastDirection, setLastDirection] = useState(null)   // art direction of the newest flyer (response.direction)
  const [creative, setCreative] = useState(false)   // bolder (still coherent) colour scheme for the next run
  const [overlayFailed, setOverlayFailed] = useState(false)
  const [made, setMade] = useState([])          // this session's results, newest first
  const [shown, setShown] = useState(null)      // url being previewed
  const history = [...made, ...saved.filter(f => !made.some(m => m.url === f.url))].slice(0, 12)
  const current = shown || history[0]?.url || idea.flyer_url || ''
  const cur = history.find(h => h.url === current)
  const opts = styleOptions(idea)
  const ratio = { portrait: mode === 'concept' ? '4 / 5' : '3 / 4', story: '9 / 16', square: '1 / 1' }
  async function run() {
    setBusy(true); setError('')
    try {
      const r = await generateIdeaFlyer({ id: idea.id, style, text, format, ...(photos ? { photos: true } : {}), ...(creative ? { palette: 'creative' } : {}), avoid: recentDirections(idea.id), ...(note.trim() ? { note: note.trim() } : {}) })
      setMade(m => [{ url: r.url, style: r.style, format: r.format, text: r.text, width: r.width, height: r.height, saved: r.saved, local: true }, ...m])
      setShown(r.url); setLastRefs(r.refs || null); setLastSources(r.sources || []); setLastPalette(r.palette || null); setLastDirection(r.direction || null); setLastDetails(r.details_style || null); if (r.direction?.key) rememberDirection(idea.id, r.direction.key); setOverlayFailed(!!r.overlay?.error)
    } catch (e) { setError(flyerErrorText(e)) } finally { setBusy(false) }
  }
  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className="mt-3 flex min-h-[44px] w-full items-center justify-center gap-2 rounded-control bg-primary/15 text-sm font-bold text-primary ring-1 ring-primary/30" data-testid="idea-flyer-open">
        <SparkleIcon width="16" height="16" /> Generate flyer
      </button>
    )
  }
  const seg = (on) => `min-h-[36px] flex-1 rounded-full px-2 text-[13px] font-semibold ${on ? 'bg-primary text-primary-foreground' : 'text-gray-300'}`
  return (
    <div className="mt-3 space-y-2 rounded-control bg-black/20 p-3" data-testid="idea-flyer">
      <div className="flex items-center justify-between">
        <p className="text-[11px] uppercase tracking-wide text-gray-500">Proposed flyer</p>
        {!current && !busy && <button type="button" onClick={() => setOpen(false)} className="text-[12px] text-gray-400" aria-label="Close flyer panel">Close</button>}
      </div>
      <div className="flex gap-1 rounded-full bg-raised p-1" role="radiogroup" aria-label="Flyer maker" data-testid="idea-flyer-mode">
        {[['concept', 'Concept flyer (new)'], ['classic', 'AI art (classic)']].map(([k, l]) => <button key={k} type="button" role="radio" aria-checked={mode === k} disabled={busy} onClick={() => setMode(k)} className={seg(mode === k)} data-testid={`idea-flyer-mode-${k}`}>{l}</button>)}
      </div>
      {mode === 'concept' && (
        <ConceptFlyer idea={idea} options={options} needOptions={needOptions} addOption={addOption} format={format} setFormat={setFormat} busy={busy} setBusy={setBusy}
          onMade={(r) => { setMade(m => [{ url: r.url, style: r.style, format: r.format, text: r.text, width: r.width, height: r.height, saved: r.saved, local: true }, ...m]); setShown(r.url); setLastConcept(r) }} />
      )}
      {mode === 'classic' && <>
      <div className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1" role="radiogroup" aria-label="Flyer style" data-testid="idea-flyer-styles">
        {opts.map(o => (
          <button key={o.value} type="button" role="radio" aria-checked={style === o.value} onClick={() => setStyle(o.value)} disabled={busy}
            className={`flex min-h-[40px] shrink-0 items-center gap-1.5 rounded-full py-1 pl-1 pr-3 text-[12px] font-semibold disabled:opacity-60 ${style === o.value ? 'bg-primary text-primary-foreground' : 'bg-raised text-gray-200'} ${o.ref || o.refs ? '' : 'pl-3'}`} data-testid={`idea-flyer-style-${o.value === 'refs:all' ? 'all' : 'one'}`}>
            {o.ref && <img src={flyerSrc(o.ref.flyer_url, { w: 320 })} alt="" className="h-8 w-6 rounded object-cover" loading="lazy" />}
            {o.refs && <span className="flex -space-x-2" aria-hidden="true">{o.refs.slice(0, 3).map(r => <img key={r.event_id} src={flyerSrc(r.flyer_url, { w: 320 })} alt="" className="h-8 w-6 rounded object-cover ring-1 ring-black/40" loading="lazy" />)}</span>}
            <span className="max-w-[150px] truncate">{o.label}</span>
          </button>
        ))}
      </div>
      <MediaPicker form={form} busy={busy} media={media} setMedia={setMedia} venueMedia={venueMedia} setVenueMedia={setVenueMedia} venueName={venue.name} bgMedia={bgMedia} setBgMedia={setBgMedia} />
      <div className="flex gap-1 rounded-full bg-raised p-1" role="radiogroup" aria-label="Flyer shape">
        {FLYER_FORMATS.map(([k, l]) => <button key={k} type="button" role="radio" aria-checked={format === k} disabled={busy} onClick={() => setFormat(k)} className={seg(format === k)}>{l}</button>)}
      </div>
      <div className="grid grid-cols-2 gap-1 rounded-[22px] bg-raised p-1" role="radiogroup" aria-label="Flyer text">
        {FLYER_TEXT_MODES.map(([k, l]) => <button key={k} type="button" role="radio" aria-checked={text === k} disabled={busy} onClick={() => setText(k)} className={seg(text === k)} data-testid={`idea-flyer-text-${k}`}>{l}</button>)}
      </div>
      <button type="button" role="switch" aria-checked={photos} disabled={busy} onClick={() => setPhotos(v => !v)} data-testid="idea-flyer-photos"
        className="flex min-h-[40px] w-full items-center justify-between rounded-full bg-raised px-3 text-[13px] font-semibold text-gray-200 disabled:opacity-60">
        <span>Add related public photos</span>
        <span className={`relative h-5 w-9 rounded-full ${photos ? 'bg-primary' : 'bg-gray-600'}`} aria-hidden="true"><span className={`absolute top-0.5 h-4 w-4 rounded-full bg-white transition-all ${photos ? 'left-[18px]' : 'left-0.5'}`} /></span>
      </button>
      <button type="button" role="switch" aria-checked={creative} disabled={busy} onClick={() => setCreative(v => !v)} data-testid="idea-flyer-creative"
        className="flex min-h-[40px] w-full items-center justify-between rounded-full bg-raised px-3 text-[13px] font-semibold text-gray-200 disabled:opacity-60">
        <span>Creative palette <span className="font-normal text-gray-500">(bolder colours)</span></span>
        <span className={`relative h-5 w-9 rounded-full ${creative ? 'bg-primary' : 'bg-gray-600'}`} aria-hidden="true"><span className={`absolute top-0.5 h-4 w-4 rounded-full bg-white transition-all ${creative ? 'left-[18px]' : 'left-0.5'}`} /></span>
      </button>
      <input type="text" value={note} onChange={e => setNote(e.target.value.slice(0, 140))} disabled={busy} maxLength={140} aria-label="Optional tweak for the next flyer"
        placeholder={current ? 'Tweak (optional): darker background' : 'Note (optional): plain background'} className={input} data-testid="idea-flyer-note" />
      </>}
      {busy ? (
        <div className="relative mx-auto w-full max-w-[320px] animate-pulse overflow-hidden rounded-md bg-raised" style={{ aspectRatio: ratio[format] }} role="status" data-testid="idea-flyer-loading">
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 p-4 text-center">
            <SparkleIcon width="28" height="28" className="text-primary" />
            <p className="text-sm font-semibold">Making the flyer…</p>
            <p className="text-[12px] text-gray-400">Usually 20–60 seconds, up to two minutes. You can wait here; it saves on the idea either way.</p>
          </div>
        </div>
      ) : current ? (
        <a href={current} target="_blank" rel="noreferrer" className="mx-auto block w-full max-w-[320px]" data-testid="idea-flyer-preview">
          <img src={current} alt={`Proposed flyer for ${idea.title}`} className="w-full rounded-md bg-raised object-contain" style={{ aspectRatio: cur?.width && cur?.height ? `${cur.width} / ${cur.height}` : ratio[cur?.format || format] }} />
        </a>
      ) : null}
      {current && !busy && mode === 'concept' && lastConcept?.url === current && (
        <div className="space-y-1 text-[12px] text-gray-300" data-testid="idea-concept-result">
          <p className="font-semibold">{lastConcept.concept?.name} · {lastConcept.concept?.labels?.effect}{lastConcept.bg?.mode === 'ai' ? ` · AI art${lastConcept.concept?.labels?.medium ? ` (${lastConcept.concept.labels.medium})` : ''}` : lastConcept.bg?.mode === 'custom' ? ' · your background' : ' · vector background'}</p>
          {mediaNote(lastConcept.media) && <p className="text-gray-400" data-testid="idea-concept-media-note">{mediaNote(lastConcept.media)}</p>}
          <p className="flex flex-wrap gap-x-3 gap-y-1">Other sizes: {Object.entries(lastConcept.variants || {}).filter(([k]) => k !== lastConcept.format).map(([k, v]) => <a key={k} href={v.url} target="_blank" rel="noreferrer" className="underline" data-testid={`idea-concept-variant-${k}`}>{k === 'story' ? 'Story 9:16' : k === 'square' ? 'Square 1:1' : 'Portrait 4:5'}</a>)}</p>
        </div>
      )}
      {current && !busy && mode === 'classic' && lastRefs && refsNote(lastRefs) && <p className="text-[11px] text-gray-500" data-testid="idea-flyer-refs">{refsNote(lastRefs)}</p>}
      {current && !busy && current === made[0]?.url && directionLine(lastDirection, lastDetails) && <p className="text-[12px] font-semibold text-gray-300" data-testid="idea-flyer-direction">{directionLine(lastDirection, lastDetails)}</p>}
      {current && !busy && current === made[0]?.url && paletteGroups(lastPalette).length > 0 && (
        <div data-testid="idea-flyer-palette" className="space-y-1"><p className="text-[11px] text-gray-500">{paletteTitle(lastPalette)}</p>
          {paletteGroups(lastPalette).map(g => (
            <div key={g.label || g.name} data-testid="idea-flyer-scheme"><p className="mb-0.5 text-[10px] uppercase tracking-wide text-gray-500">{[g.label, g.name].filter(Boolean).join(': ')}</p>
              <div className="flex gap-1.5" role="list" aria-label={`Colour scheme${g.label ? `: ${g.label}` : ''}`}>{g.swatches.map(c => <span key={c.role} role="listitem" title={c.label} aria-label={c.label} className="h-6 flex-1 rounded ring-1 ring-white/20" style={{ backgroundColor: c.hex }} />)}</div>
            </div>
          ))}
        </div>
      )}
      {current && !busy && current === made[0]?.url && overlayFailed && <p className="text-[11px] text-amber-300" data-testid="idea-flyer-overlay-failed">The real fonts could not be added this time, so this is the artwork only. Regenerate to try again.</p>}
      {current && !busy && current === made[0]?.url && sourceCredits(lastSources).length > 0 && (
        <ul className="space-y-0.5 text-[11px] text-gray-500" aria-label="Picture credits" data-testid="idea-flyer-credits">
          {sourceCredits(lastSources).map(c => <li key={c.text} className="break-words">{c.url ? <a href={c.url} target="_blank" rel="noreferrer" className="underline">{c.text}</a> : c.text}</li>)}
        </ul>
      )}
      {history.length > 1 && !busy && (
        <div className="flex gap-1.5 overflow-x-auto" aria-label="Earlier flyers" data-testid="idea-flyer-history">
          {history.map(h => (
            <button key={h.url} type="button" onClick={() => setShown(h.url)} aria-label="Show this version" className={`shrink-0 rounded ring-2 ${h.url === current ? 'ring-primary' : 'ring-transparent'}`}>
              <img src={h.url} alt="" className="h-14 w-10 rounded object-cover" loading="lazy" />
            </button>
          ))}
        </div>
      )}
      {history.length > 1 && !busy && <p className="text-[11px] text-gray-500">{pt("Tap an earlier version to view it. Publish as draft uses the one you are viewing.")}</p>}
      {current && !busy && cur?.local && cur.saved === false && (
        <p className="text-[11px] text-gray-500" data-testid="idea-flyer-unsaved">Kept for this visit only (the database step that saves flyers on ideas is not on yet). Open it to download.</p>
      )}
      {error && (
        <div className="flex items-start gap-2 rounded-control bg-red-500/10 p-2 text-[13px] text-red-300" role="alert" data-testid="idea-flyer-error">
          <WarnIcon width="16" height="16" className="mt-0.5 shrink-0" />
          <span className="flex-1">{error}</span>
          <button type="button" onClick={run} className="shrink-0 font-semibold text-foreground underline">Retry</button>
        </div>
      )}
      <div className="flex gap-2">
        {current && !busy && (
          <a href={current} target="_blank" rel="noreferrer" download className="flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-control bg-raised text-sm font-semibold">
            <DownloadIcon width="16" height="16" /> Open
          </a>
        )}
        {mode === 'classic' && <button type="button" onClick={run} disabled={busy} className="flex min-h-[44px] flex-[1.6] items-center justify-center gap-1.5 rounded-control bg-brand text-sm font-bold text-brand-fg disabled:opacity-60" data-testid="idea-flyer-go">
          {current ? <RefreshIcon width="16" height="16" /> : <SparkleIcon width="16" height="16" />}
          {busy ? 'Generating…' : current ? 'Regenerate flyer' : 'Generate flyer'}
        </button>}
      </div>
      {!busy && <PublishDraft idea={idea} flyerUrl={current} saved={cur?.local ? cur.saved !== false : true} />}
    </div>
  )
}

// Concept flyer (round 7): the admin types / checks the facts (only these are printed, plus one short dress-up CTA), Grok pitches 3
// concepts (template + palette + title effect, with small previews), the admin picks one and the server renders it in all 3 sizes.
function ConceptFlyer({ idea, options, needOptions, addOption, format, setFormat, busy, setBusy, onMade }) {
  const [form, setForm] = useState(() => conceptForm(idea))
  const [art, setArt] = useState(true)
  const [pitch, setPitch] = useState(null)      // { concepts, source }
  const [picked, setPicked] = useState(null)
  const [pitching, setPitching] = useState(false)
  const [error, setError] = useState('')
  const [media, setMedia] = useState({})          // per lineup person (id or name): { mode, src, data?, url?, save?, named? }
  const [venueMedia, setVenueMedia] = useState(null)
  const [bgMedia, setBgMedia] = useState(null)    // { data, kind, name }
  useEffect(() => { needOptions() }, [])
  const set = (k, v) => { setForm(f => ({ ...f, [k]: v })); setPitch(null); setPicked(null) }
  const venue = conceptVenue(form, options, idea)
  const missing = conceptMissing(form, venue)
  const hasAddress = !!(venue.address || venue.city)
  async function doPitch() {
    setPitching(true); setError(''); setPicked(null)
    try { const r = await pitchIdeaConcepts({ id: idea.id, facts: conceptFacts(form, venue), avoid: recentConcepts(idea.id), art }); setPitch(r); setPicked(r.concepts?.[0]?.name ? 0 : null) } catch (e) { setError(flyerErrorText(e)) } finally { setPitching(false) }
  }
  async function make() {
    const c = pitch?.concepts?.[picked]; if (!c) return
    setBusy(true); setError('')
    try {
      const { preview, labels, source, ...concept } = c
      const mb = mediaBody(form, media, venueMedia, bgMedia)
      const big = mediaTooBig(mb); if (big) throw new Error(big)
      const r = await generateIdeaFlyer({ id: idea.id, text: 'concept', facts: conceptFacts(form, venue), concept, format, art: art && !bgMedia, ...(mb ? { media: mb } : {}) })
      rememberConcept(idea.id, r.concept || c); onMade(r)
    } catch (e) { setError(flyerErrorText(e)) } finally { setBusy(false) }
  }
  const sw = (on) => `relative h-5 w-9 rounded-full ${on ? 'bg-primary' : 'bg-gray-600'}`
  const knob = (on) => `absolute top-0.5 h-4 w-4 rounded-full bg-white transition-all ${on ? 'left-[18px]' : 'left-0.5'}`
  const seg = (on) => `min-h-[36px] flex-1 rounded-full px-2 text-[13px] font-semibold ${on ? 'bg-primary text-primary-foreground' : 'text-gray-300'}`
  return (
    <div className="space-y-2" data-testid="idea-concept">
      <p className="text-[12px] text-gray-400">Only these details are printed (plus one short dress-up line). Genres, season and vibe only steer the look.</p>
      <input value={form.title} onChange={e => set('title', e.target.value.slice(0, 80))} placeholder="Title" aria-label="Flyer title" className={input} disabled={busy} />
      <div className="grid grid-cols-3 gap-2">
        <input type="date" value={form.date} onChange={e => set('date', e.target.value)} aria-label="Date" className={`${input} col-span-3`} disabled={busy} />
        <label className="col-span-3 grid grid-cols-2 gap-2 text-[11px] text-gray-500">
          <span>Starts<input type="time" value={form.start_time} onChange={e => set('start_time', e.target.value)} aria-label="Start time" className={input} disabled={busy} /></span>
          <span>Ends (optional)<input type="time" value={form.end_time} onChange={e => set('end_time', e.target.value)} aria-label="End time" className={input} disabled={busy} /></span>
        </label>
      </div>
      <VenuePicker value={form.venue_id} onChange={v => set('venue_id', v)} options={options} addOption={addOption} current={idea.venue_id ? { id: idea.venue_id, name: idea.venue } : null} />
      <div className="flex gap-1 rounded-full bg-raised p-1" role="radiogroup" aria-label="Venue on the flyer" data-testid="idea-concept-venue-mode">
        <button type="button" role="radio" aria-checked={form.venue_mode !== 'full'} onClick={() => set('venue_mode', 'name')} className={seg(form.venue_mode !== 'full')} disabled={busy}>Venue name</button>
        <button type="button" role="radio" aria-checked={form.venue_mode === 'full'} onClick={() => set('venue_mode', 'full')} className={`${seg(form.venue_mode === 'full')} disabled:opacity-40`} disabled={busy || !hasAddress} title={hasAddress ? '' : 'This venue has no address saved'}>Full address</button>
      </div>
      {form.venue_mode === 'full' && hasAddress && <p className="text-[11px] text-gray-500">{[venue.address, venue.city].filter(Boolean).join(', ')}</p>}
      <PeoplePicker value={form.lineup} onChange={v => set('lineup', v)} options={options} addOption={addOption} />
      <div className="grid grid-cols-2 gap-2">
        <input value={form.tickets} onChange={e => set('tickets', e.target.value.slice(0, 40))} placeholder="Tickets (optional)" aria-label="Tickets (optional)" className={input} disabled={busy} />
        <input value={form.dress_code} onChange={e => set('dress_code', e.target.value.slice(0, 40))} placeholder="Dress code (optional)" aria-label="Dress code (optional)" className={input} disabled={busy} />
      </div>
      <div className="flex gap-1 rounded-full bg-raised p-1" role="radiogroup" aria-label="Flyer shape">
        {[['portrait', 'Portrait'], ['story', 'Story'], ['square', 'Square']].map(([k, l]) => <button key={k} type="button" role="radio" aria-checked={format === k} disabled={busy} onClick={() => setFormat(k)} className={seg(format === k)}>{l}</button>)}
      </div>
      <button type="button" role="switch" aria-checked={art} disabled={busy} onClick={() => setArt(v => !v)} data-testid="idea-concept-art"
        className="flex min-h-[40px] w-full items-center justify-between rounded-full bg-raised px-3 text-[13px] font-semibold text-gray-200 disabled:opacity-60">
        <span>AI art in the concept's medium <span className="font-normal text-gray-500">(photo, film, paint, 3D … textless; our type on top)</span></span>
        <span className={sw(art)} aria-hidden="true"><span className={knob(art)} /></span>
      </button>
      <button type="button" onClick={doPitch} disabled={busy || pitching || missing.length > 0} className="flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-control bg-primary/20 text-sm font-bold text-primary ring-1 ring-primary/40 disabled:opacity-50" data-testid="idea-concept-pitch">
        <SparkleIcon width="16" height="16" /> {pitching ? 'Pitching concepts…' : pitch ? 'Pitch 3 new concepts' : 'Pitch 3 concepts'}
      </button>
      {missing.length > 0 && <p className="text-[11px] text-gray-500">Add {missing.join(', ')} first.</p>}
      {pitch?.concepts?.length > 0 && (
        <div className="space-y-2" role="radiogroup" aria-label="Concepts" data-testid="idea-concept-cards">
          {conceptSourceNote(pitch.source) && <p className="text-[11px] text-gray-500">{conceptSourceNote(pitch.source)}</p>}
          {pitch.concepts.map((c, i) => (
            <button key={`${c.template}-${i}`} type="button" role="radio" aria-checked={picked === i} disabled={busy} onClick={() => setPicked(i)}
              className={`flex w-full items-start gap-3 rounded-control p-2 text-left ring-2 ${picked === i ? 'bg-primary/10 ring-primary' : 'bg-raised ring-transparent'}`} data-testid="idea-concept-card">
              {c.preview ? <img src={c.preview} alt="" className="w-20 shrink-0 rounded" style={{ aspectRatio: '4 / 5' }} /> : <span className="w-20 shrink-0 rounded bg-black/30" style={{ aspectRatio: '4 / 5' }} />}
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-bold">{c.name}</span>
                <span className="block text-[12px] text-gray-300">{c.pitch}</span>
                <span className="mt-1 flex flex-wrap gap-1 text-[10px] text-gray-400"><span className="rounded-full bg-black/30 px-2 py-0.5">{c.template}</span><span className="rounded-full bg-black/30 px-2 py-0.5">{c.effect === 'house' ? 'house glitter mix' : c.effect}</span>{c.labels?.medium && <span className="rounded-full bg-black/30 px-2 py-0.5">{art && c.bg?.ai ? `AI art: ${c.labels.medium}` : c.labels.medium}</span>}{(c.labels?.kits || []).slice(0, 3).map(k => <span key={k} className="rounded-full bg-primary/15 px-2 py-0.5 text-primary">{k}</span>)}</span>
                <span className="mt-1 flex gap-0.5" aria-hidden="true">{[...(c.palette?.a || []).slice(0, 5), ...(c.palette?.b || []).slice(0, 5)].map((h, j) => <span key={j} className="h-3 flex-1 rounded-sm" style={{ backgroundColor: h }} />)}</span>
                <span className="mt-1 block text-[11px] italic text-gray-400">“{c.cta}”</span>
              </span>
            </button>
          ))}
          <button type="button" onClick={make} disabled={busy || picked == null} className="flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-control bg-brand text-sm font-bold text-brand-fg disabled:opacity-60" data-testid="idea-concept-go">
            <SparkleIcon width="16" height="16" /> {busy ? 'Making the flyer…' : 'Make this flyer'}
          </button>
        </div>
      )}
      {error && (
        <div className="flex items-start gap-2 rounded-control bg-red-500/10 p-2 text-[13px] text-red-300" role="alert" data-testid="idea-concept-error">
          <WarnIcon width="16" height="16" className="mt-0.5 shrink-0" />
          <span className="flex-1">{error}</span>
          <button type="button" onClick={pitch && picked != null ? make : doPitch} className="shrink-0 font-semibold text-foreground underline">Retry</button>
        </div>
      )}
    </div>
  )
}

// Round 10: each lineup person (and the venue) as their name in type, their logo or their photo; saved pictures come from the
// profile (people_media), uploads are shrunk in the browser. "Save to profile" only shows when the server says this admin may
// overwrite it (the entertainer, their manager or an admin); otherwise an upload is used on this flyer only.
function MediaPicker({ form, busy, media, setMedia, venueMedia, setVenueMedia, venueName, bgMedia, setBgMedia }) {
  const [saved, setSaved] = useState({ available: null, people: [], venue: null })
  const [err, setErr] = useState('')
  const ids = form.lineup.map(p => p.id).filter(Boolean)
  useEffect(() => {
    let live = true
    if (!ids.length && !form.venue_id) return
    ideaPeopleMedia({ ids, venue_id: form.venue_id || null }).then(r => { if (live) setSaved(r) }).catch(() => { if (live) setSaved({ available: false, people: [], venue: null }) })
    return () => { live = false }
  }, [ids.join(','), form.venue_id])
  const pick = async (file, apply) => { setErr(''); try { apply(await shrinkImage(file)) } catch (e) { setErr(e.message) } }
  const seg = (on) => `min-h-[32px] flex-1 rounded-full px-2 text-[12px] font-semibold ${on ? 'bg-primary text-primary-foreground' : 'text-gray-300'}`
  const Row = ({ label, k, c = { mode: 'text' }, setC, savedRow, modes }) => {
    const savedUrl = c.mode === 'logo' ? savedRow?.logo_url : c.mode === 'photo' ? savedRow?.image_url : null
    const upd = (v) => setC({ ...c, ...v })
    return (
      <div className="space-y-1 rounded-control bg-black/20 p-2" data-testid={`idea-media-row-${k}`}>
        <div className="flex items-center gap-2">
          <span className="min-w-0 flex-1 truncate text-[13px] font-semibold">{label}</span>
          <div className="flex gap-1 rounded-full bg-raised p-0.5" role="radiogroup" aria-label={`${label} on the flyer`}>
            {modes.map(([m, l]) => <button key={m} type="button" role="radio" aria-checked={c.mode === m} disabled={busy} onClick={() => upd({ mode: m, src: m === 'text' ? undefined : (m === 'logo' ? savedRow?.logo_url : savedRow?.image_url) ? 'saved' : 'upload', url: m === 'logo' ? savedRow?.logo_url : savedRow?.image_url })} className={seg(c.mode === m)}>{l}</button>)}
          </div>
        </div>
        {c.mode !== 'text' && (
          <div className="flex flex-wrap items-center gap-2 text-[12px] text-gray-300">
            {savedUrl && <button type="button" disabled={busy} onClick={() => upd({ src: 'saved', url: savedUrl })} className={`flex items-center gap-1 rounded-full px-2 py-1 ring-1 ${c.src === 'saved' ? 'ring-primary' : 'ring-white/10'}`}><img src={savedUrl} alt="" className="h-6 w-6 rounded object-contain" />Saved</button>}
            <label className={`cursor-pointer rounded-full px-2 py-1 ring-1 ${c.src === 'upload' ? 'ring-primary' : 'ring-white/10'}`}>
              {c.data ? 'Replace upload' : `Upload ${c.mode === 'logo' ? 'PNG / SVG / JPEG' : 'photo'}`}
              <input type="file" accept={c.mode === 'logo' ? 'image/png,image/svg+xml,image/jpeg,image/webp' : 'image/jpeg,image/png,image/webp'} className="sr-only" disabled={busy} onChange={e => e.target.files?.[0] && pick(e.target.files[0], d => upd({ src: 'upload', data: d }))} />
            </label>
            {c.data && c.src === 'upload' && <img src={c.data} alt="" className="h-8 w-8 rounded object-contain" />}
            {c.mode === 'logo' && <label className="flex items-center gap-1"><input type="checkbox" checked={!!c.named} onChange={e => upd({ named: e.target.checked })} disabled={busy} />Logo shows the name (no caption)</label>}
            {c.src === 'upload' && c.data && savedRow?.can_edit && <label className="flex items-center gap-1"><input type="checkbox" checked={!!c.save} onChange={e => upd({ save: e.target.checked })} disabled={busy} />Save to profile for next time</label>}
            {c.src === 'upload' && c.data && savedRow && !savedRow.can_edit && <span className="text-gray-500">Used on this flyer only</span>}
          </div>
        )}
      </div>
    )
  }
  if (!form.lineup.length && !venueName) return null
  return (
    <details className="rounded-control bg-raised p-2" data-testid="idea-media">
      <summary className="cursor-pointer text-[13px] font-semibold text-gray-200">Names, logos &amp; photos <span className="font-normal text-gray-500">(each act as text, logo or photo; your own background)</span></summary>
      <div className="mt-2 space-y-2">
        {saved.available === false && <p className="text-[11px] text-gray-500">Saved logos / photos appear here once the people-media SQL is applied; uploads work now.</p>}
        {form.lineup.map(p => <Row key={p.id || p.name} k={p.id || p.name} label={p.name} c={media[p.id || p.name]} setC={v => setMedia(m => ({ ...m, [p.id || p.name]: v }))} savedRow={saved.people.find(x => x.id === p.id)} modes={MEDIA_CHOICES} />)}
        {venueName && <Row k="venue" label={`${venueName} (venue)`} c={venueMedia || undefined} setC={setVenueMedia} savedRow={saved.venue ? { logo_url: saved.venue.logo_url, can_edit: true } : null} modes={MEDIA_CHOICES.filter(([m]) => m !== 'photo')} />}
        <div className="flex flex-wrap items-center gap-2 text-[12px] text-gray-300">
          <label className="cursor-pointer rounded-full px-2 py-1 ring-1 ring-white/10">
            {bgMedia ? 'Replace my background' : 'Use my own photo / texture instead of AI art'}
            <input type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" disabled={busy} onChange={e => e.target.files?.[0] && pick(e.target.files[0], d => setBgMedia({ data: d, kind: 'photo' }))} />
          </label>
          {bgMedia && <><img src={bgMedia.data} alt="" className="h-8 w-8 rounded object-cover" /><label className="flex items-center gap-1"><input type="checkbox" checked={bgMedia.kind === 'texture'} onChange={e => setBgMedia({ ...bgMedia, kind: e.target.checked ? 'texture' : 'photo' })} disabled={busy} />It's a texture</label><button type="button" className="underline" onClick={() => setBgMedia(null)} disabled={busy}>Remove</button></>}
        </div>
        <p className="text-[11px] text-gray-500">Every act is still named: a small caption under each logo or photo, or the logo itself when it shows the name. Pictures are graded to the concept's medium.</p>
        {err && <p className="text-[12px] text-red-300" role="alert">{err}</p>}
      </div>
    </details>
  )
}

const DraftedLink = () => (
  <Link to="/me/events" className="mt-3 flex min-h-[44px] items-center justify-center gap-1.5 rounded-control bg-green-500/15 text-sm font-semibold text-green-300 ring-1 ring-green-500/30" data-testid="idea-drafted">
    <CheckIcon width="16" height="16" /> Drafted → view event
  </Link>
)

// "Publish as draft": the idea + this flyer become a HIDDEN event through the normal create path (/api/admin/ideas?action=publish).
// Nothing goes live; the admin reviews it under My events / Edit and un-hides it there.
function PublishDraft({ idea, flyerUrl, saved }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [match, setMatch] = useState(null)       // { eventId, message } when a look-alike event exists
  const [done, setDone] = useState(null)
  const st = publishState(idea, flyerUrl, saved)
  if (done || st.drafted) return done ? <DraftedLink /> : null
  if (!st.show) return null
  async function go(force = false) {
    setBusy(true); setError('')
    try {
      const r = await publishIdeaDraft({ id: idea.id, flyer_url: flyerUrl, force })
      setMatch(null); setDone(r)
    } catch (e) {
      if (e?.code === 'match') setMatch({ eventId: e.eventId, message: publishErrorText(e) })
      else setError(publishErrorText(e))
    } finally { setBusy(false) }
  }
  return (
    <div className="space-y-2 border-t border-white/5 pt-2" data-testid="idea-publish">
      <button type="button" onClick={() => go(false)} disabled={busy || st.disabled}
        className="flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-control bg-raised text-sm font-bold ring-1 ring-primary/40 disabled:opacity-50" data-testid="idea-publish-go">
        {busy ? 'Creating the draft…' : 'Publish as draft'}
      </button>
      <p className="text-[11px] text-gray-500">{st.hint || 'Makes a hidden event from this idea and flyer (title, date, venue, lineup only). Nothing goes live until you un-hide it in Edit.'}</p>
      {match && (
        <div className="space-y-2 rounded-control bg-amber-500/10 p-2 text-[13px] text-amber-200" role="alert" data-testid="idea-publish-match">
          <p>{match.message}</p>
          <div className="flex gap-2">
            {match.eventId && <Link to={`/e/${match.eventId}`} className="flex min-h-[40px] flex-1 items-center justify-center rounded-control bg-raised text-sm font-semibold text-foreground">Open it</Link>}
            <button type="button" onClick={() => go(true)} disabled={busy} className="flex min-h-[40px] flex-[1.4] items-center justify-center rounded-control bg-raised text-sm font-semibold text-foreground disabled:opacity-50">Separate draft anyway</button>
          </div>
        </div>
      )}
      {error && (
        <div className="flex items-start gap-2 rounded-control bg-red-500/10 p-2 text-[13px] text-red-300" role="alert" data-testid="idea-publish-error">
          <WarnIcon width="16" height="16" className="mt-0.5 shrink-0" />
          <span className="flex-1">{error}</span>
          <button type="button" onClick={() => go(false)} className="shrink-0 font-semibold text-foreground underline">Retry</button>
        </div>
      )}
    </div>
  )
}

const input = 'min-h-[44px] w-full rounded-control bg-raised px-3 text-base outline-none ring-1 ring-transparent focus:ring-primary/60'

function EditIdea({ idea, options, addOption, onDone }) {
  const [form, setForm] = useState({ title: idea.title, idea_date: idea.idea_date || '', venue_id: idea.venue_id || '', lineup: idea.lineup || [], themes: (idea.themes || []).join(', ') })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const set = (k, v) => setForm(f => ({ ...f, [k]: v }))
  async function save() {
    const patch = ideaPatch(idea, form)
    if (!Object.keys(patch).length) { onDone(false); return }
    setBusy(true); setError('')
    try { await updateEventIdea(idea.id, null, patch); onDone(true) } catch (e) { setError(ideaErrorText(e)) } finally { setBusy(false) }
  }
  return (
    <div className="mt-3 space-y-2" data-testid="idea-edit-form">
      <input value={form.title} onChange={e => set('title', e.target.value.slice(0, 140))} aria-label="Title" className={input} />
      <div className="space-y-2">
        <input type="date" value={form.idea_date} onChange={e => set('idea_date', e.target.value)} aria-label="Date" className={input} />
        <VenuePicker value={form.venue_id} onChange={v => set('venue_id', v)} options={options} addOption={addOption} current={idea.venue_id ? { id: idea.venue_id, name: idea.venue } : null} />
      </div>
      <PeoplePicker value={form.lineup} onChange={v => set('lineup', v)} options={options} addOption={addOption} />
      <input value={form.themes} onChange={e => set('themes', e.target.value)} placeholder="Themes, comma separated" aria-label="Themes" className={input} />
      <div className="flex gap-2">
        <button type="button" onClick={() => onDone(false)} disabled={busy} className="min-h-[44px] flex-1 rounded-control bg-raised font-semibold disabled:opacity-50">Cancel</button>
        <button type="button" onClick={save} disabled={busy} className="min-h-[44px] flex-[1.4] rounded-control bg-brand font-bold text-brand-fg disabled:opacity-50" data-testid="idea-edit-save">{busy ? 'Saving…' : 'Save changes'}</button>
      </div>
      {error && <p className="text-sm text-red-400" role="alert">{error}</p>}
    </div>
  )
}

const LOCK_LABEL = { title: 'title', date: 'date', date_from: 'date range', date_to: 'date range', weekday: 'weekday', venue_id: 'venue', people: 'lineup', themes: 'themes' }
const small = 'min-h-[40px] rounded-control bg-raised px-3 text-sm font-semibold disabled:opacity-50'

// Venue select with "+ New venue" (name, address, city). The database dedupes: an existing match is picked, a near match asks first.
function VenuePicker({ value, onChange, options, addOption, current }) {
  const [adding, setAdding] = useState(false)
  const [f, setF] = useState({ name: '', address: '', city: 'Detroit' })
  const [state, setState] = useState({ busy: false, near: null, error: '', note: '' })
  async function create(force) {
    setState({ busy: true, near: null, error: '', note: '' })
    try {
      const r = await createIdeaVenue(f, force)
      if (r.status === 'near') { setState({ busy: false, near: r.candidates, error: '', note: '' }); return }
      const v = r.venue
      addOption('venues', { id: v.id, name: v.name, city: v.city, address: v.address, aliases: v.aliases || [] })
      onChange(v.id); setAdding(false); setF({ name: '', address: '', city: 'Detroit' })
      setState({ busy: false, near: null, error: '', note: r.status === 'exists' ? `${v.name} is already listed, picked it.` : `Added ${v.name}.` })
    } catch (e) { setState({ busy: false, near: null, error: ideaErrorText(e), note: '' }) }
  }
  return (
    <div className="w-full space-y-2">
      <select value={value} onChange={e => { if (e.target.value === '__new') setAdding(true); else onChange(e.target.value) }} aria-label="Venue" className={input}>
        <option value="">{options ? 'No venue' : 'Loading venues…'}</option>
        {current && !options && <option value={current.id}>{current.name}</option>}
        {(options?.venues || []).map(v => <option key={v.id} value={v.id}>{v.name}{v.city ? ` (${v.city})` : ''}</option>)}
        {options && <option value="__new">+ New venue…</option>}
      </select>
      {adding && (
        <div className="space-y-2 rounded-control bg-black/20 p-2" data-testid="venue-add">
          <input value={f.name} onChange={e => setF({ ...f, name: e.target.value.slice(0, 120) })} placeholder="Venue name" aria-label="New venue name" className={input} />
          <input value={f.address} onChange={e => setF({ ...f, address: e.target.value.slice(0, 200) })} placeholder="Street address" aria-label="New venue address" className={input} />
          <input value={f.city} onChange={e => setF({ ...f, city: e.target.value.slice(0, 80) })} placeholder="City" aria-label="New venue city" className={input} />
          {state.near && (
            <div className="text-[12px] text-amber-300">
              Did you mean {state.near.slice(0, 3).map(c => (
                <button key={c.id} type="button" className="underline" onClick={() => { addOption('venues', c); onChange(c.id); setAdding(false); setState({ busy: false, near: null, error: '', note: '' }) }}>{c.name}{c.city ? ` (${c.city})` : ''}</button>
              )).reduce((a, b) => [a, ', ', b])}?
              <button type="button" onClick={() => create(true)} className="ml-2 font-semibold text-foreground underline">Create anyway</button>
            </div>
          )}
          <div className="flex gap-2">
            <button type="button" onClick={() => { setAdding(false); setState({ busy: false, near: null, error: '', note: '' }) }} className={`${small} flex-1`}>Cancel</button>
            <button type="button" onClick={() => create(false)} disabled={state.busy || f.name.trim().length < 2 || !f.city.trim()} className={`${small} flex-1 bg-primary text-primary-foreground`}>{state.busy ? 'Checking…' : 'Add venue'}</button>
          </div>
        </div>
      )}
      {state.error && <p className="text-[12px] text-red-400" role="alert">{state.error}</p>}
      {state.note && <p className="text-[12px] text-gray-400" role="status">{state.note}</p>}
    </div>
  )
}

// Lineup chips + search (name or alias) with "+ Add new" (name, type) when nobody matches well.
function PeoplePicker({ value, onChange, options, addOption }) {
  const [q, setQ] = useState('')
  const [type, setType] = useState('dj')
  const [state, setState] = useState({ busy: false, near: null, error: '', note: '' })
  const matches = searchPeople(options?.people, q, value.map(p => p.id))
  const add = (p) => { onChange([...value, { id: p.id, name: p.name }].slice(0, 12)); setQ(''); setState({ busy: false, near: null, error: '', note: '' }) }
  async function create(force) {
    setState({ busy: true, near: null, error: '', note: '' })
    try {
      const r = await createIdeaPerson(q.trim(), type, force)
      if (r.status === 'near') { setState({ busy: false, near: r.candidates, error: '', note: '' }); return }
      const p = r.person
      addOption('people', { id: p.id, name: p.name, type: p.type, aliases: p.aliases || [], events: 0 })
      add(p)
      setState({ busy: false, near: null, error: '', note: r.status === 'exists' ? `${p.name} is already listed, added them.` : `Added ${p.name} as a new ${type}.` })
    } catch (e) { setState({ busy: false, near: null, error: ideaErrorText(e), note: '' }) }
  }
  return (
    <div className="space-y-2">
      {value.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {value.map(p => (
            <button key={p.id} type="button" onClick={() => onChange(value.filter(x => x.id !== p.id))} className="flex items-center gap-1 rounded-full bg-raised px-2.5 py-1 text-[12px]" aria-label={`Remove ${p.name}`}>
              {p.name} <CloseIcon width="12" height="12" />
            </button>
          ))}
        </div>
      )}
      <input value={q} onChange={e => { setQ(e.target.value.slice(0, 80)); setState({ busy: false, near: null, error: '', note: '' }) }} placeholder={options ? 'Add a DJ or entertainer' : 'Loading people…'} aria-label="Add to lineup" className={input} />
      {(matches.length > 0 || q.trim().length >= 2) && (
        <ul className="rounded-control bg-raised p-1">
          {matches.map(p => (
            <li key={p.id}><button type="button" onClick={() => add(p)} className="w-full rounded px-2 py-2 text-left text-sm hover:bg-black/20">
              {p.name} <span className="text-[11px] text-gray-500">{p.type} · {p.events || 0} events</span></button></li>
          ))}
          {options && q.trim().length >= 2 && (
            <li className="flex items-center gap-2 px-2 py-1" data-testid="person-add">
              <span className="min-w-0 flex-1 truncate text-sm">+ New: “{q.trim()}”</span>
              <select value={type} onChange={e => setType(e.target.value)} aria-label="Type" className="min-h-[36px] rounded-control bg-black/20 px-2 text-sm">
                {PERSON_TYPES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
              </select>
              <button type="button" onClick={() => create(false)} disabled={state.busy} className={`${small} bg-primary text-primary-foreground`}>{state.busy ? '…' : 'Add'}</button>
            </li>
          )}
        </ul>
      )}
      {state.near && (
        <p className="text-[12px] text-amber-300">Similar names already listed: {state.near.slice(0, 3).map(c => (
          <button key={c.id} type="button" className="underline" onClick={() => add(c)}>{c.name}</button>
        )).reduce((a, b) => [a, ', ', b])}. <button type="button" onClick={() => create(true)} className="font-semibold text-foreground underline">Create “{q.trim()}” anyway</button></p>
      )}
      {state.error && <p className="text-[12px] text-red-400" role="alert">{state.error}</p>}
      {state.note && <p className="text-[12px] text-gray-400" role="status">{state.note}</p>}
    </div>
  )
}

// "New idea": any or none of these; Grok fills the rest from the event history and the idea is saved as New, then opened for edits.
function SeedForm({ options, addOption, onCancel, onDone }) {
  const [f, setF] = useState({ description: '', title: '', dateMode: 'any', date: '', date_from: '', date_to: '', weekday: '', venue_id: '', people: [], themes: '' })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const set = (k, v) => setF(x => ({ ...x, [k]: v }))
  async function go() {
    setBusy(true); setError('')
    try { onDone(await seedIdea(seedBody(f))) } catch (e) { setError(seedErrorText(e)); setBusy(false) }
  }
  const modes = [['any', 'Any date'], ['exact', 'Date'], ['range', 'Range'], ['weekday', 'Weekday']]
  return (
    <div className="card space-y-2 p-4" data-testid="idea-seed-form">
      <p className="font-semibold">New idea</p>
      <p className="text-[12px] text-gray-400">Fill in as much or as little as you like. Grok fills in the rest from your event history. What you enter is kept as is.</p>
      <textarea value={f.description} onChange={e => set('description', e.target.value.slice(0, 600))} rows={3} placeholder="Describe it (optional), e.g. old school R&B night in February at Club Caribbean" aria-label="Description" className={`${input} py-2`} />
      <input value={f.title} onChange={e => set('title', e.target.value.slice(0, 140))} placeholder="Title (optional)" aria-label="Seed title" className={input} />
      <div className="flex gap-1 rounded-full bg-raised p-1">
        {modes.map(([k, l]) => (
          <button key={k} type="button" onClick={() => set('dateMode', k)} className={`min-h-[36px] flex-1 rounded-full text-[13px] font-semibold ${f.dateMode === k ? 'bg-primary text-primary-foreground' : 'text-gray-300'}`}>{l}</button>
        ))}
      </div>
      {f.dateMode === 'exact' && <input type="date" value={f.date} onChange={e => set('date', e.target.value)} aria-label="Seed date" className={input} />}
      {f.dateMode === 'range' && (
        <div className="flex gap-2">
          <input type="date" value={f.date_from} onChange={e => set('date_from', e.target.value)} aria-label="From" className={input} />
          <input type="date" value={f.date_to} onChange={e => set('date_to', e.target.value)} aria-label="To" className={input} />
        </div>
      )}
      {f.dateMode === 'weekday' && (
        <select value={f.weekday} onChange={e => set('weekday', e.target.value)} aria-label="Weekday" className={input}>
          <option value="">Pick a day</option>
          {DOW_SHORT.map((d, i) => <option key={d} value={i}>{d}</option>)}
        </select>
      )}
      <VenuePicker value={f.venue_id} onChange={v => set('venue_id', v)} options={options} addOption={addOption} current={null} />
      <PeoplePicker value={f.people} onChange={v => set('people', v)} options={options} addOption={addOption} />
      <input value={f.themes} onChange={e => set('themes', e.target.value)} placeholder="Themes, comma separated (optional)" aria-label="Seed themes" className={input} />
      <div className="flex gap-2">
        <button type="button" onClick={onCancel} disabled={busy} className="min-h-[44px] flex-1 rounded-control bg-raised font-semibold disabled:opacity-50">Cancel</button>
        <button type="button" onClick={go} disabled={busy} className="min-h-[44px] flex-[1.4] rounded-control bg-brand font-bold text-brand-fg disabled:opacity-50" data-testid="idea-seed-go">{busy ? 'Grok is building it… (~20 s)' : 'Generate idea'}</button>
      </div>
      {error && <p className="text-sm text-red-400" role="alert">{error}</p>}
    </div>
  )
}
