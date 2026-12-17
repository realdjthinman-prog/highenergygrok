import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '../lib/auth'
import { supabase } from '../lib/supabase'
import { formatDay, todayKey } from '../lib/eventTime'
import { emailAudience, emailCampaign, emailCampaigns, emailDrain, emailOptions, emailPreview, emailSend, emailSettings, emailTest, saveEmailSettings } from '../lib/emailApi'
import { STATUS_TEXT, audienceFilter, defaultSubject, drainAll, maskEmail, sendBlocker, sendLabel, statusTone } from '../lib/emailMarketing'

const field = 'w-full min-h-[44px] rounded-control bg-raised px-3 text-base ring-1 ring-white/10'
const when = (iso) => { try { return new Date(iso).toLocaleString('en-US', { timeZone: 'America/Detroit', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) } catch { return '' } }

function Switch({ on, onClick, disabled, label }) {
  return (
    <button type="button" role="switch" aria-checked={!!on} aria-label={label} onClick={onClick} disabled={disabled} className="touch shrink-0 rounded-full px-1 disabled:opacity-50" data-testid="reminders-switch">
      <span className={`relative block h-6 w-11 rounded-full transition-colors ${on ? 'bg-primary' : 'bg-white/15'}`} aria-hidden="true">
        <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white transition-all ${on ? 'left-[22px]' : 'left-0.5'}`} />
      </span>
    </button>
  )
}
const Chip = ({ on, onClick, children, testid }) => (
  <button type="button" onClick={onClick} aria-pressed={on} data-testid={testid} className={`min-h-[36px] rounded-full px-3 text-[13px] ring-1 ${on ? 'bg-brand text-brand-fg ring-transparent' : 'bg-raised text-gray-300 ring-white/10'}`}>{children}</button>
)

// /admin/email : turn the 24-hour reminders on, set the mailing address, and send a promo e-mail for an upcoming event to the people who opted in.
// Nothing is sent until you press Send (or switch reminders on). A test goes only to your own address.
export default function AdminEmail() {
  const auth = useAuth()
  const [st, setSt] = useState(null)             // settings payload
  const [notReady, setNotReady] = useState(false)
  const [error, setError] = useState('')
  const [events, setEvents] = useState([])
  const [opts, setOpts] = useState({ series: [], events: [] })
  const [campaigns, setCampaigns] = useState([])
  const [open, setOpen] = useState('')           // expanded campaign id
  const [detail, setDetail] = useState(null)
  const [address, setAddress] = useState('')
  const [addrMsg, setAddrMsg] = useState('')
  // composer
  const [eventId, setEventId] = useState('')
  const [mode, setMode] = useState('past')
  const [pickEvents, setPickEvents] = useState([])
  const [pickSeries, setPickSeries] = useState([])
  const [excludeRsvped, setExcludeRsvped] = useState(true)
  const [subject, setSubject] = useState('')
  const [subjectTouched, setSubjectTouched] = useState(false)
  const [message, setMessage] = useState('')
  const [count, setCount] = useState(null)
  const [preview, setPreview] = useState(null)
  const [busy, setBusy] = useState('')
  const [notice, setNotice] = useState('')
  const [progress, setProgress] = useState(null)

  const loadAll = useCallback(async () => {
    setError('')
    try {
      const s = await emailSettings()
      setSt(s); setAddress((a) => a || s?.config?.mailing_address || '')
      const [o, c] = await Promise.all([emailOptions().catch(() => ({ series: [], events: [] })), emailCampaigns().catch(() => ({ campaigns: [] }))])
      setOpts(o || { series: [], events: [] }); setCampaigns(c?.campaigns || [])
    } catch (e) { if (e?.code === 'not_ready') setNotReady(true); else setError(e?.message || 'Could not load') }
  }, [])
  useEffect(() => { if (auth.isAdmin) loadAll() }, [auth.isAdmin, loadAll])
  useEffect(() => {
    if (!auth.isAdmin) return
    supabase.from('events').select('id,title,event_date,start_time,venue').eq('status', 'active').gte('event_date', todayKey()).order('event_date', { ascending: true }).limit(80)
      .then(({ data }) => { setEvents(data || []); setEventId((cur) => cur || data?.[0]?.id || '') }, () => {})
  }, [auth.isAdmin])
  const ev = useMemo(() => events.find((e) => e.id === eventId) || null, [events, eventId])
  useEffect(() => { if (ev && !subjectTouched) setSubject(defaultSubject(ev, formatDay)) }, [ev, subjectTouched])

  const filter = useMemo(() => audienceFilter({ mode, eventIds: pickEvents, seriesIds: pickSeries, excludeRsvped }), [mode, pickEvents, pickSeries, excludeRsvped])
  const pastEmpty = mode === 'past' && !pickEvents.length && !pickSeries.length
  // live count + preview, a moment after the last change
  const seq = useRef(0)
  useEffect(() => {
    if (!auth.isAdmin || !eventId || notReady) return
    const mine = ++seq.current
    setCount(null)
    const t = setTimeout(async () => {
      try {
        const p = await emailPreview({ event_id: eventId, kind: 'campaign', subject, message, filter })
        if (mine !== seq.current) return
        setPreview(p); setCount(pastEmpty ? 0 : p.count)
      } catch (e) { if (mine === seq.current) { setPreview(null); setCount(pastEmpty ? 0 : null); if (e?.code !== 'not_ready') setError(e?.message || '') } }
    }, 350)
    return () => clearTimeout(t)
  }, [auth.isAdmin, eventId, subject, message, filter, pastEmpty, notReady])

  const toggle = (set, id) => set((a) => (a.includes(id) ? a.filter((x) => x !== id) : [...a, id]))
  const hasAddress = !!String(st?.config?.mailing_address || '').trim()
  const resend = !!st?.env?.resend
  const blocker = sendBlocker({ eventId, subject, count, hasAddress, resend, busy: !!busy, pastEmpty })

  async function saveAddr(e) {
    e.preventDefault(); setBusy('addr'); setAddrMsg(''); setError('')
    try { const s = await saveEmailSettings({ mailing_address: address.trim() }); setSt((o) => ({ ...(o || {}), ...s })); setAddrMsg('Saved.') } catch (err) { setError(err?.message || 'Could not save') }
    setBusy('')
  }
  async function setReminders(on) {
    if (on && !window.confirm('Turn on the 24-hour reminders? From now on, guests with a booking get one automatic e-mail before the event. Not marketing: it is about the place they booked.')) return
    setBusy('rem'); setError('')
    try { const s = await saveEmailSettings({ reminders_enabled: on }); setSt((o) => ({ ...(o || {}), ...s })) } catch (err) { setError(err?.message || 'Could not change it') }
    setBusy('')
  }
  async function sendTest() {
    setBusy('test'); setNotice(''); setError('')
    try { const r = await emailTest({ event_id: eventId, kind: 'campaign', subject, message }); setNotice(`Test sent to ${r.sent_to}. Only you got it.`) } catch (err) { setError(err?.message || 'The test did not send') }
    setBusy('')
  }
  async function send() {
    if (blocker) return
    if (!window.confirm(`Send “${subject.trim()}” to ${count} ${count === 1 ? 'person' : 'people'} now? This cannot be undone.`)) return
    setBusy('send'); setNotice(''); setError(''); setProgress({ sent: 0, failed: 0, remaining: count })
    try {
      const first = await emailSend({ event_id: eventId, subject: subject.trim(), message, filter, expected_count: count })
      const r = await drainAll(first.campaign_id, first, { drain: emailDrain, onProgress: setProgress })
      setNotice(r.remaining ? `Sent ${r.sent}. ${r.remaining} are still queued; press Send again to finish them.` : `Done. ${r.sent} sent${r.failed ? `, ${r.failed} failed` : ''}.`)
      await loadAll()
    } catch (err) {
      if (err?.code === 'count_changed') { setError(err.message); setCount(null) } else setError(err?.message || 'Could not send')
    }
    setProgress(null); setBusy('')
  }
  async function toggleCampaign(id) {
    if (open === id) { setOpen(''); setDetail(null); return }
    setOpen(id); setDetail(null)
    try { setDetail(await emailCampaign(id)) } catch (err) { setError(err?.message || 'Could not load') }
  }

  if (!auth.ready || (auth.user && !auth.accessReady)) return <p className="p-6 text-sm text-gray-400" role="status">Loading…</p>
  if (!auth.isAdmin) return <div className="page-content mx-auto card p-5 text-sm text-gray-400">Admins only. <Link to="/" className="text-primary">Back to events</Link></div>
  const c = st?.counts || {}
  const rs = st?.reminder_stats || {}
  const on = st?.config?.reminders_enabled === true

  return (
    <div className="page-content mx-auto space-y-4" data-testid="admin-email">
      <div>
        <Link to="/profile" className="text-sm text-gray-400">← Profile</Link>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight">Email</h1>
        <p className="mt-1 text-sm text-gray-400">Reminders go to people who booked. Promo e-mails go only to people who ticked “Email me about upcoming High Energy events”. Nothing sends until you press Send.</p>
      </div>
      {notReady && <p className="card p-3 text-sm text-amber-300" role="status">E-mail tools are not switched on yet: the database update has not been applied.</p>}
      {error && <p className="card p-3 text-sm text-red-400" role="alert" data-testid="email-error">{error}</p>}

      {st && (
        <section className="card space-y-3 p-4" data-testid="email-settings">
          <h2 className="font-semibold">Setup</h2>
          <ul className="space-y-1 text-sm">
            <li className={resend ? 'text-gray-300' : 'text-amber-300'}>{resend ? '✓' : '•'} Resend {resend ? `connected (sending from ${st.env.from})` : 'not connected: add RESEND_API_KEY in Vercel'}</li>
            <li className={st.env.cron ? 'text-gray-300' : 'text-amber-300'}>{st.env.cron ? '✓' : '•'} Daily reminder run is off (cron removed). {st.env.cron ? 'CRON_SECRET is set' : 'Needs CRON_SECRET if it is added back'}</li>
            <li className={st.env.webhook ? 'text-gray-300' : 'text-amber-300'}>{st.env.webhook ? '✓' : '•'} Bounce and spam reports {st.env.webhook ? 'are recorded' : 'are not recorded yet: add RESEND_WEBHOOK_SECRET and the Resend webhook'}</li>
          </ul>
          <form onSubmit={saveAddr} className="space-y-2">
            <label className="block text-sm text-gray-300" htmlFor="mail-address">Your mailing address (printed at the bottom of promo e-mails; the law requires it)</label>
            <input id="mail-address" className={field} value={address} onChange={(e) => setAddress(e.target.value)} maxLength={300} placeholder="High Energy Events, 123 Main St, Detroit, MI 48201" data-testid="mail-address" />
            <div className="flex items-center gap-3">
              <button type="submit" disabled={busy === 'addr'} className="min-h-[44px] rounded-control bg-raised px-4 text-sm font-semibold ring-1 ring-white/10 disabled:opacity-60">Save address</button>
              {addrMsg && <span className="text-sm text-primary" role="status">{addrMsg}</span>}
              {!hasAddress && <span className="text-sm text-amber-300">Required before any promo e-mail can send.</span>}
            </div>
          </form>
          <div className="flex items-start justify-between gap-3 border-t border-white/10 pt-3">
            <div className="min-w-0">
              <p className="font-medium">24-hour reminders {on ? <span className="text-primary">· ON</span> : <span className="text-gray-400">· off</span>}</p>
              <p className="mt-0.5 text-[13px] text-gray-400">One automatic e-mail about {st.config.reminder_lead_hours} hours before an event, to people with a booking: time, address, flyer, ticket link, add to calendar. The daily cron is off to save e-mail, so nothing is sent until it is added back to vercel.json.</p>
              <p className="mt-0.5 text-[13px] text-gray-500">Sent so far: {rs.sent || 0}{rs.failed ? `, failed: ${rs.failed}` : ''}</p>
            </div>
            <Switch on={on} onClick={() => setReminders(!on)} disabled={busy === 'rem'} label="24-hour reminders" />
          </div>
          <p className="border-t border-white/10 pt-3 text-[13px] text-gray-400" data-testid="email-counts">
            {c.opted_in || 0} opted in to promo e-mail · {c.unsubscribed || 0} unsubscribed · {c.suppressed || 0} bounced or reported · {c.guests || 0} guests with an e-mail on a booking (not opted in unless they ticked the box)
          </p>
        </section>
      )}

      <section className="card space-y-3 p-4" data-testid="email-compose">
        <h2 className="font-semibold">New promo e-mail</h2>
        <div className="space-y-1">
          <label className="block text-sm text-gray-300" htmlFor="mail-event">Event to promote</label>
          <select id="mail-event" className={field} value={eventId} onChange={(e) => { setEventId(e.target.value); setSubjectTouched(false) }} data-testid="mail-event">
            {events.length === 0 && <option value="">No upcoming events</option>}
            {events.map((e) => <option key={e.id} value={e.id}>{e.title} · {formatDay(e.event_date)}</option>)}
          </select>
        </div>
        <div className="space-y-2">
          <p className="text-sm text-gray-300">Who gets it</p>
          <div className="flex gap-2">
            <Chip on={mode === 'past'} onClick={() => setMode('past')} testid="aud-past">Past guests</Chip>
            <Chip on={mode === 'everyone'} onClick={() => setMode('everyone')} testid="aud-everyone">Everyone opted in</Chip>
          </div>
          {mode === 'past' && (
            <div className="space-y-2">
              {opts.series.length > 0 && <div><p className="mb-1 text-[12.5px] text-gray-500">Series</p><div className="flex flex-wrap gap-2">{opts.series.map((s) => <Chip key={s.id} on={pickSeries.includes(s.id)} onClick={() => toggle(setPickSeries, s.id)}>{s.name} · {s.guests}</Chip>)}</div></div>}
              {opts.events.length > 0 && <div><p className="mb-1 text-[12.5px] text-gray-500">Past events</p><div className="flex flex-wrap gap-2">{opts.events.map((e) => <Chip key={e.id} on={pickEvents.includes(e.id)} onClick={() => toggle(setPickEvents, e.id)}>{e.title} · {formatDay(e.event_date)} · {e.guests}</Chip>)}</div></div>}
              {!opts.series.length && !opts.events.length && <p className="text-[13px] text-gray-500">No opted-in guests from past events yet. They show up here as guests tick the box.</p>}
            </div>
          )}
          <label className="flex items-start gap-3 text-sm text-gray-300">
            <input type="checkbox" checked={excludeRsvped} onChange={(e) => setExcludeRsvped(e.target.checked)} className="mt-0.5 h-5 w-5 shrink-0 accent-[hsl(var(--brand))]" data-testid="exclude-rsvped" />
            <span>Leave out people who already RSVP’d or bought for this event</span>
          </label>
        </div>
        <div className="space-y-1">
          <label className="block text-sm text-gray-300" htmlFor="mail-subject">Subject</label>
          <input id="mail-subject" className={field} value={subject} onChange={(e) => { setSubject(e.target.value); setSubjectTouched(true) }} maxLength={190} data-testid="mail-subject" />
        </div>
        <div className="space-y-1">
          <label className="block text-sm text-gray-300" htmlFor="mail-message">Message (optional, shown above the event details)</label>
          <textarea id="mail-message" className={`${field} py-2`} rows={3} value={message} onChange={(e) => setMessage(e.target.value)} maxLength={2000} placeholder="Doors at 10. First 50 RSVPs skip the line." data-testid="mail-message" />
        </div>
        <p className="rounded-control bg-white/[0.04] px-3 py-2 text-sm" role="status" data-testid="mail-count">
          {count == null ? 'Counting…' : <><b className="text-primary">{count}</b> {count === 1 ? 'person' : 'people'} will get this e-mail.</>}
        </p>
        {preview?.html && (
          <div className="space-y-1">
            <p className="text-sm text-gray-300">Preview <span className="text-gray-500">· Subject: {preview.subject}</span></p>
            <iframe title="E-mail preview" srcDoc={preview.html} sandbox="" className="h-[560px] w-full rounded-control bg-[#0b0b0b] ring-1 ring-white/10" data-testid="mail-preview" />
          </div>
        )}
        {progress && <p className="text-sm text-gray-300" role="status" data-testid="mail-progress">Sending… {progress.sent} sent{progress.failed ? `, ${progress.failed} failed` : ''}, {progress.remaining} to go. Keep this page open.</p>}
        {notice && <p className="text-sm text-primary" role="status" data-testid="mail-notice">{notice}</p>}
        <div className="flex flex-col gap-2 sm:flex-row">
          <button type="button" onClick={sendTest} disabled={!eventId || !resend || !!busy} className="min-h-[48px] flex-1 rounded-control bg-raised px-4 font-semibold ring-1 ring-white/10 disabled:opacity-50" data-testid="mail-test">{busy === 'test' ? 'Sending…' : 'Send test to me'}</button>
          <button type="button" onClick={send} disabled={!!blocker} className="min-h-[48px] flex-1 rounded-control bg-brand px-4 font-bold text-brand-fg disabled:opacity-50" data-testid="mail-send">{busy === 'send' ? 'Sending…' : sendLabel(count ?? 0)}</button>
        </div>
        {blocker && blocker !== 'Working…' && <p className="text-[13px] text-gray-500" data-testid="mail-blocker">{blocker}</p>}
      </section>

      <section className="card space-y-2 p-4" data-testid="email-history">
        <h2 className="font-semibold">Sent</h2>
        {campaigns.length === 0 && <p className="text-sm text-gray-500">No promo e-mails sent yet.</p>}
        {campaigns.map((cp) => (
          <div key={cp.id} className="border-t border-white/10 pt-2 first:border-0 first:pt-0">
            <button type="button" onClick={() => toggleCampaign(cp.id)} className="flex w-full flex-col gap-1 text-left sm:flex-row sm:items-start sm:justify-between sm:gap-3" aria-expanded={open === cp.id}>
              <span className="min-w-0"><span className="block truncate font-medium">{cp.subject}</span><span className="block text-[12.5px] text-gray-500">{when(cp.created_at)} · {cp.event_title || 'event'}</span></span>
              <span className="text-[12.5px] text-gray-400 sm:shrink-0 sm:text-right">{cp.sent}/{cp.total} sent{cp.delivered ? ` · ${cp.delivered} delivered` : ''}{cp.bounced ? ` · ${cp.bounced} bounced` : ''}{cp.failed ? ` · ${cp.failed} failed` : ''}{cp.waiting ? ` · ${cp.waiting} waiting` : ''}</span>
            </button>
            {open === cp.id && (
              <ul className="mt-2 max-h-72 space-y-1 overflow-auto text-[13px]" data-testid="campaign-detail">
                {!detail && <li className="text-gray-500">Loading…</li>}
                {detail?.recipients?.map((r, i) => <li key={i} className="flex justify-between gap-3"><span className="truncate text-gray-300">{maskEmail(r.email)}</span><span className={statusTone(r.status)}>{STATUS_TEXT[r.status] || r.status}</span></li>)}
              </ul>
            )}
          </div>
        ))}
      </section>
    </div>
  )
}
