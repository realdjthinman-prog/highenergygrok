import { useState, useEffect, useRef } from 'react'
import { supabase } from '../lib/supabase'
import { useNavigate } from 'react-router-dom'
import { formInstants } from '../lib/tz'
import MatchPanel from '../components/EntityMatch'
import { flyerPeople, initialSelections, publishPayload, unresolved } from '../lib/matching'

// Small badge shown next to the date when the analysis inferred the year or wants a second look
function DateBadge({ meta }) {
  if (!meta || (!meta.needs_review && !meta.year_inferred)) return null
  const check = meta.needs_review
  return (
    <span title={(meta.warnings || []).join('\n')} className={`text-xs px-2 py-0.5 rounded-full ${check ? 'bg-amber-500/20 text-amber-400' : 'bg-raised text-gray-300'}`}>
      {check ? 'Check date' : 'Year inferred'}
    </span>
  )
}

function Stepper({ current }) {
  // Visual steps: 1 Upload, 2 Analyze, 3 Review. Internal form edit is a sub-view of Review.
  const visual = current === 3 ? 3 : current === 4 ? 3 : current
  const items = [
    { n: 1, label: 'Upload' },
    { n: 2, label: 'Analyze' },
    { n: 3, label: 'Review' },
  ]
  return (
    <ol className="flex items-center gap-2 mb-6" aria-label="Create event steps">
      {items.map((s, i) => {
        const done = visual > s.n
        const active = visual === s.n
        return (
          <li key={s.n} className="flex items-center gap-2 flex-1">
            <span
              className={`flex items-center justify-center w-7 h-7 rounded-full text-xs font-semibold shrink-0 ${
                active ? 'bg-brand text-brand-fg' : done ? 'bg-brand/25 text-brand' : 'bg-raised text-gray-400'
              }`}
              aria-current={active ? 'step' : undefined}
            >
              {done ? '✓' : s.n}
            </span>
            <span className={`text-xs sm:text-sm ${active ? 'text-white font-medium' : 'text-gray-400'}`}>{s.label}</span>
            {i < items.length - 1 && <span className={`flex-1 h-px ${done ? 'bg-brand/40' : 'bg-raised'}`} />}
          </li>
        )
      })}
    </ol>
  )
}

function Field({ id, label, children }) {
  return (
    <div>
      <label htmlFor={id} className="block text-xs font-medium text-gray-400 mb-1.5">{label}</label>
      {children}
    </div>
  )
}

function isImageFile(f) {
  if (f.type && f.type.startsWith('image/')) return true
  return /\.(jpe?g|png|gif|webp|heic|heif|avif)$/i.test(f.name || '')
}

const inputClass = 'w-full bg-raised rounded-control px-4 py-3 text-white placeholder:text-gray-500 [color-scheme:dark]'

// Reasons the date/time/price block should be double-checked by a human (drives the amber highlights)
export function reviewFlags(meta, tiers) {
  const flags = []
  if (!meta) return flags
  if (meta.year_inferred) flags.push('Year was not printed on the flyer; it was inferred. Confirm the year.')
  if (!meta.tz) flags.push('No time zone could be determined from the address. Set the venue address or confirm the time zone.')
  else if (meta.tz_source && !['geocoded', 'provided'].includes(meta.tz_source)) flags.push(`Time zone ${meta.tz} is an estimate (${meta.tz_source}). Confirm it.`)
  if (meta.is_range) flags.push('Flyer lists a date range; only the first day is filled in.')
  else if (meta.date_count > 1) flags.push(`Flyer lists ${meta.date_count} dates; only the first is filled in.`)
  if (meta.recurring) flags.push(`Recurring event ("${meta.recurring}"); confirm the date.`)
  if (meta.needs_review) flags.push('Date analysis asked for review.')
  if (tiers.some(t => !String(t.name || '').trim())) flags.push('A ticket tier has no label; type the exact label from the flyer.')
  for (const w of meta.warnings || []) if (!flags.includes(w)) flags.push(w)
  return flags
}

// Model confidence below this (per field) is highlighted for review
const LOW_CONF = 0.7

export default function CreateEvent() {
  const nav = useNavigate()
  const [step, setStep] = useState(1)
  const [file, setFile] = useState(null)
  const [preview, setPreview] = useState(null)
  const [analyzing, setAnalyzing] = useState(false)
  const [dragOver, setDragOver] = useState(false)
  const [form, setForm] = useState({
    title: '', event_date: '', start_time: '', end_time: '',
    venue: '', venue_address: '', city: '', state: '',
    description: '', ticket_url: '', age_restriction: '', dress_code: '',
    category: '', promoter: ''
  })
  const [tiers, setTiers] = useState([{ name: 'General Admission', price: 0, quantity: 100 }])
  const [entertainers, setEntertainers] = useState([])
  const [promoters, setPromoters] = useState([])
  const [hosts, setHosts] = useState([])
  const [sponsors, setSponsors] = useState([])
  const [igTags, setIgTags] = useState([])
  const [genreTags, setGenreTags] = useState([])
  // Organizers/entertainers the flyer analysis saw (text or logo) but was not sure enough to fill in: one tap to add.
  const [suggestions, setSuggestions] = useState({ promoters: [], entertainers: [], hosts: [], sponsors: [] })
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [partial, setPartial] = useState(false)
  const [dateMeta, setDateMeta] = useState(null)
  // Venue / people matching (match_entities): selections the user can override, the AI values (for flyer_corrections),
  // and the venue fields the current venue match was made for (re-checked when the user edits them).
  const [matchStatus, setMatchStatus] = useState('idle') // idle | loading | ready | unavailable
  const [selections, setSelections] = useState({ venue: null, people: [] })
  const [original, setOriginal] = useState(null)
  const [matchedVenueKey, setMatchedVenueKey] = useState('')
  const previewRef = useRef(null)
  const libraryRef = useRef(null)
  const cameraRef = useRef(null)

  useEffect(() => {
    previewRef.current = preview
  }, [preview])

  useEffect(() => {
    return () => {
      if (previewRef.current) URL.revokeObjectURL(previewRef.current)
    }
  }, [])

  async function handleFile(f) {
    if (!f) return
    if (!isImageFile(f)) {
      setError('Please choose an image file (photo or flyer).')
      return
    }
    if (previewRef.current) URL.revokeObjectURL(previewRef.current)
    const url = URL.createObjectURL(f)
    previewRef.current = url
    setFile(f)
    setPreview(url)
    setStep(2)
    await analyzeFlyer(f)
  }

  function onFile(e) {
    const f = e.target.files?.[0]
    e.target.value = ''
    if (f) handleFile(f)
  }

  function onDrop(e) {
    e.preventDefault()
    setDragOver(false)
    const f = e.dataTransfer.files?.[0]
    if (f) handleFile(f)
  }

  async function analyzeFlyer(imageFile) {
    setAnalyzing(true)
    setError('')
    setPartial(false)
    setDateMeta(null)
    setSelections({ venue: null, people: [] })
    setMatchStatus('idle')
    setOriginal(null)
    try {
      const base64 = await new Promise((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => resolve(reader.result.split(',')[1])
        reader.onerror = reject
        reader.readAsDataURL(imageFile)
      })

      const url = 'https://amcigukirevotwxzjlxq.supabase.co/functions/v1/analyse-flyer'
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': 'Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImFtY2lndWtpcmV2b3R3eHpqbHhxIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTYyMjUwNjEsImV4cCI6MjExMTgwMTA2MX0.DLDRTK-UClUhHWiVNV2yNPXPedlI1ul4Y9puQSgCJxA',
          'apikey': 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImFtY2lndWtpcmV2b3R3eHpqbHhxIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTYyMjUwNjEsImV4cCI6MjExMTgwMTA2MX0.DLDRTK-UClUhHWiVNV2yNPXPedlI1ul4Y9puQSgCJxA'
        },
        body: JSON.stringify({ imageBase64: base64, mimeType: imageFile.type || 'image/jpeg' })
      })

      const text = await res.text()
      if (!res.ok) throw new Error(`Function returned ${res.status}: ${text}`)
      const data = JSON.parse(text)
      if (data.error) throw new Error(data.error)

      const nextForm = {
        title: data.title || '',
        event_date: data.event_date || '',
        start_time: data.start_time || '',
        end_time: data.end_time || '',
        venue: data.venue || '',
        venue_address: data.venue_address || '',
        city: data.city || '',
        state: data.state || '',
        description: data.description || '',
        ticket_url: data.ticket_url || '',
        age_restriction: data.age_restriction || '',
        dress_code: data.dress_code || '',
        category: data.category || '',
        promoter: Array.isArray(data.promoters) ? data.promoters[0] || '' : (data.promoter || '')
      }
      setForm(nextForm)
      setOriginal(nextForm)

      if (Array.isArray(data.ticket_pricing_tiers) && data.ticket_pricing_tiers.length) setTiers(data.ticket_pricing_tiers)
      if (Array.isArray(data.entertainers)) setEntertainers(data.entertainers)
      if (Array.isArray(data.promoters)) setPromoters(data.promoters)
      if (Array.isArray(data.hosts)) setHosts(data.hosts)
      if (Array.isArray(data.sponsors)) setSponsors(data.sponsors)
      if (Array.isArray(data.ig_tags)) setIgTags(data.ig_tags)
      if (Array.isArray(data.genre_tags)) setGenreTags(data.genre_tags)
      setSuggestions({ promoters: [], entertainers: [], hosts: [], sponsors: [], ...(data.suggestions && typeof data.suggestions === 'object' ? data.suggestions : {}) })

      setDateMeta({
        raw_date_text: data.raw_date_text || '',
        tz: data.tz || null,
        tz_source: data.tz_source || null,
        needs_review: !!data.needs_review,
        year_inferred: !!data.year_inferred,
        is_range: !!data.date_info?.is_range,
        date_count: Array.isArray(data.date_info?.dates) ? data.date_info.dates.length : 0,
        recurring: data.date_info?.recurring || null,
        ticket_price_raw: data.ticket_price_raw || '',
        confidence: data.confidence && typeof data.confidence === 'object' ? data.confidence : {},
        table_reservation_info: data.table_reservation_info || null,
        warnings: Array.isArray(data.warnings) ? data.warnings : []
      })
      setPartial(!!data._partial)
      await applyMatches(data, nextForm)
      // Review-first: skip the long form so the user can confirm and publish immediately
      setStep(4)
    } catch (err) {
      setError(err.message || 'Analysis failed')
      // Stay on the analyze step with retry — do not dump an empty form
    } finally {
      setAnalyzing(false)
    }
  }

  const venueKey = (f) => [f.venue, f.venue_address, f.city, f.state].map(x => String(x || '').trim().toLowerCase()).join('|')
  const venueInput = (f) => (String(f.venue || '').trim() || String(f.venue_address || '').trim())
    ? { name: f.venue || null, address: f.venue_address || null, city: f.city || null, state: f.state || null }
    : null

  // Matches come from analyse-flyer (`matches`). If that is missing (older deployment, or the function could not reach
  // the database) the page asks match_entities directly; if that fails too, everything is published as new.
  async function applyMatches(data, f) {
    const people = flyerPeople({ entertainers: data.entertainers, hosts: data.hosts, promoters: data.promoters })
    let matches = data.matches && typeof data.matches === 'object' ? data.matches : null
    if (!matches) {
      setMatchStatus('loading')
      const { data: m, error: mErr } = await supabase.rpc('match_entities', {
        p_venue: venueInput(f),
        p_people: people.map(p => (p.type ? { name: p.name, role: p.role, type: p.type } : { name: p.name, role: p.role })),
      })
      if (!mErr && m) matches = m
    }
    setSelections(initialSelections(matches, people))
    setMatchedVenueKey(venueKey(f))
    setMatchStatus(matches ? 'ready' : 'unavailable')
  }

  // The user changed the venue fields (or typed them in manually): match the venue again before review.
  async function recheckVenue() {
    if (venueKey(form) === matchedVenueKey) return
    const input = venueInput(form)
    setMatchedVenueKey(venueKey(form))
    if (!input) { setSelections(s => ({ ...s, venue: null })); return }
    setMatchStatus('loading')
    const { data: m, error: mErr } = await supabase.rpc('match_entities', { p_venue: input, p_people: [] })
    if (mErr || !m) { setSelections(s => ({ ...s, venue: null })); setMatchStatus('unavailable'); return }
    setSelections(s => ({ ...s, venue: initialSelections(m, []).venue }))
    setMatchStatus('ready')
  }

  async function goToReview() {
    setStep(4)
    await recheckVenue()
  }

  // Add a suggested name (organizer / entertainer) the user confirmed. People are matched again so the new one gets
  // the same link-or-new choice as the rest; earlier choices are kept.
  async function addSuggestion(field, name) {
    const lists = { promoters, entertainers, hosts }
    if (field === 'sponsors') {
      setSponsors(prev => (prev.includes(name) ? prev : [...prev, name]))
    } else {
      const next = { ...lists, [field]: lists[field].includes(name) ? lists[field] : [...lists[field], name] }
      if (field === 'promoters') { setPromoters(next.promoters); if (!form.promoter) updateField('promoter', name) }
      if (field === 'entertainers') setEntertainers(next.entertainers)
      if (field === 'hosts') setHosts(next.hosts)
      const people = flyerPeople(next)
      const prior = selections.people
      let matches = null
      const { data: m, error: mErr } = await supabase.rpc('match_entities', {
        p_venue: null,
        p_people: people.map(p => (p.type ? { name: p.name, role: p.role, type: p.type } : { name: p.name, role: p.role }))
      })
      if (!mErr && m) matches = m
      const fresh = initialSelections(matches, people).people
      setSelections(s => ({
        ...s,
        people: fresh.map(f => prior.find(o => o.name === f.name && o.role === f.role) || f)
      }))
    }
    setSuggestions(prev => ({ ...prev, [field]: (prev[field] || []).filter(x => x.name !== name) }))
  }

  const setVenueSel = (next) => setSelections(s => ({ ...s, venue: next }))
  const setPersonSel = (i, next) => setSelections(s => ({ ...s, people: s.people.map((p, j) => (j === i ? next : p)) }))
  const matchPanel = (
    <MatchPanel status={matchStatus} selections={selections} venueLabel={form.venue || form.venue_address} onVenue={setVenueSel} onPerson={setPersonSel} />
  )

  const flags = reviewFlags(dateMeta, tiers)
  const lowConf = (key) => typeof dateMeta?.confidence?.[key] === 'number' && dateMeta.confidence[key] < LOW_CONF
  const hl = (on) => (on ? 'ring-2 ring-amber-400' : '')
  const lowKeys = Object.keys(dateMeta?.confidence || {}).filter(lowConf)
  const dateNeedsCheck = !!dateMeta && (dateMeta.year_inferred || dateMeta.needs_review || lowConf('date_info') || dateMeta.is_range || dateMeta.date_count > 1 || !!dateMeta.recurring)
  const reviewCount = flags.length + lowKeys.length + (partial ? 1 : 0)

  function updateField(key, value) { setForm(prev => ({ ...prev, [key]: value })) }

  function updateTier(i, field, value) {
    const next = [...tiers]
    next[i][field] = field === 'name' ? value : Number(value)
    setTiers(next)
  }

  async function publish() {
    if (!file) return setError('Flyer is required')
    if (matchStatus === 'loading') return setError('Still checking saved venues and people. Try again in a moment.')
    const pending = unresolved(selections)
    if (pending.length) return setError(`Pick a match (or "New") for: ${pending.join(', ')}`)
    setLoading(true)
    setError('')
    try {
      const ext = file.name.split('.').pop()
      const path = `${Date.now()}-${Math.random().toString(36).slice(2)}.${ext}`
      const { error: upErr } = await supabase.storage.from('flyers').upload(path, file)
      if (upErr) throw upErr
      const { data: urlData } = supabase.storage.from('flyers').getPublicUrl(path)

      const { startsAt, endsAt } = formInstants(form.event_date, form.start_time, form.end_time, dateMeta?.tz)

      const event = {
        title: form.title,
        description: form.description || null,
        flyer_url: urlData.publicUrl,
        venue: form.venue,
        venue_address: form.venue_address || null,
        event_date: form.event_date,
        start_time: form.start_time || null,
        end_time: form.end_time || null,
        raw_date_text: dateMeta?.raw_date_text || null,
        event_tz: dateMeta?.tz || null,
        starts_at: startsAt,
        ends_at: endsAt,
        needs_review: !!dateMeta?.needs_review,
        ticket_url: form.ticket_url || null,
        ticket_pricing_tiers: tiers,
        ticketing_mode: tiers.some(t => t.price > 0) ? 'in_app' : 'display',
        status: 'active',
        promoter: form.promoter || (promoters[0] || null),
        performers: entertainers.length ? entertainers : null,
        age_restriction: form.age_restriction || null,
        dress_code: form.dress_code || null,
        category: form.category || null,
        city: form.city || null,
        state: form.state || null,
        hosts: hosts.length ? hosts : null,
        sponsors: sponsors.length ? sponsors : null,
        ig_tags: igTags.length ? igTags : null,
        genre_tags: genreTags.length ? genreTags : null
      }

      // One transaction: venue (linked or new), event, people + event_people, and the AI-vs-form corrections.
      const people = flyerPeople({ entertainers, hosts, promoters })
      const args = publishPayload({ event, form, tz: dateMeta?.tz, selections, people, original })
      const { data: published, error: pubErr } = await supabase.rpc('publish_event', args)
      if (pubErr) throw pubErr
      nav(published?.event_id ? `/?focus=${encodeURIComponent(published.event_id)}` : '/')
    } catch (err) {
      setError(err.message || 'Failed to create event')
    } finally {
      setLoading(false)
    }
  }

  function ReviewFlagsBanner({ compact }) {
    if (flags.length === 0 && lowKeys.length === 0 && !partial) return null
    return (
      <div className="border border-amber-500/50 bg-amber-500/10 rounded-control p-3 text-xs text-amber-300 space-y-1" data-testid="review-flags">
        <p className="font-medium">Please check before publishing</p>
        {compact ? (
          <p>⚠ {reviewCount} item(s) flagged for review. Use Edit to review them before publishing.</p>
        ) : (
          <ul className="list-disc pl-4">
            {partial && <li>Some fields may be incomplete — please review.</li>}
            {flags.map((f, i) => <li key={i}>{f}</li>)}
            {lowKeys.length > 0 && <li>Low confidence: {lowKeys.map(k => k.replace(/_/g, ' ')).join(', ')}</li>}
          </ul>
        )}
      </div>
    )
  }

  const suggestionRows = [['promoters', 'Organizer?'], ['entertainers', 'Entertainer?'], ['hosts', 'Host?'], ['sponsors', 'Sponsor?']]
    .flatMap(([field, label]) => (suggestions[field] || []).map(sg => ({ field, label, sg })))
  const peopleLines = (
    <>
      {suggestionRows.length > 0 && (
        <div className="space-y-1.5" data-testid="people-suggestions">
          <p className="text-xs text-gray-400">Spotted on the flyer, not sure enough to fill in:</p>
          <div className="flex flex-wrap gap-2">
            {suggestionRows.map(({ field, label, sg }) => (
              <button
                key={`${field}:${sg.name}`}
                type="button"
                onClick={() => addSuggestion(field, sg.name)}
                title={sg.evidence || ''}
                className="min-h-[40px] px-3 rounded-control bg-raised text-sm text-left"
              >
                <span className="text-gray-400">{label} </span>{sg.name}
                <span className="text-gray-500"> · {sg.source === 'logo' ? 'logo' : sg.source === 'both' ? 'text + logo' : 'text'} · + Add</span>
              </button>
            ))}
          </div>
        </div>
      )}
      {matchPanel}
      {sponsors.length > 0 && <div className="text-sm"><span className="text-gray-400">Sponsors: </span>{sponsors.join(', ')}</div>}
      {igTags.length > 0 && <div className="text-sm"><span className="text-gray-400">IG: </span>{igTags.map(t => '@' + t).join(' ')}</div>}
      {genreTags.length > 0 && <div className="text-sm"><span className="text-gray-400">Genres: </span>{genreTags.join(', ')}</div>}
    </>
  )

  return (
    <div className="max-w-2xl mx-auto pb-8">
      <h1 className="text-2xl sm:text-3xl font-bold text-brand mb-1">Create Event</h1>
      <p className="text-gray-400 mb-4 text-sm">Upload a flyer and we&apos;ll extract the event details.</p>
      <Stepper current={step} />

      <input
        ref={libraryRef}
        id="flyer-library"
        type="file"
        accept="image/*,.heic,.heif"
        className="sr-only"
        onChange={onFile}
      />
      <input
        ref={cameraRef}
        id="flyer-camera"
        type="file"
        accept="image/*"
        capture="environment"
        className="sr-only"
        onChange={onFile}
      />

      {step === 1 && (
        <div className="space-y-4">
          <div
            role="button"
            tabIndex={0}
            onClick={() => libraryRef.current?.click()}
            onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); libraryRef.current?.click() } }}
            onDragOver={e => { e.preventDefault(); setDragOver(true) }}
            onDragLeave={() => setDragOver(false)}
            onDrop={onDrop}
            className={`border-2 border-dashed rounded-card p-10 sm:p-12 text-center cursor-pointer transition-colors ${
              dragOver ? 'border-brand bg-brand/10' : 'border-brand/50 bg-surface'
            }`}
          >
            <p className="text-xl">Drop a flyer here, or tap to choose one</p>
            <p className="text-gray-400 mt-2 text-sm">JPG, PNG, WEBP, or HEIC. Portrait 4:5 looks best.</p>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => cameraRef.current?.click()}
              className="px-4 min-h-[48px] bg-raised rounded-control text-sm font-medium"
            >
              Take photo
            </button>
            <button
              type="button"
              onClick={() => libraryRef.current?.click()}
              className="px-4 min-h-[48px] bg-brand text-brand-fg rounded-control text-sm font-bold"
            >
              Choose photo
            </button>
          </div>
          {error && <p className="text-red-400 text-sm">{error}</p>}
        </div>
      )}

      {step === 2 && (
        <div className="text-center py-12">
          {preview && <img src={preview} alt="Flyer preview" className="w-full max-h-64 object-contain rounded-control bg-surface mb-6" />}
          {analyzing ? (
            <>
              <div className="mx-auto mb-4 w-10 h-10 rounded-full border-2 border-brand border-t-transparent animate-spin" aria-hidden="true" />
              <p className="text-xl">Reading your flyer…</p>
              <p className="text-gray-400 mt-2 text-sm">Extracting title, tiers, people, venue and details</p>
              <p className="mt-4 text-brand animate-pulse">Analyzing with Grok…</p>
            </>
          ) : (
            <>
              <p className="text-xl text-red-300">Couldn&apos;t read that flyer</p>
              {error && <p className="mt-3 text-red-400 text-sm max-w-md mx-auto break-words">{error}</p>}
              <div className="mt-6 flex flex-col sm:flex-row gap-3 justify-center">
                <button type="button" onClick={() => file && analyzeFlyer(file)} className="px-6 py-3 bg-brand text-brand-fg rounded-control font-semibold">
                  Try again
                </button>
                <button type="button" onClick={() => { setError(''); setStep(3) }} className="px-6 py-3 bg-raised rounded-control">
                  Enter details manually
                </button>
                <button type="button" onClick={() => { setError(''); setStep(1) }} className="px-6 py-3 bg-raised rounded-control">
                  Choose another flyer
                </button>
              </div>
            </>
          )}
        </div>
      )}

      {step === 3 && (
        <div className="space-y-5">
          {partial && <p className="text-amber-400 text-sm">Some fields may be incomplete — please review.</p>}
          {preview && <img src={preview} alt="Flyer preview" className="w-full max-h-80 object-contain rounded-control bg-surface" />}

          <Field id="title" label="Event title *">
            <input id="title" value={form.title} onChange={e => updateField('title', e.target.value)} placeholder="Event title" className={`${inputClass} ${hl(lowConf('title'))}`} />
          </Field>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <Field id="event_date" label="Date">
              <input id="event_date" type="date" value={form.event_date} onChange={e => updateField('event_date', e.target.value)} className={`${inputClass} ${dateNeedsCheck ? 'ring-2 ring-amber-400' : ''}`} />
            </Field>
            <Field id="start_time" label="Start time">
              <input id="start_time" type="time" value={form.start_time} onChange={e => updateField('start_time', e.target.value)} className={inputClass} />
            </Field>
            <Field id="end_time" label="End time">
              <input id="end_time" type="time" value={form.end_time} onChange={e => updateField('end_time', e.target.value)} className={inputClass} />
            </Field>
          </div>
          {dateMeta && (dateMeta.raw_date_text || dateMeta.tz || dateNeedsCheck) && (
            <div className="flex flex-wrap items-center gap-2 text-xs text-gray-400 -mt-3">
              {dateMeta.raw_date_text && <span>Flyer says: <span className="text-gray-200">{dateMeta.raw_date_text}</span></span>}
              <DateBadge meta={dateMeta} />
              {dateMeta.tz && <span className={dateMeta.tz_source !== 'geocoded' && dateMeta.tz_source !== 'provided' ? 'text-amber-400' : ''}>Time zone: {dateMeta.tz}{dateMeta.tz_source !== 'geocoded' && dateMeta.tz_source !== 'provided' ? ' (estimated)' : ''}</span>}
              {!dateMeta.tz && <span className="text-amber-400">Time zone: unknown</span>}
              {dateMeta.year_inferred && <span className="text-amber-400">Year: inferred</span>}
            </div>
          )}
          <ReviewFlagsBanner />
          <Field id="venue" label="Venue *">
            <input id="venue" value={form.venue} onChange={e => updateField('venue', e.target.value)} placeholder="Venue name" className={`${inputClass} ${hl(lowConf('venue'))}`} />
          </Field>
          <Field id="venue_address" label="Street address">
            <input id="venue_address" value={form.venue_address} onChange={e => updateField('venue_address', e.target.value)} placeholder="Street address" className={`${inputClass} ${hl(lowConf('address'))}`} />
          </Field>
          <div className="grid grid-cols-2 gap-4">
            <Field id="city" label="City">
              <input id="city" value={form.city} onChange={e => updateField('city', e.target.value)} placeholder="City" className={inputClass} />
            </Field>
            <Field id="state" label="State">
              <input id="state" value={form.state} onChange={e => updateField('state', e.target.value)} placeholder="State" className={inputClass} />
            </Field>
          </div>
          <Field id="description" label="Description">
            <textarea id="description" value={form.description} onChange={e => updateField('description', e.target.value)} placeholder="Description" rows={3} className={inputClass} />
          </Field>

          <Field id="ticket_url" label="Ticket URL">
            <input id="ticket_url" value={form.ticket_url} onChange={e => updateField('ticket_url', e.target.value)} placeholder="https://" className={`${inputClass} ${hl(lowConf('ticket_url'))}`} />
          </Field>
          <Field id="promoter" label="Main promoter">
            <input id="promoter" value={form.promoter} onChange={e => updateField('promoter', e.target.value)} placeholder="Main promoter" className={inputClass} />
          </Field>
          <div className="grid grid-cols-2 gap-4">
            <Field id="age_restriction" label="Age restriction">
              <input id="age_restriction" value={form.age_restriction} onChange={e => updateField('age_restriction', e.target.value)} placeholder="21+" className={inputClass} />
            </Field>
            <Field id="dress_code" label="Dress code">
              <input id="dress_code" value={form.dress_code} onChange={e => updateField('dress_code', e.target.value)} placeholder="Dress code" className={inputClass} />
            </Field>
          </div>
          <Field id="category" label="Category">
            <input id="category" value={form.category} onChange={e => updateField('category', e.target.value)} placeholder="Category" className={inputClass} />
          </Field>

          {peopleLines}

          <div className="border border-white/10 rounded-card p-4">
            <div className="flex justify-between mb-3">
              <span className="font-medium">Ticket Tiers</span>
              <button type="button" onClick={() => setTiers([...tiers, { name: 'Tier', price: 0, quantity: 50 }])} className="touch -my-2 -mr-2 px-3 text-sm font-semibold text-brand">+ Add</button>
            </div>
            {dateMeta?.ticket_price_raw && <p className="text-xs text-gray-400 mb-2">Flyer says: <span className="text-gray-200">{dateMeta.ticket_price_raw}</span></p>}
            <div className="hidden sm:grid grid-cols-12 gap-2 mb-1 text-xs text-gray-400 px-1">
              <span className="col-span-5">Label</span>
              <span className="col-span-3">Price</span>
              <span className="col-span-3">Quantity</span>
            </div>
            {tiers.map((t, i) => (
              <div key={i} className="grid grid-cols-2 sm:grid-cols-12 gap-2 mb-2 text-sm">
                <input
                  aria-label={`Tier ${i + 1} label`}
                  value={t.name}
                  onChange={e => updateTier(i, 'name', e.target.value)}
                  placeholder="Tier label (exact, from flyer)"
                  className={`col-span-2 sm:col-span-5 bg-raised rounded-lg px-3 py-2 ${String(t.name || '').trim() && !lowConf('ticket_pricing_tiers') ? '' : 'ring-2 ring-amber-400'}`}
                />
                <input aria-label={`Tier ${i + 1} price`} type="number" value={t.price} onChange={e => updateTier(i, 'price', e.target.value)} placeholder="Price" className="bg-raised rounded-lg px-3 py-2 sm:col-span-3" />
                <input aria-label={`Tier ${i + 1} quantity`} type="number" value={t.quantity} onChange={e => updateTier(i, 'quantity', e.target.value)} placeholder="Qty" className="bg-raised rounded-lg px-3 py-2 sm:col-span-3" />
                <button type="button" onClick={() => setTiers(tiers.filter((_, idx) => idx !== i))} className="touch text-red-400 sm:col-span-1 justify-self-start sm:justify-self-center" aria-label={`Remove tier ${i + 1}`}>✕</button>
              </div>
            ))}
          </div>

          {dateMeta?.table_reservation_info && (dateMeta.table_reservation_info.text || dateMeta.table_reservation_info.contact || dateMeta.table_reservation_info.url) && (
            <div className="border border-white/10 rounded-card p-4 text-sm">
              <p className="font-medium mb-1">Table reservations</p>
              {dateMeta.table_reservation_info.text && <p className="text-gray-300">{dateMeta.table_reservation_info.text}</p>}
              {dateMeta.table_reservation_info.contact && <p className="text-gray-400">Contact: {dateMeta.table_reservation_info.contact}</p>}
              {dateMeta.table_reservation_info.url && <p className="text-gray-400">{dateMeta.table_reservation_info.url}</p>}
            </div>
          )}

          <div className="sticky bottom-[var(--tabbar)] -mx-2 sm:mx-0 pt-3 pb-3 z-10 bg-ink/80 backdrop-blur-xl flex gap-3">
            <button type="button" onClick={() => (file ? goToReview() : setStep(1))} className="px-6 py-3 bg-raised rounded-control">
              {file ? 'Back to review' : 'Back'}
            </button>
            <button type="button" onClick={goToReview} className="flex-1 bg-brand text-brand-fg py-3 rounded-control font-semibold">
              Review &amp; Confirm
            </button>
          </div>
        </div>
      )}

      {step === 4 && (
        <div className="space-y-6">
          {preview && <img src={preview} alt="Flyer preview" className="w-full max-h-64 object-contain rounded-control" />}
          <div className="bg-surface rounded-card p-5 space-y-2 text-sm">
            <p><span className="text-gray-400">Title:</span> {form.title || '—'}</p>
            <p>
              <span className="text-gray-400">Date:</span> {form.event_date || '—'}
              {form.start_time ? ` ${form.start_time}` : ''}
              {form.end_time ? `–${form.end_time}` : ''}
              {dateMeta?.tz ? ` (${dateMeta.tz})` : ''} <DateBadge meta={dateMeta} />
              {dateMeta?.raw_date_text && <span className="block text-xs text-gray-400">Flyer says: {dateMeta.raw_date_text}</span>}
            </p>
            <ReviewFlagsBanner compact />
            <p><span className="text-gray-400">Venue:</span> {form.venue || '—'}</p>
            <p><span className="text-gray-400">Address:</span> {form.venue_address || '—'}</p>
            {(form.city || form.state) && <p><span className="text-gray-400">City:</span> {[form.city, form.state].filter(Boolean).join(', ') || '—'}</p>}
            <p><span className="text-gray-400">Tiers:</span> {tiers.map(t => `${t.name} ($${t.price})`).join(', ')}</p>
            {form.ticket_url && <p><span className="text-gray-400">Tickets:</span> {form.ticket_url}</p>}
            {peopleLines}
          </div>
          {error && <p className="text-red-400 text-sm">{error}</p>}
          <div className="sticky bottom-[var(--tabbar)] -mx-2 sm:mx-0 pt-3 pb-3 z-10 bg-ink/80 backdrop-blur-xl flex gap-3">
            <button type="button" onClick={() => setStep(3)} className="px-6 py-3 bg-raised rounded-control">Edit</button>
            <button type="button" onClick={publish} disabled={loading} className="flex-1 bg-brand text-brand-fg py-3 rounded-control font-semibold disabled:opacity-60">
              {loading ? 'Publishing…' : 'Confirm & Publish'}
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
