import { useState, useEffect, useRef } from 'react'
import { useUpdateHold } from '../lib/useUpdateHold'
import { errorCode } from '../lib/roles'
import { supabase } from '../lib/supabase'
import { useNavigate, useSearchParams, useLocation, Link } from 'react-router-dom'
import { formInstants } from '../lib/tz'
import DateRowsEditor from '../components/DateRowsEditor'
import { addDateRow, datesFromEvent, datesList, effectiveForm, removeDateRow } from '../lib/myEvents'
import { cardDateLine, proximityTone } from '../lib/eventTime'
import MatchPanel from '../components/EntityMatch'
import { flyerPeople, initialSelections, publishPayload, unresolved } from '../lib/matching'
import { completeWithKnownVenues } from '../lib/venueAddress'
import { previewSeriesMatch, linkEventSeries, unlinkEventSeries, cadenceLabel, seriesName } from '../lib/series'
import { FLYER_ACCEPT, FLYER_ACCEPT_LABEL, FLYER_MEDIA_MAX_BYTES, FLYER_VIDEO_MAX_SECONDS, buildAnalyseRequest, formatBytes, formatDuration, validateFlyerFile } from '../lib/flyerMedia'
import { attachFlyerMedia, prepareFlyerMedia, uploadFlyerMedia } from '../lib/flyerMediaBrowser'
import { flyerAbsolute } from '../lib/flyer'
import { useAuth } from '../lib/auth'
import { myCreatorPages } from '../lib/profileApi'
import { creatorKind, creatorDefaults, isOwnVenue } from '../lib/creatorDefaults'
import CreatorPostingBanner, { YourVenueTag } from '../components/CreatorPostingBanner'
import SubmitResult from '../components/SubmitResult'
import { describeResult, discardsUpload, reactivatedText } from '../lib/submitResult'
import { showToast } from '../lib/toast'
import { postedToast } from '../lib/moderation'
import { TARGET_CHOICES, targetChoice } from '../lib/submitResult'
import { cleanTiers } from '../lib/tiers'
import { draftItem, linkItemEvent, IMPORT_MOCK, importMockState } from '../lib/socialImportApi'
import { importErrorCode, importErrorText, sourceLabel, platformShort } from '../lib/socialImport'
import { useImportStatus, useConnections } from '../lib/useSocialImport'
import ImportSourcePanel, { ImportSourceBanner, ImportEntry } from '../components/ImportSource'
import { fpForSubmit, precheckDuplicate, precheckMessage, serverFingerprint, sha256OfBlob } from '../lib/fingerprintClient'
import { friendlyCreateError, missingRequired, missingSummary } from '../lib/createErrors'
import { withFirstDateFromText } from '../lib/flyerDateFallback'
import { callAnalyseFlyer } from '../lib/analyseFlyerApi'
import { aiMetaFromAnalysis, withAiMeta } from '../lib/aiMeta'
import { BackIcon, CalendarIcon, CheckIcon, CloseIcon, EyeIcon, FilterIcon, ImageIcon, LinkIcon, MapPinIcon, MusicIcon, NoteIcon, PlusIcon, RefreshIcon, PencilIcon, TagIcon, TicketIcon, UserIcon } from '../components/Icons'
import FloatingActions from '../components/FloatingActions'
import { FlyerSays, TableReservations } from '../components/TicketsNotes'
import CreateStatusSheet, { GOLD_GLASS } from '../components/CreateStatusSheet'
import FormSection from '../components/FormSection'
import { FORM_GRID, FORM_MAIN, FORM_MEDIA, FORM_WIDE } from '../lib/formLayout'
import { pt } from '../lib/pointerCopy'
import CreateTickets from '../components/CreateTickets'
import { BLANK_TIX, applyTicketsPlan, planIsEmpty, ticketProblems, ticketsPlan, ticketsReviewLine } from '../lib/createTickets'
import { setSellTickets } from '../lib/rsvpApi'
import { ReviewRow, TallSheet, reviewInput, round } from '../components/ReviewParts'
import ReviewTickets from '../components/ReviewTickets'
import CategoryPicker, { useCategoryMeta } from '../components/CategoryPicker'
import { blankCats, createCategoryPatch, genreSlugs, labelOf, normCategory, EVENT_TYPES } from '../lib/categories'
import { genresOf } from '../lib/genres'
import ReviewPeople, { personName } from '../components/ReviewPeople'
import RecurrenceChip from '../components/RecurrenceChip'
import MediaViewer from '../components/MediaViewer'
import FlyerDesigner from '../components/FlyerDesigner'
import { designContext } from '../lib/flyerDesignContext'
import { aiMarkFromAnalysis, generatedMark, withAiFlyer } from '../lib/aiFlyer'
import { DEFAULT_ANIMATION_TIER, approveFlyerAnimation, isAnimationPreviewUrl, requestFlyerAnimation, withFlyerAnimation } from '../lib/flyerAnimation'
import { DATE_MISSING_PLACEHOLDER } from '../lib/publicGate'
import QuickPublishReview from '../components/QuickPublishReview'
import { recurrenceFromText } from '../lib/recurrence'
import { seededTix, ticketsRowValue } from '../lib/reviewTickets'
import { PROMO_MAX, attachPromoMedia, promoSummary } from '../lib/promoQueue'
import { sectionStartsOpen, checkTags, detailsSummary, lineupSummary, sectionsWithProblems, ticketsSummary, titleSummary, venueSummary, whenSummary } from '../lib/formSections'

const GOLD_GLASS_INLINE = { ...GOLD_GLASS, boxShadow: 'inset 0 1px 0 rgb(255 255 255 / 0.14)' }
import ContentFlagSheet from '../components/ContentFlagSheet'
import { flagErrorKind, moderationOf, withModeration } from '../lib/contentFlags'
import { acceptRules } from '../lib/contentFlagsApi'
import { useOwnedIds, refreshOwnedIds } from '../lib/ownedEvents'

const LINK_IMPORT_ACTIONS = new Set(['created', 'replaced', 'replaced_flyer', 'added_promo'])

// Small badge shown next to the date when the analysis inferred the year or wants a second look
function DateBadge({ meta }) {
  if (!meta || (!meta.needs_review && !meta.year_inferred)) return null
  const check = meta.needs_review
  return (
    <span title={(meta.warnings || []).join('\n')} className={`whitespace-nowrap text-xs px-2 py-0.5 rounded-full ${check ? 'bg-amber-500/20 text-amber-400' : 'bg-raised text-gray-300'}`}>
      {check ? 'Check date' : 'Year inferred'}
    </span>
  )
}

// Series detection result for the event being created. Non-blocking: 'auto' matches are linked unless the user says
// otherwise, 'suggest' matches are linked only if the user taps "Link it", 'duplicate' is a heads-up.
export function SeriesControl({ match, choice, onChoice, eventDate, venue }) {
  if (!match) return null
  const name = seriesName(match, venue)
  const cadence = cadenceLabel({ frequency: match.frequency, day_of_week: match.day_of_week, monthly_ordinal: match.monthly_ordinal, date: eventDate })
  const facts = [match.occurrences > 1 ? cadence : null, `${match.occurrences} ${match.occurrences === 1 ? 'date' : 'dates'}`].filter(Boolean).join(' · ')
  const linked = choice === 'link' || (match.band === 'auto' && choice !== 'none')
  const btn = 'underline decoration-white/30 underline-offset-2 text-gray-300 hover:text-white'
  if (match.band === 'duplicate') {
    return (
      <p className="text-xs text-amber-300" data-testid="series-duplicate">
        {name} already has an event on this date. Is this the same flyer uploaded twice?
      </p>
    )
  }
  return (
    <div className="text-xs rounded-control bg-raised/60 px-3 py-2 flex flex-wrap items-center gap-x-2 gap-y-1" data-testid="series-control" data-linked={linked}>
      {linked ? (
        <>
          <span className="text-gray-200">🔁 Part of series: <span className="font-medium text-white">{name}</span></span>
          <span className="text-gray-400">{facts}</span>
          <button type="button" className={btn} onClick={() => onChoice(match.band === 'auto' ? 'none' : 'auto')}>
            {match.band === 'auto' ? 'Not part of a series?' : 'Undo'}
          </button>
          <span className="basis-full text-gray-500">This date keeps its own flyer, lineup, hosts, tickets and times.</span>
        </>
      ) : match.band === 'suggest' ? (
        <>
          <span className="text-gray-300">Looks like part of <span className="font-medium text-white">{name}</span> ({facts})</span>
          <button type="button" className={btn} onClick={() => onChoice('link')}>Link it</button>
        </>
      ) : (
        <>
          <span className="text-gray-400">Not linked to {name}.</span>
          <button type="button" className={btn} onClick={() => onChoice('auto')}>Undo</button>
        </>
      )}
    </div>
  )
}

// Early warning from the browser's SHA-256: never blocks; submit_flyer makes the real decision.
function DupNotice({ hits, date }) {
  const m = precheckMessage(hits, date)
  if (!m) return null
  return (
    <div data-testid="dup-notice" role="status" className={`rounded-control border p-3 text-xs ${m.level === 'dup' ? 'border-amber-500/50 bg-amber-500/10 text-amber-200' : 'border-white/10 bg-raised text-gray-300'}`}>
      {m.text} <a href={`/?focus=${encodeURIComponent(m.eventId)}`} className="underline">Open it</a>
    </div>
  )
}

function Stepper({ current, first = 'Upload' }) {
  // Visual steps: 1 Upload, 2 Analyze, 3 Review. Internal form edit is a sub-view of Review.
  const visual = current === 3 ? 3 : current === 4 ? 3 : current
  const items = [
    { n: 1, label: first },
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

// Preview of the chosen flyer: an image, or a muted looping <video> for a video flyer.
function FlyerPreview({ src, isVideo, className }) {
  if (isVideo) return <video src={src} muted loop autoPlay playsInline controls className={className} aria-label="Flyer preview" />
  return <img src={src} alt="Flyer preview" className={className} />
}

// Problems with the file itself (type, size, length) send the user back to the picker instead of the retry screen.
// Small warning glyph for the create-flow error sheet (local so the sheet stays easy to restyle).
// Upload glyph: an arrow going UP out of a tray (the old "another flyer" icon pointed down and read as a download).
function UploadGlyph() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 15V4" /><path d="m7.5 8.5 4.5-4.5 4.5 4.5" /><path d="M4.5 15v3.5A1.5 1.5 0 0 0 6 20h12a1.5 1.5 0 0 0 1.5-1.5V15" />
    </svg>
  )
}

function WarnIcon() {
  return (
    <svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="rgb(232 186 48)" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 3.5 2.8 19.5h18.4L12 3.5Z" /><path d="M12 9.5v4.5" /><path d="M12 17h.01" strokeWidth="2.4" />
    </svg>
  )
}

const FILE_PROBLEMS = new Set(['type', 'size', 'duration', 'empty', 'none'])

const inputClass = 'w-full bg-raised rounded-control px-4 py-3 text-white placeholder:text-gray-500 [color-scheme:dark]'

// Reasons the date/time/price block should be double-checked by a human (drives the amber highlights)
export function reviewFlags(meta, _tiers) {
  const flags = []
  if (!meta) return flags
  if (meta.year_inferred) flags.push('Year was not printed on the flyer; it was inferred. Confirm the year.')
  if (!meta.tz) flags.push('No time zone could be determined from the address. Set the venue address or confirm the time zone.')
  else if (meta.tz_source && !['geocoded', 'provided'].includes(meta.tz_source)) flags.push(`Time zone ${meta.tz} is an estimate (${meta.tz_source}). Confirm it.`)
  if (meta.is_range && meta.dates_kept) flags.push('Flyer lists a date range; the event runs from the first to the last date. Confirm both.')
  else if (meta.is_range) flags.push('Flyer lists a date range; only the first day is filled in.')
  else if (meta.date_count > 1 && meta.dates_kept) flags.push(`Flyer lists ${meta.date_count} dates; the event runs from the earliest to the latest. Check each date and time.`)
  else if (meta.date_count > 1) flags.push(`Flyer lists ${meta.date_count} dates; only the first is filled in.`)
  if (meta.recurring) flags.push(`Recurring event ("${meta.recurring}"); confirm the date.`)
  if (meta.needs_review) flags.push('Date analysis asked for review.')
  // An empty label is valid: a printed price with no printed label stays unlabeled. Do not ask the user to invent one.
  for (const w of meta.warnings || []) if (!flags.includes(w)) flags.push(w)
  return flags
}

// Model confidence below this (per field) is highlighted for review
const LOW_CONF = 0.7
// the event card's date colours (EventSlide TONE), so the review's date reads exactly like the card
const TONE = { past: 'text-muted-foreground', today: 'text-orange-500', tomorrow: 'text-amber-500', week: 'text-yellow-500', later: 'text-foreground' }

export default function CreateEvent() {
  const nav = useNavigate()
  const auth = useAuth()
  const loc = useLocation()
  // /create?event=<id> (from My events, "Add or replace flyer"): this flyer is for that event.
  const [params] = useSearchParams()
  const targetId = params.get('event')
  const [target, setTarget] = useState(null)
  const ownedIds = useOwnedIds() // events.owner_id is private: my event ids come from my_event_ids()
  useEffect(() => { refreshOwnedIds() }, [targetId])
  const [targetMode, setTargetMode] = useState('auto')
  useEffect(() => {
    if (!targetId) return
    let live = true
    supabase.from('events').select('id, title, event_date').eq('id', targetId).maybeSingle().then(({ data }) => { if (live) setTarget(data || null) }, () => {})
    return () => { live = false }
  }, [targetId])
  // /create?import=<item>[&slide=n]: an Instagram / Facebook post picked on /import. /draft answers with the analyse-flyer
  // result and our own copy of the flyer, so nothing is uploaded or analysed again (docs/social-import/CONTRACT.md).
  const importId = params.get('import')
  const importSlide = Number.parseInt(params.get('slide') || '', 10)
  const [importCtx, setImportCtx] = useState(null) // { itemId, flyer, source }
  // "Create from details": no flyer first; the creator fills the details and designs a flyer with AI (or uploads their own later)
  const [detailsMode, setDetailsMode] = useState(false)
  const [aiFlyer, setAiFlyer] = useState(null) // { url, key, width, height, preset } from /api/social/design-flyer
  const aiDetectRef = useRef(null) // the read's "this artwork is AI-made" answer (src/lib/aiFlyer.js), saved with the post
  const [importErr, setImportErr] = useState('')
  const [fpState, setFpState] = useState('idle') // imported flyer duplicate check: idle | checking | ok | unchecked
  const [step, setStep] = useState(importId ? 2 : 1)
  // verified promoter / verified venue defaults (my_creator_pages; null until that migration is applied -> no change)
  const [creatorPages, setCreatorPages] = useState(null)
  const creatorDefaultsDone = useRef(false)
  useEffect(() => {
    if (!auth.user || targetId) return
    let on = true
    myCreatorPages().then(p => { if (on) setCreatorPages(p) })
    return () => { on = false }
  }, [auth.user?.id, targetId]) // eslint-disable-line react-hooks/exhaustive-deps
  const creator = creatorKind(creatorPages, auth.roles)
  const [file, setFile] = useState(null)
  const [preview, setPreview] = useState(importId ? (loc.state?.cover || null) : null) // the item's cover while /draft runs
  const [previewIsVideo, setPreviewIsVideo] = useState(false)
  const [analyzeNote, setAnalyzeNote] = useState('')
  const [noEventInfo, setNoEventInfo] = useState(false)
  const [analyzing, setAnalyzing] = useState(!!importId)
  const [dragOver, setDragOver] = useState(false)
  const [form, setForm] = useState({
    title: '', event_date: '', start_time: '', end_time: '',
    venue: '', venue_address: '', city: '', state: '',
    description: '', ticket_url: '', age_restriction: '', dress_code: '',
    category: '', promoter: '',
    end_date: '', dates: [] // several printed dates: the latest date, and one row per printed date (lib/myEvents.js)
  })
  const eff = effectiveForm(form) // with a dates list the earliest row is the event's date and times
  // Only tiers the flyer prints (or the user types). No default tier: a made-up "General Admission, free, 100" is exactly the kind of
  // thing the event must never contain.
  const [tiers, setTiers] = useState([])
  // Booking choices from the Tickets section (Reserve, limit, High Energy code, Sell tickets). All off by default; applied after posting.
  const [tix, setTix] = useState(BLANK_TIX)
  const [entertainers, setEntertainers] = useState([])
  const [promoters, setPromoters] = useState([])
  const [hosts, setHosts] = useState([])
  const [sponsors, setSponsors] = useState([])
  const [igTags, setIgTags] = useState([])
  const [genreTags, setGenreTags] = useState([])
  // type / genres / holiday & theme (CategoryPicker, the same one Edit uses). genres etc. are saved after publishing, and only once
  // the categories SQL is applied (catMeta.on); before that only events.category goes out, as always.
  const [cats, setCats] = useState(blankCats)
  const genresTouched = useRef(false)
  const catMeta = useCategoryMeta()
  // Organizers/entertainers the flyer analysis saw (text or logo) but was not sure enough to fill in: one tap to add.
  const [suggestions, setSuggestions] = useState({ promoters: [], entertainers: [], hosts: [], sponsors: [] })
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [dupHits, setDupHits] = useState([])
  const [result, setResult] = useState(null) // submit_flyer answer that needs the user (duplicate / ask / pending)
  const submitRef = useRef(null) // { args, media } of the last upload, reused for the follow-up choice (no re-upload)
  // Content flags: the flyer read's moderation (read_id goes back to submit_flyer) and the sheet to show (blocked / review / ...)
  const modRef = useRef(null)
  const [flagSheet, setFlagSheet] = useState(null)
  const shaRef = useRef(null) // { file, sha } browser SHA-256 of the picked file (warning only)
  const [partial, setPartial] = useState(false)
  const [reusedRead, setReusedRead] = useState(false) // the analysis came from an earlier read of the same file (no new AI read)
  const [dateMeta, setDateMeta] = useState(null)
  // flyer analysis metadata (per-field confidence, year_inferred, needs_review, warnings) -> p_extracted.ai_meta on post
  const aiMetaRef = useRef(null)
  const [seriesMatch, setSeriesMatch] = useState(null)
  const [seriesChoice, setSeriesChoice] = useState('auto') // 'auto' = follow the matcher, 'none' = not a series, 'link' = accepted suggestion
  const seriesKeyRef = useRef(null)
  // Venue / people matching (match_entities): selections the user can override, the AI values (for flyer_corrections),
  // and the venue fields the current venue match was made for (re-checked when the user edits them).
  const [matchStatus, setMatchStatus] = useState('idle') // idle | loading | ready | unavailable
  const [selections, setSelections] = useState({ venue: null, people: [] })
  const [original, setOriginal] = useState(null)
  const [matchedVenueKey, setMatchedVenueKey] = useState('')
  const previewRef = useRef(null)
  const preparedRef = useRef(null) // { file, prepared } from prepareFlyerMedia (poster + frames), reused by Try again and publish
  const libraryRef = useRef(null)
  const cameraRef = useRef(null)
  // Reading the flyer (step 2) can be cancelled: the request is aborted where fetch allows it, and the run number makes a
  // late answer (or a late failure) from a cancelled read be ignored, so the page never jumps on to review by itself.
  const readRunRef = useRef(0)
  const readAbortRef = useRef(null)
  const [readErr, setReadErr] = useState(null) // { kind, text } from lib/createErrors, shown on step 2
  // Review (step 4): the row being edited in place (with a snapshot for ✕), the open sheet, the full-screen flyer, the promo media
  // waiting to be attached after posting, and the success screen (step 5) once a new event is created.
  const [editing, setEditing] = useState('')
  const [showFullReview, setShowFullReview] = useState(false)
  const [animateOn, setAnimateOn] = useState(false)
  const [animatedVideoUrl, setAnimatedVideoUrl] = useState('')
  const [animationMeta, setAnimationMeta] = useState(null)
  // Preview first: animatedVideoUrl is the preview-size <stem>-og.mp4 until approved; approvedAnimationUrl is the full-size <stem>.mp4.
  const [approvedAnimationUrl, setApprovedAnimationUrl] = useState('')
  const [approvingAnimation, setApprovingAnimation] = useState(false)
  const [motionBusy, setMotionBusy] = useState(false)
  const [motionError, setMotionError] = useState('')
  const animationPromiseRef = useRef(null)
  const uploadedMediaRef = useRef(null)
  const editSnap = useRef(null)
  const [sheet, setSheet] = useState('') // tickets | people | description
  const [viewer, setViewer] = useState(false)
  const [promo, setPromo] = useState([]) // [{ file, url, isVideo }]
  const promoRef = useRef(null)
  const [done, setDone] = useState(null) // { eventId, waiting, title, promo: null | 'busy' | results }
  // Quiet app updates wait while this form is in progress (a flyer picked, read, or any step past the first).
  useUpdateHold(!!(file || preview || analyzing || loading || step > 1 || promo.length || importId))
  const [checkedRequired, setCheckedRequired] = useState(false) // set when publishing found an empty title / date / venue
  // Empty required fields (title, date, venue), only once publishing has been tried: each one is highlighted in the form.
  const missing = checkedRequired ? missingRequired(eff) : {}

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
    const check = validateFlyerFile(f)
    if (!check.ok) {
      setError(check.message)
      return
    }
    setError('')
    setReadErr(null)
    setAiFlyer(null); setDetailsMode(false) // your own file replaces an AI design (and is read as usual)
    preparedRef.current = null
    if (previewRef.current) URL.revokeObjectURL(previewRef.current)
    const url = URL.createObjectURL(f)
    previewRef.current = url
    setFile(f)
    setPreview(url)
    setPreviewIsVideo(check.kind === 'video')
    setShowFullReview(false); setAnimateOn(false); setAnimatedVideoUrl(''); setApprovedAnimationUrl(''); setAnimationMeta(null); setMotionError(''); animationPromiseRef.current = null; uploadedMediaRef.current = null
    setStep(2)
    setDupHits([])
    shaRef.current = null
    sha256OfBlob(f).then(sha => {
      if (!sha) return
      shaRef.current = { file: f, sha }
      return precheckDuplicate(supabase, sha).then(h => { if (shaRef.current?.file === f) setDupHits(h) })
    }).catch(() => {})
    await analyzeFlyer(f)
  }

  // once the date is known, re-check: the same file on the same date is "already posted"; on another date it's fine
  useEffect(() => {
    const cur = shaRef.current
    if (!cur?.sha || !eff.event_date) return
    let live = true
    precheckDuplicate(supabase, cur.sha, eff.event_date).then(h => { if (live && shaRef.current === cur) setDupHits(h) })
    return () => { live = false }
  }, [eff.event_date])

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

  // /draft (cached after the first call): the analysis, our copy of the flyer (already in the user's own folder, so it is
  // published as flyer_url with no re-upload) and the source post. The caption is context only: never merged into fields.
  async function loadImport(refresh = false) {
    const run = ++readRunRef.current
    setAnalyzing(true); setError(''); setReadErr(null); setImportErr(''); setPartial(false); setNoEventInfo(false); setDateMeta(null); aiMetaRef.current = null
    setSelections({ venue: null, people: [] }); setMatchStatus('idle'); setOriginal(null); setStep(2)
    try {
      const r = await draftItem(importId, Number.isInteger(importSlide) ? importSlide : undefined, { refresh })
      if (run !== readRunRef.current) return // cancelled
      setImportCtx({ itemId: r.item_id || importId, flyer: r.flyer, source: r.source })
      setPreview(r.flyer?.url || null); setPreviewIsVideo(false)
      // Duplicate check: ask the signed /api/fingerprint for our stored copy (never the draft's unsigned flyer.sha256).
      setFpState('checking')
      if (r.flyer?.url && !IMPORT_MOCK) {
        serverFingerprint({ url: r.flyer.url, token: auth.accessToken }).then(fp => {
          setFpState(fp ? 'ok' : 'unchecked')
          if (fp?.sha256) { shaRef.current = { file: null, sha: fp.sha256 }; precheckDuplicate(supabase, fp.sha256).then(h => setDupHits(h), () => {}) }
        }, () => setFpState('unchecked'))
      } else setFpState(IMPORT_MOCK && importMockState() === 'fp-unchecked' ? 'unchecked' : 'ok')
      if (r.analysis?.error) throw Object.assign(new Error(r.analysis.error), { code: 'analysis_failed' })
      await applyAnalysis(r.analysis || {}, run)
    } catch (err) {
      if (run !== readRunRef.current) return // cancelled
      const c = importErrorCode(err) || 'error'
      setImportErr(c)
      // Known import codes already have plain copy; anything else gets the friendly create-flow copy, never raw server text.
      setError(importErrorText(c, friendlyCreateError(err, 'read').text))
      if (c === 'error' || c === 'network') setReadErr(friendlyCreateError(err, 'read'))
    } finally { if (run === readRunRef.current) setAnalyzing(false) }
  }
  useEffect(() => { if (importId && auth.user) loadImport() }, [importId, auth.user?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  // The analyse-flyer answer -> the form, tiers, people, date notes, matches and the review step. Used by a flyer you pick
  // and by an imported post (/draft returns the same JSON).
  async function applyAnalysis(data, run) {
    const stale = () => run != null && run !== readRunRef.current
    if (stale()) return
    modRef.current = moderationOf(data)
    if (modRef.current.level === 'high') { setFlagSheet({ kind: 'blocked', strikes: modRef.current.strikes }); return }
    // "December 13 and every Sunday": the reader sometimes returns no date at all. The first printed date is the event's date; the repeat wording stays a description line.
    data = withFirstDateFromText(data)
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
      promoter: Array.isArray(data.promoters) ? data.promoters[0] || '' : (data.promoter || ''),
      end_date: data.end_date || '',
      dates: datesFromEvent({ event_dates: data.event_dates }).length >= 2 ? datesFromEvent({ event_dates: data.event_dates }) : []
    }
    aiMetaRef.current = aiMetaFromAnalysis(data) // only what the analysis returned; null when it gave none
    aiDetectRef.current = aiMarkFromAnalysis(data) // analyse-flyer's is_ai_flyer (absent before its update -> no tag)
    setForm(nextForm)
    setOriginal(nextForm)

    setTiers(cleanTiers(data.ticket_pricing_tiers)) // none printed -> none (also clears the tiers of an earlier flyer)
    // A new read starts the Tickets choices over: RSVP (pay at the door, 30 spots) when the flyer gave no outside ticket link, as the
    // ReserveDefault card does, so the Review's Tickets row and what is published agree.
    setTix(seededTix(nextForm.ticket_url, BLANK_TIX))
    if (Array.isArray(data.entertainers)) setEntertainers(data.entertainers)
    if (Array.isArray(data.promoters)) setPromoters(data.promoters)
    if (Array.isArray(data.hosts)) setHosts(data.hosts)
    if (Array.isArray(data.sponsors)) setSponsors(data.sponsors)
    if (Array.isArray(data.ig_tags)) setIgTags(data.ig_tags)
    if (Array.isArray(data.genre_tags)) setGenreTags(data.genre_tags)
    {
      const fromAi = genreSlugs(data.genre_tags)
      genresTouched.current = false
      setCats({ ...blankCats(), genres: fromAi.length ? fromAi : genresOf({ title: data.title, description: data.description }).map(g => g.slug) })
    }
    setSuggestions({ promoters: [], entertainers: [], hosts: [], sponsors: [], ...(data.suggestions && typeof data.suggestions === 'object' ? data.suggestions : {}) })

    setDateMeta({
      raw_date_text: data.raw_date_text || '',
      tz: data.tz || null,
      tz_source: data.tz_source || null,
      needs_review: !!data.needs_review,
      year_inferred: !!data.year_inferred,
      dates_kept: !!data.end_date || (Array.isArray(data.event_dates) && data.event_dates.length >= 2),
      is_range: !!data.date_info?.is_range,
      date_count: Array.isArray(data.date_info?.dates) ? data.date_info.dates.length : 0,
      recurring: data.date_info?.recurring || null,
      ticket_price_raw: data.ticket_price_raw || '',
      confidence: data.confidence && typeof data.confidence === 'object' ? data.confidence : {},
      table_reservation_info: data.table_reservation_info || null,
      warnings: Array.isArray(data.warnings) ? data.warnings : []
    })
    setPartial(!!data._partial)
    setReusedRead(data.cached === true)
    await applyMatches(data, nextForm)
    if (stale()) return // cancelled while matching: stay where the user is
    // A promo clip with no readable event details: low confidence, so the user fills the form in by hand.
    setNoEventInfo(!!data.no_event_info && (data.frames_analysed || 1) > 1)
    // Review-first: skip the long form so the user can confirm and publish immediately
    setStep(data.no_event_info && (data.frames_analysed || 1) > 1 ? 3 : 4)
  }

  async function analyzeFlyer(imageFile) {
    const run = ++readRunRef.current
    readAbortRef.current?.abort()
    const ctrl = new AbortController()
    readAbortRef.current = ctrl
    setAnalyzing(true)
    setError('')
    setReadErr(null)
    setPartial(false)
    setNoEventInfo(false)
    setDateMeta(null)
    aiMetaRef.current = null
    aiDetectRef.current = null
    setSelections({ venue: null, people: [] })
    setMatchStatus('idle')
    setOriginal(null)
    try {
      // Images go as they always did; videos / animated flyers are reduced to a few frames in the browser first.
      let prepared = preparedRef.current?.file === imageFile ? preparedRef.current.prepared : null
      if (!prepared) {
        setAnalyzeNote('')
        prepared = await prepareFlyerMedia(imageFile, {
          onStep: (what, i, n) => setAnalyzeNote(what === 'frames' ? `Reading frame ${i} of ${n}` : 'Preparing the poster'),
        })
        preparedRef.current = { file: imageFile, prepared }
      }
      if (run !== readRunRef.current) return // cancelled while preparing
      setAnalyzeNote('')
      const requestBody = buildAnalyseRequest(prepared.frames, { kind: prepared.analyseKind, durationSeconds: prepared.duration })

      let data
      try {
        data = await callAnalyseFlyer({ body: requestBody, accessToken: auth.accessToken, signal: ctrl.signal })
      } catch (e) {
        if (run === readRunRef.current && e?.code === 'he_cannot_create') { auth.refreshAccess?.(); auth.refreshAccount?.() }   // a restricted / banned account lands here too (he_can_create is false): the refresh swaps this form for the account notice
        throw e
      }
      if (run !== readRunRef.current) return // cancelled while the flyer was being read

      await applyAnalysis(data, run)
    } catch (err) {
      if (run !== readRunRef.current) return // cancelled: ignore the late failure
      const friendly = friendlyCreateError(err, 'read')
      if (friendly.kind === 'cancelled') return
      setReadErr(friendly)
      setError(friendly.text)
      if (FILE_PROBLEMS.has(err?.code)) setStep(1) // too big / too long / unsupported: pick another file
      // Stay on the analyze step with retry — do not dump an empty form
    } finally {
      if (run === readRunRef.current) setAnalyzing(false)
    }
  }

  // ✕ Cancel while the flyer is being read: back to the upload step with the chosen flyer still selected (Read again / pick
  // another). An imported post goes back to the import list. The request is aborted client-side; if the server still
  // finishes, its answer is ignored (run number).
  function cancelReading() {
    readRunRef.current += 1
    readAbortRef.current?.abort()
    readAbortRef.current = null
    setAnalyzing(false)
    setAnalyzeNote('')
    setError('')
    setReadErr(null)
    if (importId) nav('/import')
    else setStep(1)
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

  // Ask the series matcher whenever the fields it uses change (debounced). Never blocks publishing.
  const matchedVenueId = /^[0-9a-f-]{36}$/i.test(String(selections.venue?.choice || '')) ? selections.venue.choice : null
  useEffect(() => {
    if (step < 3 || !form.title || !eff.event_date || (IMPORT_MOCK && importId)) { setSeriesMatch(null); return } // the import preview makes no database calls
    let cancelled = false
    const t = setTimeout(async () => {
      const m = await previewSeriesMatch({
        title: form.title, event_date: eff.event_date, start_time: eff.start_time,
        venue_id: matchedVenueId, venue: form.venue, venue_address: form.venue_address,
        promoters: [form.promoter, ...promoters, ...hosts],
      }).catch(() => null)
      if (cancelled) return
      if ((seriesKeyRef.current || null) !== (m?.group_key || null)) setSeriesChoice('auto') // a different series: reset the choice
      seriesKeyRef.current = m?.group_key || null
      setSeriesMatch(m)
    }, 400)
    return () => { cancelled = true; clearTimeout(t) }
  }, [step, form.title, eff.event_date, eff.start_time, form.venue, form.venue_address, form.promoter, promoters, hosts, matchedVenueId])

  const flags = reviewFlags(dateMeta, tiers)
  const lowConf = (key) => typeof dateMeta?.confidence?.[key] === 'number' && dateMeta.confidence[key] < LOW_CONF
  const hl = (on) => (on ? 'ring-2 ring-amber-400' : '')
  const lowKeys = Object.keys(dateMeta?.confidence || {}).filter(lowConf)
  const dateNeedsCheck = !!dateMeta && (dateMeta.year_inferred || dateMeta.needs_review || lowConf('date_info') || dateMeta.is_range || dateMeta.date_count > 1 || !!dateMeta.recurring)
  const reviewCount = flags.length + lowKeys.length + (partial ? 1 : 0)
  // Sections open by themselves for a missing title / date / venue (after publishing was tried) and for a venue or person that still needs a match;
  // an unsure reading only adds a small "Check" tag to the closed section.
  const bad = sectionsWithProblems(missing, unresolved(selections).length ? { matches: 'Pick a match' } : {})
  const checks = checkTags({ dateMeta, lowConf })

  function updateField(key, value) { setForm(prev => ({ ...prev, [key]: value })) }
  // Once the details are on screen, fill an empty Promoter (verified promoter) or empty Venue (verified venue) from their page.
  // Only empty fields, and only once per flyer, so clearing a field on purpose is never undone.
  useEffect(() => {
    if (!creator || targetId || step !== 4 || creatorDefaultsDone.current) return
    creatorDefaultsDone.current = true
    const { patch } = creatorDefaults(creator, creatorPages, form)
    if (Object.keys(patch).length) setForm(f => ({ ...f, ...patch }))
  }, [creator, creatorPages, step, targetId]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (step !== 4) creatorDefaultsDone.current = false }, [step])

  // Review rows: one open at a time. ✕ puts the fields back as they were; ✓ keeps them (the venue is matched again).
  function openRow(key) {
    if (editing === 'venue' && key !== 'venue') recheckVenue()
    editSnap.current = form
    setEditing(key)
  }
  function closeRow() {
    if (editing === 'venue') recheckVenue()
    editSnap.current = null
    setEditing('')
  }
  function cancelRow() {
    if (editSnap.current) setForm(editSnap.current)
    editSnap.current = null
    setEditing('')
  }

  // Entertainers sheet: add goes through addSuggestion (re-matches people, keeps earlier choices); remove drops the name and its match.
  function addPerson(field, name, fromSuggestion = false) {
    const lists = { entertainers, hosts, sponsors, promoters }
    if (!fromSuggestion && (lists[field] || []).some(p => personName(p).toLowerCase() === name.toLowerCase())) return
    addSuggestion(field, name)
  }
  function removePerson(field, i) {
    const lists = { entertainers, hosts, sponsors }
    const gone = personName(lists[field]?.[i])
    const next = (lists[field] || []).filter((_, j) => j !== i)
    if (field === 'entertainers') setEntertainers(next)
    if (field === 'hosts') setHosts(next)
    if (field === 'sponsors') setSponsors(next)
    const role = field === 'entertainers' ? 'entertainer' : field === 'hosts' ? 'host' : ''
    if (role && !next.some(p => personName(p) === gone)) setSelections(sel => ({ ...sel, people: sel.people.filter(p => !(p.role === role && p.name === gone)) }))
  }

  // "+ promo media": files picked on Review wait here (the event has no id yet) and are attached after a successful post.
  function onPromoFiles(e) {
    const picked = Array.from(e.target.files || [])
    e.target.value = ''
    const room = PROMO_MAX - promoListRef.current.length
    const ok = []
    for (const f of picked) {
      const c = validateFlyerFile(f)
      if (!c.ok) { showToast({ text: c.message }); continue }
      if (ok.length >= room) { showToast({ text: `Up to ${PROMO_MAX} at a time` }); break }
      ok.push({ file: f, url: URL.createObjectURL(f), isVideo: c.kind === 'video' })
    }
    if (ok.length) setPromo(list => [...list, ...ok])
  }
  function removePromo(i) { setPromo(list => { URL.revokeObjectURL(list[i]?.url); return list.filter((_, j) => j !== i) }) }
  const promoListRef = useRef(promo)
  useEffect(() => { promoListRef.current = promo }, [promo])
  useEffect(() => () => promoListRef.current.forEach(x => URL.revokeObjectURL(x.url)), [])

  // After a new event is posted: each queued file goes through the "Add a flyer" path (upload, check, read, submit_flyer add_promo).
  async function attachQueuedPromo(eventId, title, onDone) {
    const files = promoListRef.current.map(x => x.file)
    if (!files.length || !eventId || IMPORT_MOCK) return null
    const deps = {
      supabase, prepareFlyerMedia, uploadFlyerMedia, serverFingerprint, sha256OfBlob, precheckDuplicate,
      analyse: callAnalyseFlyer, auth: { accessToken: auth.accessToken, userId: auth.user?.id },
    }
    const results = await attachPromoMedia({ files, ev: { id: eventId, title }, deps })
    onDone?.(results)
    return results
  }

  // "Create from details": straight to the review with an empty form; the flyer comes from the AI designer (or an upload).
  function startDetails() {
    setError(''); setReadErr(null)
    readRunRef.current++ // any read still running is stale now
    const blank = { ...form, title: '', event_date: '', start_time: '', end_time: '', venue: '', venue_address: '', city: '', state: '', description: '', ticket_url: '', age_restriction: '', dress_code: '', category: '', end_date: '', dates: [] }
    setForm(blank); setOriginal(null)
    aiMetaRef.current = null; aiDetectRef.current = null; modRef.current = null
    setTiers([]); setTix(seededTix('', BLANK_TIX)); setDateMeta(null); setSelections({ venue: null, people: [] }); setMatchStatus('idle')
    setEntertainers([]); setHosts([]); setSponsors([]); setPromoters([]); setIgTags([]); setGenreTags([])
    setFile(null); setPreview(null); setAiFlyer(null); setDetailsMode(true)
    setStep(4)
    editSnap.current = blank; setEditing('title') // the title row opens first (cancel goes back to the empty form)
  }

  async function ensureUploadedLocalFlyer() {
    if (!file) return null
    if (uploadedMediaRef.current?.file === file) return uploadedMediaRef.current.media
    if (!auth.user) throw new Error('Sign in to animate')
    let prepared = preparedRef.current?.file === file ? preparedRef.current.prepared : null
    if (!prepared) {
      prepared = await prepareFlyerMedia(file)
      preparedRef.current = { file, prepared }
    }
    const uploadFile = prepared.uploadFile || file
    const media = await uploadFlyerMedia(supabase, uploadFile, prepared, { userId: auth.user.id })
    uploadedMediaRef.current = { file, media }
    return media
  }

  async function handleToggleAnimate(nextOn) {
    if (previewIsVideo) return
    setAnimateOn(nextOn)
    setMotionError('')
    if (!nextOn) { setApprovedAnimationUrl(''); return }
    if (animatedVideoUrl || animationPromiseRef.current) return
    setMotionBusy(true)
    const p = (async () => {
      try {
        let publicUrl = importCtx?.flyer?.url || aiFlyer?.url || ''
        if (!publicUrl && file) {
          const uploaded = await ensureUploadedLocalFlyer()
          publicUrl = uploaded?.flyer_url || ''
        }
        if (!publicUrl) throw new Error('Add a flyer image first')
        const res = await requestFlyerAnimation({
          flyerUrl: flyerAbsolute(publicUrl),
          eventContext: {
            title: form.title,
            venue: form.venue,
            category: form.category,
            event_date: form.event_date,
          },
          tier: DEFAULT_ANIMATION_TIER,
          accessToken: auth.accessToken || '',
        })
        setAnimatedVideoUrl(res.video_url)
        setAnimationMeta(res)
        return res
      } catch (e) {
        setAnimateOn(false)
        setMotionError(e?.message || 'Could not animate flyer right now — you can publish and try again in Edit.')
        return null
      } finally {
        setMotionBusy(false)
        animationPromiseRef.current = null
      }
    })()
    animationPromiseRef.current = p
  }


  async function handleApproveAnimation() {
    if (!animatedVideoUrl || approvingAnimation) return
    setApprovingAnimation(true)
    setMotionError('')
    try {
      const out = await approveFlyerAnimation({
        previewUrl: animatedVideoUrl,
        tier: animationMeta?.tier || DEFAULT_ANIMATION_TIER,
        stageUsed: animationMeta?.stage_used || null,
        accessToken: auth.accessToken || '',
      })
      setApprovedAnimationUrl(out.video_url)
    } catch (e) {
      // Keep the preview so it can be approved again.
      setMotionError(e?.message || 'Could not make the full-size animation. Your preview is kept; try again.')
    } finally {
      setApprovingAnimation(false)
    }
  }

  function handleRejectAnimation() {
    if (approvingAnimation) return
    setAnimateOn(false)
    setAnimatedVideoUrl('')
    setApprovedAnimationUrl('')
    setAnimationMeta(null)
    setMotionError('')
  }

  async function publish({ quickPublish = false } = {}) {
    if (!file && !importCtx && !aiFlyer) return setError(detailsMode ? 'Design a flyer with AI, or use your own, before posting.' : 'Add a flyer first.')
    // Client-side check: title, date and venue must be filled. Opens the form with the empty ones highlighted.
    const miss = missingRequired(eff)
    setCheckedRequired(true)
    if (!quickPublish && Object.keys(miss).length) {
      setError('')
      // On Review the first empty one opens in place (red ring); the long form only when publishing from elsewhere.
      if (step === 4) { setSheet(''); openRow(miss.title ? 'title' : miss.event_date ? 'date' : 'venue') } else setStep(3)
      return
    }
    if (!quickPublish && matchStatus === 'loading') return setError('Still checking saved venues and people. Try again in a moment.')
    const pending = unresolved(selections)
    if (!quickPublish && pending.length) {
      if (step === 4) { if (selections.venue?.choice === '') openRow('venue'); else setSheet('people') }
      return setError(`Pick a match (or "New") for: ${pending.join(', ')}`)
    }
    const tixProblem = Object.values(ticketProblems({ ticket_url: form.ticket_url, tiers, tix }))[0]
    if (tixProblem) { setError(tixProblem); if (step === 4) { setEditing(''); setSheet('tickets') } else setStep(3); return }
    setLoading(true)
    setError('')
    try {
      if (!auth.user) throw new Error('Sign in to post')
      let media, serverFp, browserSha
      if (aiFlyer && !file && !importCtx) {
        // AI-designed flyer: already stored in this user's own upload folder (u/<uid>/...-ai-flyer-*.jpg), used as flyer_url as it is.
        media = { flyer_url: aiFlyer.url, flyer_media_type: 'image', flyer_media_url: null, storage_paths: aiFlyer.key ? [aiFlyer.key] : [] }
        serverFp = await serverFingerprint({ url: media.flyer_url, token: auth.accessToken }).catch(() => null)
        browserSha = null
      } else if (importCtx) {
        // Imported post: the flyer is already stored in this user's own upload folder, so it is used as flyer_url as it is.
        // storage_paths carries our copy's key so cleanup can find it when the flyer is later replaced or removed.
        media = { flyer_url: importCtx.flyer.url, flyer_media_type: 'image', flyer_media_url: null, storage_paths: importCtx.flyer.key ? [importCtx.flyer.key] : [] }
        // Only the signed /api/fingerprint answer is used. The draft's flyer.sha256 is unsigned, so submit_flyer would ignore
        // it: if fingerprinting fails, p_fp is null and the review step says we couldn't check for duplicates.
        serverFp = IMPORT_MOCK ? (fpState === 'unchecked' ? null : { sha256: 'mock' }) : await serverFingerprint({ url: media.flyer_url, token: auth.accessToken }).catch(() => null)
        browserSha = null
      } else {
        // Images upload as before. A video / animated flyer uploads its original plus a JPEG poster; flyer_url is the
        // poster (always a static image), the original is attached after publish (see attachFlyerMedia).
        let prepared = preparedRef.current?.file === file ? preparedRef.current.prepared : null
        if (!prepared) {
          prepared = await prepareFlyerMedia(file)
          preparedRef.current = { file, prepared }
        }
        const uploadFile = prepared.uploadFile || file // HEIC is uploaded as the browser-made JPEG
        media = uploadedMediaRef.current?.file === file
          ? { ...uploadedMediaRef.current.media }
          : await uploadFlyerMedia(supabase, uploadFile, prepared, { userId: auth.user.id })
        // fingerprint of the bytes as stored (signed by the server); if the function is unavailable, the browser SHA is
        // sent unverified and the event is still created
        const animated = media.flyer_media_type && media.flyer_media_type !== 'image'
        serverFp = await serverFingerprint({
          url: animated ? media.flyer_media_url : media.flyer_url, posterUrl: animated ? media.flyer_url : null, token: auth.accessToken,
        }).catch(() => null)
        browserSha = shaRef.current?.file === file && uploadFile === file ? shaRef.current.sha : null
      }

      const printedTiers = cleanTiers(tiers)
      const { startsAt, endsAt } = formInstants(eff.event_date, eff.start_time, eff.end_time, dateMeta?.tz)
      const dateList = datesList(form.dates) // two or more printed dates: ONE event from the earliest to the latest

      const event = {
        title: form.title,
        description: form.description || null,
        flyer_url: media.flyer_url,
        venue: form.venue,
        venue_address: form.venue_address || null,
        event_date: eff.event_date,
        start_time: eff.start_time || null,
        end_time: eff.end_time || null,
        // only sent for a multi-date event, so an ordinary post is exactly what it was before the multi-date migration
        ...(eff.end_date ? { end_date: eff.end_date } : {}),
        ...(dateList.length ? { event_dates: dateList } : {}),
        raw_date_text: dateMeta?.raw_date_text || null,
        event_tz: dateMeta?.tz || null,
        starts_at: startsAt,
        ends_at: endsAt,
        needs_review: !!dateMeta?.needs_review,
        ticket_url: form.ticket_url || null,
        ticket_pricing_tiers: printedTiers.length ? printedTiers : null, // only what the flyer prints; none -> null
        ticketing_mode: 'display', // unchanged: publish_event only takes 'display' | 'in_app' and nothing reads it; booking / Sell are applied after posting (tickets plan)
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
      // Series: the database links 'auto' matches itself when the event is saved. "Not part of a series" opts this
      // event out (publish_event passes the column through once the series migration is applied); an accepted
      // suggestion is linked right after publishing.
      if (seriesMatch?.band === 'auto' && seriesChoice === 'none') event.series_opt_out = true
      const linkTo = seriesMatch?.band === 'suggest' && seriesChoice === 'link' ? seriesMatch.group_key : null

      const people = flyerPeople({ entertainers, hosts, promoters })
      const effSelections = quickPublish ? {
        venue: selections.venue ? { ...selections.venue, choice: selections.venue.choice || 'new' } : null,
        people: (selections.people || []).map(p => ({ ...p, choice: p.choice || 'new' })),
      } : selections
      // Only an approved animation (full size) becomes the flyer. A preview that was not approved is left unused,
      // and publishing does not start a new animation.
      const finalAnim = animateOn && approvedAnimationUrl && !isAnimationPreviewUrl(approvedAnimationUrl)
        ? { video_url: approvedAnimationUrl, ...(animationMeta || {}) }
        : null
      if (finalAnim?.video_url) {
        media = { ...media, flyer_media_type: 'video', flyer_media_url: finalAnim.video_url }
      }
      const dateMissing = !eff.event_date
      const args = publishPayload({ event: { ...event, title: eff.title || '', venue: eff.venue || '', event_date: eff.event_date || null }, form: eff, tz: dateMeta?.tz, selections: effSelections, people, original, igTags })
      // Imported post: track our stored copy on the event through p_event.storage_paths, even when p_fp is null (the
      // submit_flyer wrapper merges it into p_fp.storage_paths). Landing in p_extracted too is harmless.
      if (importCtx?.flyer?.key) args.p_event = { ...args.p_event, storage_paths: [importCtx.flyer.key] }
      const usingAi = !!(aiFlyer && !file && !importCtx)
      if (usingAi && aiFlyer.key) args.p_event = { ...args.p_event, storage_paths: [aiFlyer.key] }
      args.p_event = withModeration(args.p_event, modRef.current) // content flags: the server checks this read
      // submit_flyer (signed-in only) decides: new event, already posted, promo flyer for an existing event, or a
      // question for you (with the diff). It also sets you as the owner and attaches the video / animated original.
      // Partial flyer address -> full address, from the city/state the flyer printed and from venues / earlier events already saved.
      try {
        const done = await completeWithKnownVenues(supabase, {
          venue: args.p_event?.venue || args.p_venue?.name || '',
          venue_address: args.p_event?.venue_address || args.p_venue?.address || '',
          city: args.p_event?.city || args.p_venue?.city || '',
          state: args.p_event?.state || args.p_venue?.state || '',
        })
        if (done.changed && done.venue_address) {
          args.p_event = { ...args.p_event, venue_address: done.venue_address }
          if (args.p_venue) args.p_venue = { ...args.p_venue, address: done.venue_address }
        }
      } catch { /* keep the address as entered */ }
      submitRef.current = {
        media,
        importItemId: importCtx?.itemId || null,
        fpUnchecked: !!importCtx && !serverFp,
        quickPublish,
        dateMissing,
        tickets: ticketsPlan({ ticket_url: form.ticket_url, tix: quickPublish && !form.ticket_url ? { ...tix, rsvp_enabled: true } : tix }),
        cats: createCategoryPatch(cats, { on: catMeta.on, genresTouched: genresTouched.current }),
        series: { linkTo, optOut: seriesMatch?.band === 'auto' && seriesChoice === 'none' },
        args: { ...args, p_fp: importCtx && !serverFp ? null : fpForSubmit(media, serverFp, browserSha),
                // ai_flyer: the AI tag travels with the flyer's own record (events.primary_extracted); a non-AI flyer carries none, which clears an old tag on replace
                p_extracted: {
                  ...withFlyerAnimation(
                    withAiFlyer(withAiMeta({ event: args.p_event, people: args.p_people, venue: args.p_venue, ai: original || null }, aiMetaRef.current), usingAi ? generatedMark(aiFlyer.preset) : aiDetectRef.current),
                    finalAnim?.video_url ? {
                      enabled: true,
                      tier: finalAnim.tier || DEFAULT_ANIMATION_TIER,
                      duration: finalAnim.duration || 6,
                      video_url: finalAnim.video_url,
                      stage_used: finalAnim.stage_used || null,
                    } : null,
                  ),
                  ...(dateMissing ? { date_missing: true } : {}),
                } },
      }
      await sendSubmit(targetChoice(targetMode, target?.id))
    } catch (err) {
      const flagKind = flagErrorKind(err)
      if (flagKind) { setFlagSheet({ kind: flagKind }); return }
      const gate = errorCode(err)
      if (gate === 'he_cannot_create') auth.refreshAccess?.()
      if (/^he_(restricted|banned|post_cap|pending_limit)$/.test(gate)) auth.refreshAccount?.()   // abuse protection: account status / limits changed
      setError(friendlyCreateError(err, 'publish').text)
    } finally {
      setLoading(false)
    }
  }

  // true when the event just created is waiting for admin approval (and a toast says so)
  async function noteApproval(res) {
    if (IMPORT_MOCK || res?.action !== 'created' || !res.event_id) return false
    try {
      const { data } = await supabase.from('events').select('moderation_status').eq('id', res.event_id).maybeSingle()
      if (data?.moderation_status !== 'pending') return false
      showToast({ text: postedToast('pending'), ms: 9000 })
      auth.refreshAccount?.()
      return true
    } catch { return false }
  }

  async function sendSubmit(choice) {
    const cur = submitRef.current
    if (!cur) return
    // ?importMock=1: nothing is published; the answer is a made-up 'created'
    let { data: res, error: err } = IMPORT_MOCK && cur.importItemId ? { data: { action: 'created', event_id: 'mock-event' }, error: null } : await supabase.rpc('submit_flyer', { ...cur.args, p_choice: choice })
    // Graceful fallback before creator_flyer_flow.sql drops NOT NULL on events.event_date:
    if (err && cur.dateMissing && (err.code === '23502' || /event_date/.test(err.message || ''))) {
      const retryArgs = { ...cur.args, p_event: { ...cur.args.p_event, event_date: DATE_MISSING_PLACEHOLDER }, p_extracted: { ...(cur.args.p_extracted || {}), date_missing: true, date_missing_placeholder: DATE_MISSING_PLACEHOLDER } }
      ;({ data: res, error: err } = await supabase.rpc('submit_flyer', { ...retryArgs, p_choice: choice }))
    }
    if (err) throw err
    if (res?.action === 'created') refreshOwnedIds() // the new event is mine: show its Edit button
    const d = describeResult(res)
    // Imported flyers too: the sweep keeps any path referenced by social_import_items.media[].key (CONTRACT "Storage cleanup").
    if (discardsUpload(res)) supabase.rpc('discard_uploads', { p_paths: cur.media.storage_paths || [] }).then(() => {}, () => {})
    if (d.navigate) {
      submitRef.current = null
      setResult(null)
      // Ensure animated flyer video (Pro AI MP4 or uploaded video) is attached to events.flyer_media_type / flyer_media_url.
      if (res?.action === 'created' && res.event_id && cur.media?.flyer_media_type && cur.media.flyer_media_type !== 'image' && cur.media.flyer_media_url && !(IMPORT_MOCK && cur.importItemId)) {
        await attachFlyerMedia(supabase, res.event_id, cur.media).catch(() => {})
      }
      // Tickets chosen in Create (Reserve / limit / code / Sell): applied now that the event exists. Empty plan (the default) = no call.
      if (res?.action === 'created' && res.event_id && !planIsEmpty(cur.tickets) && !(IMPORT_MOCK && cur.importItemId)) {
        const { failed } = await applyTicketsPlan({ rpc: (n, a) => supabase.rpc(n, a), setSell: setSellTickets }, res.event_id, cur.tickets)
        if (failed.length) showToast({ text: 'Posted, but the ticket choices did not save. Set them in Edit.', ms: 7000 })
      }
      // Genres / host-picked holidays & themes: publish_event keeps only the columns it knows, so they go through edit_event now (only when
      // the categories SQL is applied; cur.cats is null otherwise). The event is posted either way.
      if (res?.action === 'created' && res.event_id && cur.cats && !(IMPORT_MOCK && cur.importItemId)) {
        try { const { error: ce } = await supabase.rpc('edit_event', { p_event_id: res.event_id, p_patch: cur.cats, p_lineup: null }); if (ce) throw ce } catch { showToast({ text: 'Posted, but the genres did not save. Set them in Edit.', ms: 7000 }) }
      }
      // Promo media queued on Review: attached once the new event exists (the success screen shows how it went).
      const created = res?.action === 'created' && !!res.event_id
      const hasPromo = created && promoListRef.current.length > 0
      const promoInBackground = () => {
        if (!hasPromo) return
        attachQueuedPromo(res.event_id, cur.args?.p_event?.title, (r) => { const t = promoSummary(r); if (t) showToast({ text: `Promo media: ${t}`, ms: 6000 }) })
      }
      // content flags: published hidden for review -> the sheet, then My events (it isn't in the feed yet)
      if (res?.review) {
        promoInBackground()
        if (LINK_IMPORT_ACTIONS.has(res.action) && res.event_id && cur.importItemId) await linkItemEvent(cur.importItemId, res.event_id).catch(() => null)
        setFlagSheet({ kind: 'review', next: '/me/events' })
        return
      }
      if (d.toast && !(cur.importItemId && LINK_IMPORT_ACTIONS.has(res?.action))) { // the import branch below shows its own toast
        showToast({
          text: d.title + (d.body ? `. ${d.body}` : ''),
          ...(d.undo && res.media_id ? { actionLabel: 'Undo', onAction: () => supabase.rpc('remove_event_media', { p_media_id: res.media_id })
            .then(({ error: e }) => showToast({ text: e ? `Couldn’t undo: ${e.message}` : 'Removed that flyer and what it added.' })) } : {}),
        })
      }
      // New accounts: the event is private until an admin approves it. Say so, instead of a card that never shows up in the feed.
      const waiting = await noteApproval(res)
      // Series: an accepted suggestion is linked once the new event exists; "Not part of a series" is unlinked as belt and braces.
      if (res?.action === 'created' && res.event_id && cur.series) {
        if (cur.series.linkTo) await linkEventSeries(res.event_id, cur.series.linkTo).catch(() => {}) // the event is saved either way
        if (cur.series.optOut) await unlinkEventSeries(res.event_id).catch(() => {})
      }
      // Imported post: link it whenever the flyer landed on an event the user manages: created, replaced, replaced_flyer,
      // added_promo (all return event_id). It marks the item published and fills instagram_post_url / facebook_post_url only
      // when empty. pending / duplicate / nothing_new / an unanswered ask don't navigate here, so the item stays Drafted.
      // Never blocks the publish.
      if (LINK_IMPORT_ACTIONS.has(res?.action) && res.event_id && cur.importItemId) {
        promoInBackground()
        const linked = await linkItemEvent(cur.importItemId, res.event_id).catch(() => null)
        const platform = platformShort(importCtx?.source?.platform === 'instagram' ? 'instagram' : 'facebook_page')
        const head = res.action === 'created' ? 'Posted' : (d.title || 'Saved')
        const link = !linked ? ' We couldn’t link the post, so it stays in Drafted.'
          : linked.source_link_set ? ` Your ${platform} post is linked to the event.` : ''
        const fp = cur.fpUnchecked ? ' We couldn’t check for duplicates.' : ''
        showToast({ text: `${head}.${link}${fp}${waiting ? ` ${postedToast('pending')}` : ''}`, actionLabel: 'Back to import', onAction: () => nav('/import'), ms: 7000 })
        nav(IMPORT_MOCK ? '/import?tab=published' : `/?focus=${encodeURIComponent(res.event_id)}`)
        return
      }
      // 1-tap Publish: land straight on the published event screen (Frame 2) with the Edit pen & Link-only bar.
      if (created && cur.quickPublish && !waiting) {
        promoInBackground()
        const isDesktop = typeof window !== 'undefined' && window.innerWidth >= 1024
        nav(isDesktop ? `/e/${encodeURIComponent(res.event_id)}` : `/?focus=${encodeURIComponent(res.event_id)}`)
        return
      }
      // A new event (details mode / full review): the success screen (View it / Add another), with the promo media attaching under it.
      if (created) {
        setDone({ eventId: res.event_id, waiting, title: cur.args?.p_event?.title || form.title, promo: hasPromo ? 'busy' : null })
        setEditing(''); setSheet(''); setStep(5)
        window.scrollTo?.(0, 0)
        if (hasPromo) attachQueuedPromo(res.event_id, cur.args?.p_event?.title, (r) => setDone(d => (d ? { ...d, promo: r } : d)))
        return
      }
      nav(waiting ? '/me/events' : res?.event_id ? `/?focus=${encodeURIComponent(res.event_id)}` : '/')   // a waiting event isn't in the feed yet
      return
    }
    setResult(res)
  }

  // content flags sheet closed: review -> My events; paused -> home; blocked -> pick another flyer (or back to /import)
  function closeFlagSheet() {
    const sh = flagSheet
    setFlagSheet(null)
    if (sh?.kind === 'review') return nav(sh.next || '/me/events')
    if (sh?.kind === 'suspended') return nav('/')
    if (sh?.kind === 'blocked') {
      modRef.current = null
      if (importId) return nav('/import')
      setFile(null); setStep(1)
    }
  }

  async function chooseResult(choice) {
    setLoading(true); setError('')
    try {
      // 'reactivate' = bring the matched cancelled / postponed / hidden / archived event back. Only offered to its owner or an admin; the database
      // checks again and writes the audit log, then matches the flyer against the now-live event (already posted / add to promo flyers / ask about changes).
      const title = result?.event?.title
      await sendSubmit({ action: choice, event_id: result?.event_id, media_id: result?.flyer?.media_id || null })
      if (choice === 'reactivate') showToast({ text: reactivatedText(title), ms: 5000 })
    }
    catch (err) {
      if (choice === 'reactivate' && err?.code === '42501') setError('Only the event’s owner or an admin can bring it back.') // not "sign in again"
      else setError(friendlyCreateError(err, 'publish').text)
    }
    finally { setLoading(false) }
  }

  function closeResult() {
    // cancelled / done without saving: give the uploaded files back (the sweep removes them if nothing uses them)
    const cur = submitRef.current
    if (cur && result && !['pending'].includes(result.action)) supabase.rpc('discard_uploads', { p_paths: cur.media.storage_paths || [] }).then(() => {}, () => {})
    submitRef.current = null
    setResult(null)
  }

  function ReviewFlagsBanner({ compact }) {
    if (flags.length === 0 && lowKeys.length === 0 && !partial) return null
    return (
      <div className="border border-amber-500/50 bg-amber-500/10 rounded-control p-3 text-xs text-amber-300 space-y-1" data-testid="review-flags">
        <p className="font-medium">Please check before publishing</p>
        {compact ? (
          <p>⚠ {reviewCount} item(s) flagged for review. Check the rows marked with a pencil before publishing.</p>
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
    <div className={`max-w-2xl mx-auto pb-8 ${step === 4 ? FORM_WIDE : 'lg:max-w-3xl'}`}>
      {step >= 4 ? (
        // Review / success: a compact header (title + ✓ ✓ 3) so the flyer and the rows get the screen
        <div className="mb-2.5 flex items-center justify-between gap-3">
          <h1 className="shrink-0 text-xl font-bold text-brand">Create Event</h1>
          <div className="flex items-center gap-1.5" role="img" aria-label={step === 5 ? 'Posted' : 'Step 3 of 3: Review'} data-testid="mini-stepper">
            {[1, 2, 3].map(n => <span key={n} aria-hidden="true" className={`flex h-6 w-6 items-center justify-center rounded-full text-[11px] font-semibold ${n === 3 && step === 4 ? 'bg-brand text-brand-fg' : 'bg-brand/25 text-brand'}`}>{n === 3 && step === 4 ? 3 : '✓'}</span>)}
          </div>
        </div>
      ) : (
        <>
          <h1 className="text-2xl sm:text-3xl font-bold text-brand mb-1">Create Event</h1>
          <p className="text-gray-400 mb-4 text-sm">{importId ? 'From your post. Check the details the flyer shows, then publish.' : 'Upload a flyer and we\u2019ll extract the event details.'}</p>
        </>
      )}
      {target && (
        <fieldset className="card mb-4 space-y-2 p-3 text-sm" data-testid="target-event">
          <legend className="px-1 font-semibold">Flyer for “{target.title}”</legend>
          {TARGET_CHOICES.filter(c => c.value !== 'replace_primary' || ownedIds.has(target.id) || auth.isAdmin).map(c => (
            <label key={c.value} className={`flex min-h-[44px] cursor-pointer items-center gap-3 rounded-control px-3 ${targetMode === c.value ? 'bg-brand/15 ring-1 ring-brand' : 'bg-raised'}`}>
              <input type="radio" name="target-mode" value={c.value} checked={targetMode === c.value} onChange={() => setTargetMode(c.value)} />
              <span>{c.label}</span>
            </label>
          ))}
        </fieldset>
      )}
      {step < 4 && <Stepper current={step} first={importId ? 'Import' : 'Upload'} />}

      <input
        ref={libraryRef}
        id="flyer-library"
        type="file"
        accept={FLYER_ACCEPT}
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
          {file && preview && !importId && (
            <div className="card flex items-center gap-3 p-3" data-testid="selected-flyer">
              <FlyerPreview src={preview} isVideo={previewIsVideo} className="h-24 w-20 shrink-0 rounded-md object-cover bg-surface" />
              <p className="min-w-0 flex-1 truncate text-sm text-gray-300">{file.name}</p>
              <button type="button" onClick={() => { setStep(2); analyzeFlyer(file) }} className="inline-flex min-h-[44px] items-center gap-1.5 rounded-control bg-brand px-4 text-sm font-bold text-brand-fg" data-testid="read-again">
                <RefreshIcon width="16" height="16" /> Read again
              </button>
            </div>
          )}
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
            <p className="text-xl">{pt('Drop a flyer here, or tap to choose one')}</p>
            <p className="text-gray-400 mt-2 text-sm">{FLYER_ACCEPT_LABEL}. Portrait 4:5 looks best.</p>
            <p className="text-gray-500 mt-1 text-xs">Videos: up to {formatDuration(FLYER_VIDEO_MAX_SECONDS)} and {formatBytes(FLYER_MEDIA_MAX_BYTES)}.</p>
          </div>
          <div className="grid grid-cols-2 gap-3 [@media(hover:hover)_and_(pointer:fine)]:grid-cols-1">
            <button
              type="button"
              onClick={() => cameraRef.current?.click()}
              className="chrome relative px-4 min-h-[48px] rounded-control text-sm font-medium [@media(hover:hover)_and_(pointer:fine)]:hidden"
            >
              Take photo
            </button>
            <button
              type="button"
              onClick={() => libraryRef.current?.click()}
              className="gold relative px-4 min-h-[48px] text-brand-fg rounded-control text-sm font-bold"
            >
              Choose photo or video
            </button>
          </div>
          {!importId && !target && (
            <button type="button" onClick={startDetails} data-testid="create-from-details"
              className="card flex w-full items-center gap-3 p-4 text-left transition hover:ring-1 hover:ring-brand/50">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-brand/15 text-brand" aria-hidden="true">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><path d="M12 2l1.9 5.6L19.5 9.5l-5.6 1.9L12 17l-1.9-5.6L4.5 9.5l5.6-1.9zM19 15l.9 2.6 2.6.9-2.6.9L19 22l-.9-2.6-2.6-.9 2.6-.9z" /></svg>
              </span>
              <span className="min-w-0">
                <span className="block text-[15px] font-semibold text-white">No flyer yet? Create from details</span>
                <span className="block text-xs text-gray-400">Type the event details, then use AI to help design a flyer.</span>
              </span>
            </button>
          )}
          {error && <p className="text-red-400 text-sm">{error}</p>}
          {!importId && !target && <ImportEntry />}
        </div>
      )}

      {step === 2 && (
        <div className="text-center py-4 pb-56">
          {preview && <FlyerPreview src={preview} isVideo={previewIsVideo} className="w-full max-h-[max(9rem,calc(100dvh_-_var(--tabbar)_-_27rem))] object-contain rounded-control bg-surface" />}
          {analyzing ? (
            <CreateStatusSheet
              testId="reading-sheet"
              icon={<span className="block h-9 w-9 rounded-full border-2 border-brand border-t-transparent animate-spin" aria-hidden="true" />}
              text={analyzeNote || (previewIsVideo ? 'Reading your video…' : 'Reading your flyer…')}
              onClose={cancelReading}
              closeLabel="Cancel reading"
            />
          ) : importId ? (
            <>
              <p className="mt-6 text-xl text-red-300" data-testid="import-draft-error">{importErr === 'analysis_failed' ? 'Couldn\u2019t read that flyer' : importErr === 'he_cannot_create' ? 'Posting access is needed' : 'Couldn\u2019t open that post'}</p>
              {error && <p className="mt-3 text-red-400 text-sm max-w-md mx-auto break-words">{importErr === 'analysis_failed' ? 'Reading it didn\u2019t work this time. Try again, or upload the flyer instead.' : error}</p>}
              <div className="mt-6 flex flex-col sm:flex-row gap-3 justify-center">
                {importErr === 'he_cannot_create' ? (
                  <Link to="/create" className="px-6 py-3 bg-brand text-brand-fg rounded-control font-semibold">Request access</Link>
                ) : (
                  <>
                    {importErr !== 'no_media' && importErr !== 'already_published' && <button type="button" onClick={() => loadImport(true)} className="px-6 py-3 bg-brand text-brand-fg rounded-control font-semibold">Try again</button>}
                    <button type="button" onClick={() => nav('/create', { replace: true })} className="px-6 py-3 bg-raised rounded-control">Upload the flyer instead</button>
                  </>
                )}
                <button type="button" onClick={() => nav('/import')} className="px-6 py-3 bg-raised rounded-control">Back to import</button>
              </div>
            </>
          ) : flagSheet ? null : (
            <CreateStatusSheet
              testId="read-error"
              kind={readErr?.kind || 'failed'}
              icon={<WarnIcon />}
              text={readErr?.text || 'Unable to gather event details.'}
              onClose={() => { setError(''); setReadErr(null); setStep(1) }}
              closeLabel="Close"
              primary={readErr?.kind === 'he_cannot_create'
                ? { node: <Link to="/create" onClick={() => auth.refreshAccess?.()} className="mt-4 flex min-h-[48px] w-full items-center justify-center rounded-2xl bg-[rgb(232_186_48/0.92)] text-[15px] font-semibold text-[#17120a]">Request access</Link> }
                : readErr?.kind === 'sign_in'
                  ? { node: <Link to="/signin?next=%2Fcreate" className="mt-4 flex min-h-[48px] w-full items-center justify-center rounded-2xl bg-[rgb(232_186_48/0.92)] text-[15px] font-semibold text-[#17120a]">Sign in</Link> }
                  : null}
              choices={readErr?.kind === 'he_cannot_create' || readErr?.kind === 'sign_in' ? [] : [
                { label: 'Upload', icon: <UploadGlyph />, onClick: () => { setError(''); setReadErr(null); setStep(1) } },
                { label: 'Enter details', icon: <PencilIcon width="18" height="18" />, onClick: () => { setError(''); setReadErr(null); setStep(3) } },
              ]}
            />
          )}
        </div>
      )}

      {step === 3 && (
        <div className="space-y-5 pb-24">
          {noEventInfo && <p className="text-amber-400 text-sm" data-testid="no-event-info">We could not find event details in this clip (it looks like a promo). Fill in the details below and publish; the video is kept as the event&apos;s flyer.</p>}
          {partial && !noEventInfo && <p className="text-amber-400 text-sm">Some fields may be incomplete — please review.</p>}
          {reusedRead && <p className="text-gray-400 text-xs" data-testid="reused-read">Reused the earlier read of this flyer, so there was no new AI read.</p>}
          {preview && <FlyerPreview src={preview} isVideo={previewIsVideo} className="w-full max-h-80 object-contain rounded-control bg-surface" />}

          {Object.keys(missing).length > 0 && <p className="text-sm text-red-400" role="alert" data-testid="missing-required">{missingSummary(missing)}</p>}
          <ReviewFlagsBanner />

          <FormSection id="title" icon={PencilIcon} title="Title" summary={titleSummary(form)} problem={bad.has('title')} check={checks.has('title')}>
            <Field id="title" label="Event title *">
              <input id="title" value={form.title} onChange={e => updateField('title', e.target.value)} placeholder="Event title" aria-invalid={missing.title ? 'true' : undefined} className={`${inputClass} ${missing.title ? 'ring-2 ring-red-400' : hl(lowConf('title'))}`} />
              {missing.title && <p className="mt-1 text-xs text-red-400">{missing.title}</p>}
            </Field>
          </FormSection>
          <FormSection id="when" icon={CalendarIcon} title="Date & time" summary={whenSummary(form)} problem={bad.has('when')} check={checks.has('when')}>
            {form.dates.length >= 2 ? (
              <DateRowsEditor rows={form.dates} flag={dateNeedsCheck} error={missing.event_date}
                onChange={(i, k, v) => setForm(f => ({ ...f, dates: f.dates.map((r, j) => (j === i ? { ...r, [k]: v } : r)) }))}
                onAdd={() => setForm(f => addDateRow(f))} onRemove={i => setForm(f => removeDateRow(f, i))} />
            ) : (
              <>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <Field id="event_date" label="Date">
                  <input id="event_date" type="date" value={form.event_date} onChange={e => updateField('event_date', e.target.value)} aria-invalid={missing.event_date ? 'true' : undefined} className={`${inputClass} ${missing.event_date ? 'ring-2 ring-red-400' : dateNeedsCheck ? 'ring-2 ring-amber-400' : ''}`} />
                  {missing.event_date && <p className="mt-1 text-xs text-red-400">{missing.event_date}</p>}
                </Field>
                <Field id="start_time" label="Start time">
                  <input id="start_time" type="time" value={form.start_time} onChange={e => updateField('start_time', e.target.value)} className={inputClass} />
                </Field>
                <Field id="end_time" label="End time">
                  <input id="end_time" type="time" value={form.end_time} onChange={e => updateField('end_time', e.target.value)} className={inputClass} />
                </Field>
              </div>
                {form.end_date && (
                  <Field id="end_date" label="Last date">
                    <input id="end_date" type="date" value={form.end_date} onChange={e => updateField('end_date', e.target.value)} className={inputClass} />
                  </Field>
                )}
                <button type="button" onClick={() => setForm(f => addDateRow(f))} className="text-xs text-brand underline" data-testid="add-dates">The flyer prints more than one date</button>
              </>
            )}
            {dateMeta && (dateMeta.raw_date_text || dateMeta.tz || dateNeedsCheck) && (
              <div className="flex flex-wrap items-center gap-2 text-xs text-gray-400">
                {dateMeta.raw_date_text && <span>Flyer says: <span className="text-gray-200">{dateMeta.raw_date_text}</span></span>}
                <DateBadge meta={dateMeta} />
                {dateMeta.tz && <span className={dateMeta.tz_source !== 'geocoded' && dateMeta.tz_source !== 'provided' ? 'text-amber-400' : ''}>Time zone: {dateMeta.tz}{dateMeta.tz_source !== 'geocoded' && dateMeta.tz_source !== 'provided' ? ' (estimated)' : ''}</span>}
                {!dateMeta.tz && <span className="text-amber-400">Time zone: unknown</span>}
                {dateMeta.year_inferred && <span className="text-amber-400">Year: inferred</span>}
              </div>
            )}
          </FormSection>
          <FormSection id="venue" icon={MapPinIcon} title="Venue" summary={venueSummary(form)} problem={bad.has('venue')} check={checks.has('venue')}>
            <Field id="venue" label="Venue *">
              <input id="venue" value={form.venue} onChange={e => updateField('venue', e.target.value)} placeholder="Venue name" aria-invalid={missing.venue ? 'true' : undefined} className={`${inputClass} ${missing.venue ? 'ring-2 ring-red-400' : hl(lowConf('venue'))}`} />
              {missing.venue && <p className="mt-1 text-xs text-red-400">{missing.venue}</p>}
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
          </FormSection>
          <FormSection id="lineup" icon={MusicIcon} defaultOpen={sectionStartsOpen('lineup')} title="Lineup" summary={lineupSummary({ entertainers, promoters: promoters.length ? promoters : [form.promoter] })} problem={bad.has('lineup')}>
            <Field id="promoter" label="Main promoter">
              <input id="promoter" value={form.promoter} onChange={e => updateField('promoter', e.target.value)} placeholder="Main promoter" className={inputClass} />
            </Field>
            {peopleLines}
          </FormSection>
          <FormSection id="tickets" icon={TicketIcon} defaultOpen={sectionStartsOpen('tickets')} title="Tickets" summary={[ticketsSummary({ ticket_url: form.ticket_url, tiers }), ticketsReviewLine({ ticket_url: form.ticket_url, tix })].filter(x => x && x !== 'None listed').join(' · ') || 'None listed'} problem={bad.has('tickets') || Object.keys(ticketProblems({ ticket_url: form.ticket_url, tiers, tix })).length > 0} check={checks.has('tickets')}>
            <FlyerSays value={dateMeta?.ticket_price_raw} />
            <CreateTickets ticketUrl={form.ticket_url} setTicketUrl={v => updateField('ticket_url', v)} tiers={tiers} setTiers={setTiers} tix={tix} setTix={setTix}
              errors={ticketProblems({ ticket_url: form.ticket_url, tiers, tix })} marks={{ link: lowConf('ticket_url'), tiers: lowConf('ticket_pricing_tiers') }}
              readLink={!!original?.ticket_url} readTiers={tiers.length > 0 && tiers.every(t => !t.id)} eventDate={eff.event_date} />
            <TableReservations info={dateMeta?.table_reservation_info} />
          </FormSection>
          <FormSection id="details" icon={FilterIcon} title="Details" summary={detailsSummary(form)} problem={bad.has('details')}>
            <Field id="description" label="Description">
              <textarea id="description" value={form.description} onChange={e => updateField('description', e.target.value)} placeholder="Description" rows={3} className={inputClass} />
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
              <CategoryPicker category={form.category} setCategory={v => updateField('category', v)} cats={cats} setCats={setCats} onGenresTouched={() => { genresTouched.current = true }}
                source={{ title: form.title, description: form.description, event_date: eff.event_date }} />
            </Field>
          </FormSection>

          <FloatingActions aboveTabbar label="Review & Confirm" onClick={goToReview} testid="create-review"
            back={{ label: file ? 'Back to review' : 'Back', icon: BackIcon, onClick: () => (file ? goToReview() : setStep(1)), testid: 'create-back' }} />
        </div>
      )}

      {step === 4 && !detailsMode && !showFullReview && (
        <QuickPublishReview
          preview={preview || importCtx?.flyer?.url || aiFlyer?.url || ''}
          isVideo={previewIsVideo}
          form={form}
          tiers={tiers}
          animateOn={animateOn}
          animatedVideoUrl={animatedVideoUrl}
          approvedAnimationUrl={approvedAnimationUrl}
          approvingAnimation={approvingAnimation}
          onApproveAnimation={handleApproveAnimation}
          onRejectAnimation={handleRejectAnimation}
          motionBusy={motionBusy}
          motionError={motionError}
          loading={loading}
          error={error}
          onToggleAnimate={handleToggleAnimate}
          onSwapFlyer={() => { setError(''); setShowFullReview(false); if (importId) nav('/import'); else setStep(1) }}
          onPublish={() => publish({ quickPublish: true })}
          onEditDetails={() => setShowFullReview(true)}
        />
      )}
      {step === 4 && (detailsMode || showFullReview) && (() => {
        const dateEv = { ...eff, event_dates: datesList(form.dates), event_tz: dateMeta?.tz || undefined }
        const dateText = cardDateLine(dateEv)
        const repeat = recurrenceFromText(dateMeta?.raw_date_text) || (typeof dateMeta?.recurring === 'string' ? recurrenceFromText(dateMeta.recurring, { loose: true }) : '')
        const tixErrors = ticketProblems({ ticket_url: form.ticket_url, tiers, tix })
        const tv = ticketsRowValue({ ticket_url: form.ticket_url, tiers, tix })
        const venueSel = selections.venue?.choice
        const venueTag = !selections.venue ? '' : venueSel === '' ? 'pick' : /^[0-9a-f-]{36}$/i.test(String(venueSel || '')) ? 'saved' : 'new'
        const people = [...entertainers, ...hosts].map(personName).filter(Boolean)
        const peopleNeedPick = (selections.people || []).some(p => p.choice === '')
        const row = (key) => ({ editing: editing === key, onOpen: () => openRow(key), onDone: closeRow, onCancel: cancelRow })
        const ageDress = [form.age_restriction, form.dress_code].filter(Boolean).join(' · ')
        return (
          <div className="pb-28" data-testid="review">
            {importCtx && <div className="mb-3"><ImportSourceBanner source={importCtx.source} /></div>}
            {creator && !targetId && <CreatorPostingBanner kind={creator} pages={creatorPages} form={form} onPickVenue={(patch) => { setForm(f => ({ ...f, ...patch })); setSelections(sx => ({ ...sx, venue: null })) }} />}
          <div className={FORM_GRID}>
            <div className={FORM_MEDIA}>
            {/* the flyer: about 42% of the screen height, never cropped; tap = full screen; the round button picks another flyer */}
            {detailsMode && !file && (
              <div className="mb-3">
                <FlyerDesigner design={aiFlyer} onDesigned={(d) => { if (aiFlyer?.key && aiFlyer.key !== d.key) supabase.rpc('discard_uploads', { p_paths: [aiFlyer.key] }).then(() => {}, () => {}); setAiFlyer(d); setError('') }}
                  context={designContext({ form: eff, cats, catMeta, lineup: entertainers, genreTags })}
                  onUploadOwn={() => libraryRef.current?.click()} uploadLabel="Upload my own flyer" testid="create-designer" />
                {aiFlyer && <p className="mt-2 text-xs text-gray-400" data-testid="own-flyer-note">Uploading your own flyer reads it and fills in the details from it.</p>}
              </div>
            )}
            {preview && (
              <div className="relative mb-3 flex h-[42dvh] lg:h-[min(72dvh,46rem)] items-center justify-center overflow-hidden rounded-[1.4rem] bg-white/[0.035] ring-1 ring-white/10" data-testid="flyer-box">
                <button type="button" onClick={() => setViewer(true)} aria-label="Flyer: view full screen" className="flex h-full w-full items-center justify-center" data-testid="flyer-open">
                  <FlyerPreview src={(animateOn && (approvedAnimationUrl || animatedVideoUrl)) ? (approvedAnimationUrl || animatedVideoUrl) : preview} isVideo={previewIsVideo || Boolean(animateOn && animatedVideoUrl)} className="max-h-full max-w-full object-contain" />
                </button>
                {!importId && (
                  <button type="button" onClick={() => libraryRef.current?.click()} aria-label="Replace flyer" data-testid="replace-flyer"
                    className={`${round} absolute bottom-2.5 right-2.5 h-11 w-11 bg-[#1c1c20]/85 text-brand ring-1 ring-white/15 backdrop-blur`}><ImageIcon width="20" height="20" /></button>
                )}
              </div>
            )}
            {animateOn && animatedVideoUrl && !previewIsVideo && (
              <div className="mb-3 space-y-2" data-testid="create-animate-approval">
                {approvedAnimationUrl ? (
                  <p className="px-1 text-[13px] text-white/70">Full-size animation approved. It will be the flyer when you publish.</p>
                ) : (
                  <>
                    <p className="px-1 text-[13px] text-white/70">
                      {approvingAnimation ? 'Rendering the full-size animation…' : 'This is the animation preview. Approve it to use the full-size animation as the flyer.'}
                    </p>
                    <div className="flex gap-2">
                      <button type="button" disabled={approvingAnimation} onClick={handleApproveAnimation} data-testid="create-animate-approve"
                        className="gold flex h-11 flex-[1.4] items-center justify-center rounded-2xl text-[14px] font-bold text-brand-fg disabled:opacity-60">
                        {approvingAnimation ? 'Rendering…' : 'Approve animation'}
                      </button>
                      <button type="button" disabled={approvingAnimation} onClick={handleRejectAnimation} data-testid="create-animate-reject"
                        className="flex h-11 flex-1 items-center justify-center rounded-2xl bg-white/[0.07] text-[14px] font-semibold text-white/85 ring-1 ring-white/10 disabled:opacity-50">
                        Not this one
                      </button>
                    </div>
                  </>
                )}
                {motionError && <p className="px-1 text-xs text-amber-300/90" role="status">{motionError}</p>}
              </div>
            )}
            </div>
            <div className={FORM_MAIN}>
            {reusedRead && <p className="mb-2 text-gray-400 text-xs" data-testid="reused-read">Reused the earlier read of this flyer, so there was no new AI read.</p>}

            <div className="divide-y divide-white/[0.07] overflow-hidden rounded-[1.4rem] bg-white/[0.045] ring-1 ring-white/10 backdrop-blur-xl" data-testid="review-rows">
              <ReviewRow icon={UserIcon} name="Promoter" testid="row-promoter" low={lowConf('promoters')} {...row('promoter')}
                view={form.promoter ? <span className="block truncate text-[15px] text-white">{form.promoter}</span> : <span className="block text-[15px] text-white/35">—</span>}
                edit={<input value={form.promoter} onChange={e => updateField('promoter', e.target.value)} aria-label="Promoter" placeholder="Promoter" className={reviewInput} autoFocus />} />

              <ReviewRow icon={TagIcon} name="Title" testid="row-title" low={lowConf('title')} problem={missing.title || ''} {...row('title')}
                view={<span className={`block font-display text-[19px] font-bold uppercase leading-tight tracking-wide ${form.title ? 'text-white' : 'text-white/35'}`} data-testid="review-title">{form.title || '—'}</span>}
                edit={<input value={form.title} onChange={e => updateField('title', e.target.value)} aria-label="Title" placeholder="Event title" aria-invalid={missing.title ? 'true' : undefined} className={reviewInput} autoFocus />} />

              <ReviewRow icon={CalendarIcon} name="Date" testid="row-date" low={dateNeedsCheck} problem={missing.event_date || ''} {...row('date')}
                view={<>
                  <span className={`flex flex-wrap items-center gap-y-0.5 text-[15px] font-bold uppercase tracking-wide ${dateText ? TONE[proximityTone(dateEv)] : 'text-white/35'}`} data-testid="review-date">
                    {dateText ? dateText.split(' · ').map((part, i) => <span key={i} className="whitespace-nowrap">{i ? '\u00a0·\u00a0' : ''}{part}</span>) : '—'}
                  </span>
                  {repeat && <RecurrenceChip label={repeat} className="mt-1" testid="review-recurrence" />}
                  {dateNeedsCheck && dateMeta?.raw_date_text && <span className="mt-1 block text-xs text-gray-400">Flyer says: {dateMeta.raw_date_text}</span>}
                </>}
                edit={<div className="space-y-2">
                  {form.dates.length >= 2 ? (
                    <DateRowsEditor rows={form.dates} flag={dateNeedsCheck} error={missing.event_date}
                      onChange={(i, k, v) => setForm(f => ({ ...f, dates: f.dates.map((r, j) => (j === i ? { ...r, [k]: v } : r)) }))}
                      onAdd={() => setForm(f => addDateRow(f))} onRemove={i => setForm(f => removeDateRow(f, i))} />
                  ) : (
                    <>
                      <input type="date" value={form.event_date} onChange={e => updateField('event_date', e.target.value)} aria-label="Date" aria-invalid={missing.event_date ? 'true' : undefined} className={reviewInput} data-testid="edit-date" />
                      <input type="time" value={form.start_time} onChange={e => updateField('start_time', e.target.value)} aria-label="Start time" className={reviewInput} />
                      <input type="time" value={form.end_time} onChange={e => updateField('end_time', e.target.value)} aria-label="End time" className={reviewInput} />
                      {form.end_date && <input type="date" value={form.end_date} onChange={e => updateField('end_date', e.target.value)} aria-label="Last date" className={reviewInput} />}
                      <button type="button" onClick={() => setForm(f => addDateRow(f))} aria-label="The flyer prints more than one date" className="inline-flex min-h-[40px] items-center gap-1.5 px-1 text-[13px] text-white/50" data-testid="add-dates"><PlusIcon width="14" height="14" /><CalendarIcon width="14" height="14" /></button>
                    </>
                  )}
                  {dateMeta && (dateMeta.raw_date_text || dateMeta.tz) && (
                    <div className="flex flex-wrap items-center gap-2 text-xs text-gray-400">
                      {dateMeta.raw_date_text && <span>Flyer says: <span className="text-gray-200">{dateMeta.raw_date_text}</span></span>}
                      <DateBadge meta={dateMeta} />
                      {dateMeta.tz && dateMeta.tz_source !== 'geocoded' && dateMeta.tz_source !== 'provided' && <span className="text-amber-400">Time zone: {dateMeta.tz} (estimated)</span>}
                    </div>
                  )}
                </div>} />

              <ReviewRow icon={MapPinIcon} name="Venue" testid="row-venue" low={lowConf('venue') || lowConf('address')} problem={missing.venue || (venueTag === 'pick' ? 'Pick a match' : '')} {...row('venue')}
                view={<>
                  <span className="flex items-center gap-2">
                    <span className={`truncate text-[15px] font-semibold ${form.venue ? 'text-white' : 'text-white/35'}`}>{form.venue || '—'}</span>
                    <YourVenueTag show={creator === 'venue' && isOwnVenue(creatorPages, form)} />
                    {venueTag === 'saved' && <span className="inline-flex h-5 shrink-0 items-center gap-1 rounded-full bg-brand/15 px-2 text-[11px] text-brand" data-testid="venue-tag"><CheckIcon width="11" height="11" />Saved</span>}
                    {venueTag === 'new' && <span className="inline-flex h-5 shrink-0 items-center gap-1 rounded-full bg-white/10 px-2 text-[11px] text-white/70" data-testid="venue-tag"><PlusIcon width="11" height="11" />New</span>}
                  </span>
                  {(form.venue_address || form.city || form.state) && <span className="block truncate text-[13px] text-white/55">{[form.venue_address, [form.city, form.state].filter(Boolean).join(', ')].filter(Boolean).join(', ')}</span>}
                </>}
                edit={<div className="space-y-2">
                  <input value={form.venue} onChange={e => updateField('venue', e.target.value)} aria-label="Venue name" placeholder="Venue name" aria-invalid={missing.venue ? 'true' : undefined} className={reviewInput} autoFocus />
                  <input value={form.venue_address} onChange={e => updateField('venue_address', e.target.value)} aria-label="Street address" placeholder="Street address" className={reviewInput} />
                  <div className="grid grid-cols-[1fr_5rem] gap-2">
                    <input value={form.city} onChange={e => updateField('city', e.target.value)} aria-label="City" placeholder="City" className={reviewInput} />
                    <input value={form.state} onChange={e => updateField('state', e.target.value)} aria-label="State" placeholder="State" className={reviewInput} />
                  </div>
                  <MatchPanel status={matchStatus} selections={{ venue: selections.venue, people: [] }} venueLabel={form.venue || form.venue_address} onVenue={setVenueSel} onPerson={() => {}} />
                </div>} />

              <ReviewRow icon={TicketIcon} name={tv.kind === 'empty' ? 'Tickets: add RSVP or tickets' : 'Tickets'} testid="row-tickets" sheet onOpen={() => { closeRow(); setSheet('tickets') }}
                low={lowConf('ticket_url') || lowConf('ticket_pricing_tiers')} problem={Object.values(tixErrors)[0] || ''}
                view={tv.kind === 'empty'
                  ? <span className={`${round} h-10 w-10 border border-dashed border-brand/60 text-brand`} aria-hidden="true"><PlusIcon width="20" height="20" /></span>
                  : tv.kind === 'link'
                    ? <span className="flex items-center gap-2 text-[15px]" data-testid="tickets-value">
                        <span className="flex min-w-0 items-center gap-1.5 text-brand"><LinkIcon width="15" height="15" className="shrink-0" /><span className="truncate underline decoration-brand/40 underline-offset-2">{tv.main}</span></span>
                        {tv.extra && <span className="shrink-0 text-white/55">· {tv.extra}</span>}
                      </span>
                    : <span className="flex items-center gap-2 whitespace-nowrap text-[15px] text-white" data-testid="tickets-value">
                        <span className="shrink-0">{tv.main}</span>
                        {tv.extra && <span className="min-w-0 truncate text-white/55">· {tv.extra}</span>}
                      </span>} />

              <ReviewRow icon={MusicIcon} name="Entertainers" testid="row-entertainers" sheet onOpen={() => { closeRow(); setSheet('people') }}
                low={lowConf('entertainers')} problem={peopleNeedPick ? 'Pick a match' : ''}
                view={people.length
                  ? <span className="block truncate text-[15px] text-white">{people.join(', ')}</span>
                  : <span className={`${round} h-10 w-10 border border-dashed border-white/25 text-white/60`} aria-hidden="true"><PlusIcon width="20" height="20" /></span>} />

              <ReviewRow icon={FilterIcon} name="Category" testid="row-category" sheet onOpen={() => { closeRow(); setSheet('category') }}
                view={normCategory(form.category) || form.category || (catMeta.on && cats.genres.length)
                  ? <span className="block truncate text-[15px] text-white">{[normCategory(form.category) ? labelOf(catMeta.types || EVENT_TYPES, normCategory(form.category)) : form.category, ...(catMeta.on ? cats.genres.map(g => labelOf(catMeta.genres, g)) : [])].filter(Boolean).join(' · ')}</span>
                  : <span className={`${round} h-10 w-10 border border-dashed border-white/25 text-white/60`} aria-hidden="true"><PlusIcon width="20" height="20" /></span>} />

              <ReviewRow icon={NoteIcon} name="Description" testid="row-description" sheet onOpen={() => { closeRow(); setSheet('description') }}
                view={form.description || ageDress
                  ? <>
                      {form.description && <span className="block truncate text-[15px] text-white">{form.description}</span>}
                      {ageDress && <span className="block truncate text-[13px] text-white/55">{ageDress}</span>}
                    </>
                  : <span className={`${round} h-10 w-10 border border-dashed border-white/25 text-white/60`} aria-hidden="true"><PlusIcon width="20" height="20" /></span>} />
            </div>

            {/* + promo media: extra pictures / videos, attached to the event right after it is posted */}
            <div className="mt-3 flex items-center gap-2 overflow-x-auto pb-1" data-testid="promo-strip">
              {promo.map((x, i) => (
                <div key={x.url} className="relative h-16 w-14 shrink-0 overflow-hidden rounded-xl bg-white/[0.06] ring-1 ring-white/10" data-testid="promo-thumb">
                  {x.isVideo ? <video src={x.url} muted playsInline className="h-full w-full object-cover" /> : <img src={x.url} alt="" className="h-full w-full object-cover" />}
                  <button type="button" onClick={() => removePromo(i)} aria-label={`Remove ${x.file.name}`} className={`${round} absolute right-0.5 top-0.5 h-6 w-6 bg-black/70 text-white`}><CloseIcon width="12" height="12" /></button>
                </div>
              ))}
              {promo.length < PROMO_MAX && (
                <button type="button" onClick={() => promoRef.current?.click()} aria-label="Add promo media" data-testid="promo-add"
                  className="inline-flex h-16 shrink-0 items-center gap-1.5 rounded-xl border border-dashed border-brand/50 px-3.5 text-[14px] text-brand">
                  <PlusIcon width="18" height="18" /><ImageIcon width="18" height="18" />{promo.length === 0 && <span>Promo</span>}
                </button>
              )}
              <input ref={promoRef} type="file" accept={FLYER_ACCEPT} multiple className="sr-only" onChange={onPromoFiles} data-testid="promo-input" />
            </div>

            {/* notices under the rows */}
            <div className="mt-3 space-y-2 text-sm">
              <ReviewFlagsBanner compact />
              <DupNotice hits={dupHits} date={eff.event_date} />
              {importCtx && fpState === 'unchecked' && (
                <p className="text-xs text-gray-400" role="status" data-testid="fp-unchecked">Couldn’t check for duplicates. You can still publish.</p>
              )}
              <SeriesControl match={seriesMatch} choice={seriesChoice} onChoice={setSeriesChoice} eventDate={eff.event_date} venue={form.venue} />
              {result && (
                <SubmitResult key={JSON.stringify([result.action, result.kind, result.event_id])} result={result} busy={loading}
                  onChoose={chooseResult} onCancel={closeResult}
                  onOpen={(id) => { closeResult(); nav(`/?focus=${encodeURIComponent(id)}`) }}
                  onReread={(id) => { closeResult(); nav(`/me/events?reread=${encodeURIComponent(id)}`) }} />
              )}
              {importCtx && <ImportSourcePanel source={importCtx.source} />}
              {error && !result && (
                <div role="alert" data-testid="publish-error" className="flex items-center gap-3 rounded-2xl px-4 py-3 text-sm" style={GOLD_GLASS_INLINE}>
                  <WarnIcon />
                  <span className="min-w-0 flex-1">{error}</span>
                  <button type="button" onClick={() => setError('')} aria-label="Dismiss" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[#f6ecd0]/80"><CloseIcon width="16" height="16" /></button>
                </div>
              )}
            </div>

            </div>
          </div>
            {!sheet && (
              <FloatingActions aboveTabbar label={loading ? 'Publishing…' : 'Confirm & Publish'} onClick={publish} busy={loading} testid="create-publish"
                back={{ label: 'Back', icon: BackIcon, onClick: () => { setEditing(''); if (importId) nav('/import'); else setStep(1) }, testid: 'create-back' }} />
            )}

            {sheet === 'tickets' && (
              <TallSheet title="Tickets" icon={TicketIcon} onClose={() => setSheet('')} peek={preview} peekIsVideo={previewIsVideo} testid="sheet-tickets">
                <ReviewTickets ticketUrl={form.ticket_url} setTicketUrl={v => updateField('ticket_url', v)} tiers={tiers} setTiers={setTiers} tix={tix} setTix={setTix}
                  errors={tixErrors} priceRaw={dateMeta?.ticket_price_raw} tableInfo={dateMeta?.table_reservation_info} eventDate={eff.event_date} />
              </TallSheet>
            )}
            {sheet === 'people' && (
              <TallSheet title="Entertainers" icon={MusicIcon} onClose={() => setSheet('')} peek={preview} peekIsVideo={previewIsVideo} testid="sheet-entertainers">
                <ReviewPeople lists={{ entertainers, hosts, sponsors }} onAdd={addPerson} onRemove={removePerson} suggestions={suggestions} igTags={igTags} genreTags={genreTags}
                  matchPanel={<MatchPanel status={matchStatus} selections={{ venue: null, people: selections.people }} onVenue={() => {}} onPerson={setPersonSel} />} />
              </TallSheet>
            )}
            {sheet === 'category' && (
              <TallSheet title="Category" icon={FilterIcon} onClose={() => setSheet('')} peek={preview} peekIsVideo={previewIsVideo} testid="sheet-category">
                <CategoryPicker category={form.category} setCategory={v => updateField('category', v)} cats={cats} setCats={setCats} onGenresTouched={() => { genresTouched.current = true }}
                  source={{ title: form.title, description: form.description, event_date: eff.event_date }} />
              </TallSheet>
            )}
            {sheet === 'description' && (
              <TallSheet title="Description" icon={NoteIcon} onClose={() => setSheet('')} peek={preview} peekIsVideo={previewIsVideo} testid="sheet-description">
                <div className="space-y-3">
                  <textarea value={form.description} onChange={e => updateField('description', e.target.value)} rows={6} aria-label="Description" placeholder="Description" className={`${reviewInput} py-3 leading-relaxed`} data-testid="edit-description" />
                  <div className="grid grid-cols-2 gap-2">
                    <input value={form.age_restriction} onChange={e => updateField('age_restriction', e.target.value)} aria-label="Age" placeholder="Age (21+)" className={reviewInput} data-testid="edit-age" />
                    <input value={form.dress_code} onChange={e => updateField('dress_code', e.target.value)} aria-label="Dress code" placeholder="Dress code" className={reviewInput} data-testid="edit-dress" />
                  </div>
                </div>
              </TallSheet>
            )}
            {viewer && preview && (
              <MediaViewer ev={{ title: form.title, flyer_url: previewIsVideo ? null : preview, flyer_media_url: previewIsVideo ? preview : null, flyer_media_type: previewIsVideo ? 'video' : 'image' }} onClose={() => setViewer(false)} />
            )}
          </div>
        )
      })()}

      {step === 5 && done && (
        <div className="flex flex-col items-center pb-28 pt-6 text-center" data-testid="create-success">
          <span className={`${round} h-20 w-20 bg-brand text-brand-fg shadow-[0_10px_30px_rgb(0_0_0/0.45)]`} aria-hidden="true"><CheckIcon width="40" height="40" /></span>
          <h2 className="mt-4 text-xl font-bold text-white" data-testid="success-title">{done.waiting ? 'Waiting for approval' : 'Posted'}</h2>
          {done.title && <p className="mt-1 max-w-xs truncate font-display text-lg font-semibold uppercase tracking-wide text-white/80">{done.title}</p>}
          {preview && <FlyerPreview src={preview} isVideo={previewIsVideo} className="mt-4 max-h-[30dvh] max-w-[70%] rounded-2xl object-contain ring-1 ring-white/10" />}
          {done.promo && (
            <p className="mt-3 inline-flex items-center gap-1.5 text-sm text-gray-400" role="status" data-testid="promo-status">
              <ImageIcon width="15" height="15" />
              {done.promo === 'busy' ? <span className="animate-pulse">Adding promo media…</span> : <span>{promoSummary(done.promo) || 'Promo media done'}</span>}
            </p>
          )}
          <div className="mt-6 grid w-full max-w-xs grid-cols-2 gap-3">
            <button type="button" onClick={() => nav(done.waiting ? '/me/events' : `/?focus=${encodeURIComponent(done.eventId)}`)} aria-label="View the event" data-testid="success-view"
              className="flex min-h-[52px] items-center justify-center gap-2 rounded-2xl bg-white/10 text-[15px] font-semibold text-white ring-1 ring-white/15"><EyeIcon width="20" height="20" />View</button>
            <button type="button" onClick={() => nav('/create', { state: { fresh: Date.now() } })} aria-label="Add another event" data-testid="success-another"
              className="flex min-h-[52px] items-center justify-center gap-2 rounded-2xl bg-brand text-[15px] font-bold text-brand-fg"><PlusIcon width="20" height="20" />Another</button>
          </div>
        </div>
      )}
      <ContentFlagSheet sheet={flagSheet} onClose={closeFlagSheet} onAccept={async () => { await acceptRules(); setFlagSheet(null) }} />
    </div>
  )
}
