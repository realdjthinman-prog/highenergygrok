import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '../lib/auth'
import { copyText } from '../lib/clipboard'
import { showToast } from '../lib/toast'
import { canOpenSms } from '../lib/shareIntents'
import { noteOutbound } from '../lib/updateGuard'
import { formatDay } from '../lib/eventTime'
import {
  parseVCards, parsePastedContacts, fromPickerContacts, canPickContacts, contactsToRows, mergeRows, rowsToUpsert,
  invitePhone, prettyPhone, newRowId,
} from '../lib/vcardParse'
import {
  adminListProfileInvites, adminUpsertProfileInvites, loadInviteEvents, eventGiveaway, inviteMessage, inviteUrl, smsToHref, NYE_EVENT_ID,
} from '../lib/adminInvites'
import InvitePageAttach from '../components/InvitePageAttach'

// /admin/invites : personal profile invites. Import contacts (Android picker, iPhone .vcf export, paste or one by one), review the
// names, VIP badge and optional free ticket, create the /i/<code> links, then copy or text each person's link. Nothing is sent automatically.

const input = 'min-h-[44px] w-full rounded-control bg-raised px-3 text-base ring-1 ring-white/10 focus:outline-none focus:ring-brand/60'
const btn = 'touch rounded-control bg-raised px-3 text-sm font-semibold disabled:opacity-50'
const gold = 'touch rounded-control bg-brand px-4 text-sm font-bold text-brand-fg disabled:opacity-50'
const money = (c) => '$' + (c % 100 === 0 ? c / 100 : (c / 100).toFixed(2))

function Toggle({ on, onChange, label, testid, disabled }) {
  return (
    <button type="button" role="switch" aria-checked={!!on} aria-label={label} disabled={disabled} onClick={() => onChange(!on)} data-testid={testid}
      className={'relative h-7 w-12 shrink-0 rounded-full transition disabled:opacity-40 ' + (on ? 'bg-brand' : 'bg-white/20')}>
      <span className={'absolute top-0.5 h-6 w-6 rounded-full bg-white transition-all ' + (on ? 'left-[22px]' : 'left-0.5')} />
    </button>
  )
}

export default function AdminInvites() {
  const auth = useAuth()
  const [invites, setInvites] = useState(null)
  const [loadError, setLoadError] = useState('')
  const [events, setEvents] = useState([])
  const [rows, setRows] = useState([])
  const [notes, setNotes] = useState([])
  const [paste, setPaste] = useState('')
  const [manual, setManual] = useState({ name: '', phone: '' })
  const [bulkEvent, setBulkEvent] = useState(NYE_EVENT_ID)
  const [giveaway, setGiveaway] = useState({})
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState('')
  const [saved, setSaved] = useState('')
  const [filter, setFilter] = useState('all')
  const [q, setQ] = useState('')
  const [picker, setPicker] = useState(false)
  const fileRef = useRef(null)

  useEffect(() => { setPicker(canPickContacts()) }, [])

  const load = useCallback(async () => {
    setLoadError('')
    try { setInvites(await adminListProfileInvites()) } catch (e) { setLoadError(e?.message || 'Could not load invites'); setInvites([]) }
  }, [])
  useEffect(() => { if (auth.isAdmin) { load(); loadInviteEvents().then(setEvents, () => setEvents([])) } }, [auth.isAdmin, load])

  const eventTitle = useCallback((id) => {
    const e = events.find((x) => x.id === id)
    return e ? e.title : ''
  }, [events])
  const eventLabel = (e) => [e.title, e.venue, e.event_date ? formatDay(e.event_date) : ''].filter(Boolean).join(' · ')

  const wantedEvents = useMemo(() => [...new Set([bulkEvent, ...rows.map((r) => r.freeEventId)].filter(Boolean))], [bulkEvent, rows])
  useEffect(() => {
    for (const id of wantedEvents) if (!(id in giveaway)) eventGiveaway(id).then((g) => setGiveaway((x) => ({ ...x, [id]: g })))
  }, [wantedEvents, giveaway])

  const existingByPhone = useMemo(() => new Map((invites || []).map((i) => [i.phone_e164, i])), [invites])

  function addContacts(parsed, source) {
    const incoming = contactsToRows(parsed.contacts)
    const { rows: next, merged } = mergeRows(rows, incoming)
    const n = []
    const added = next.length - rows.length
    n.push(`${added} contact${added === 1 ? '' : 's'} added from ${source}.`)
    if (merged) n.push(`${merged} duplicate${merged === 1 ? '' : 's'} (same phone number) merged.`)
    if (parsed.skippedNoPhone) n.push(`Skipped ${parsed.skippedNoPhone} contact${parsed.skippedNoPhone === 1 ? '' : 's'} without a phone number.`)
    if (parsed.badPhones?.length) n.push(`Could not read ${parsed.badPhones.length} phone number${parsed.badPhones.length === 1 ? '' : 's'}: ${parsed.badPhones.slice(0, 3).join(', ')}`)
    setRows(next)
    setNotes(n)
    setSaveError(''); setSaved('')
  }

  async function pickContacts() {
    try {
      const props = await navigator.contacts.getProperties?.().catch(() => ['name', 'tel'])
      const want = ['name', 'tel'].filter((p) => !props || props.includes(p))
      const list = await navigator.contacts.select(want.length ? want : ['name', 'tel'], { multiple: true })
      if (list?.length) addContacts(fromPickerContacts(list), 'your contacts')
    } catch (e) { if (e?.name !== 'AbortError') showToast({ text: 'Could not open your contacts' }) }
  }

  async function onFile(e) {
    const f = e.target.files?.[0]
    e.target.value = ''
    if (!f) return
    try {
      const text = await f.text()
      const parsed = parseVCards(text)
      if (!parsed.total) { setNotes(['That file has no contacts in it. Export a .vcf (vCard) file from Contacts.']); return }
      addContacts(parsed, f.name || 'the .vcf file')
    } catch { setNotes(['Could not read that file.']) }
  }

  function addPaste() {
    if (!paste.trim()) return
    addContacts(parsePastedContacts(paste), 'the pasted list')
    setPaste('')
  }

  function addManual(e) {
    e.preventDefault()
    const ph = invitePhone(manual.phone)
    if (!ph) { setNotes(['Enter a 10-digit US number, or start with + and the country code.']); return }
    addContacts({ contacts: [{ name: manual.name.trim(), phones: [{ raw: manual.phone, e164: ph, label: '', types: [] }] }], skippedNoPhone: 0 }, 'manual entry')
    setManual({ name: '', phone: '' })
  }

  const patch = (id, p) => setRows((rs) => rs.map((r) => (r.id === id ? { ...r, ...p } : r)))
  const selected = rows.filter((r) => r.include)
  const allOn = rows.length > 0 && selected.length === rows.length

  function bulkFree(on) {
    setRows((rs) => rs.map((r) => (r.include ? { ...r, freeEventId: on ? bulkEvent : '' } : r)))
  }
  const bulkOn = selected.length > 0 && !!bulkEvent && selected.every((r) => r.freeEventId === bulkEvent)

  const freeCounts = useMemo(() => {
    const m = {}
    for (const r of selected) {
      if (!r.freeEventId) continue
      const ex = existingByPhone.get(invitePhone(r.phone))
      if (ex && ex.free_event_id === r.freeEventId) continue
      m[r.freeEventId] = (m[r.freeEventId] || 0) + 1
    }
    return m
  }, [selected, existingByPhone])

  async function save() {
    const { payload, errors, count } = rowsToUpsert(rows)
    if (!count) { setSaveError('Select at least one contact.'); return }
    if (errors.length) { setSaveError(errors.join(' · ')); return }
    setSaving(true); setSaveError(''); setSaved('')
    try {
      const out = await adminUpsertProfileInvites(payload)
      const k = out.length || count
      setSaved(`Saved ${k} invite${k === 1 ? '' : 's'}. Their links are below.`)
      setRows((rs) => rs.filter((r) => !r.include))
      setNotes([])
      await load()
    } catch (e) { setSaveError(e?.message || 'Could not save the invites') }
    setSaving(false)
  }

  function editInvite(inv) {
    const row = { id: newRowId(), include: true, name: inv.display_name || '', phones: [{ raw: inv.phone_e164, e164: inv.phone_e164, label: '', types: [] }],
      phone: inv.phone_e164, vip: inv.vip_badge !== false, freeEventId: inv.free_event_id || '', hadFreeEvent: !!inv.free_event_id && !inv.claimed,
      page: inv.page_kind && inv.page_id ? { kind: inv.page_kind, id: inv.page_id, name: inv.page?.name || '', info: inv.page || null } : null }
    const { rows: next } = mergeRows(rows.filter((r) => r.phone !== inv.phone_e164), [row])
    setRows(next)
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  const shown = useMemo(() => {
    const list = invites || []
    const s = q.trim().toLowerCase()
    const digits = s.replace(/\D/g, '')
    return list.filter((i) => (filter === 'all' || (filter === 'claimed' ? i.claimed : !i.claimed)))
      .filter((i) => !s || String(i.display_name || '').toLowerCase().includes(s) || (digits && String(i.phone_e164 || '').includes(digits)))
  }, [invites, filter, q])

  const copy = async (text, ok) => showToast({ text: (await copyText(text)) ? ok : 'Couldn’t copy', ms: 2200 })

  // Open Messages straight to this person, inside the tap. This used to open the phone's share sheet first (navigator.share),
  // which builds its own link preview before Messages opens and left the share stuck on "creating preview". sms: keeps the tap's
  // user gesture, addresses the invited phone, and Messages builds the /i/ link preview itself.
  async function textInvite(inv) {
    const msg = inviteMessage(inv, eventTitle(inv.free_event_id))
    if (canOpenSms()) { noteOutbound(); window.location.href = smsToHref(inv.phone_e164, msg); return }
    showToast({ text: (await copyText(msg)) ? 'Message copied. Paste it into a text' : 'Couldn’t copy the message', ms: 3000 })
  }

  if (!auth.ready || (auth.user && !auth.accessReady)) return <p className="p-6 text-sm text-gray-400" role="status">Loading…</p>
  if (!auth.isAdmin) return <div className="page-content mx-auto card p-5 text-sm text-gray-400">Admins only. <Link to="/" className="text-primary">Back to events</Link></div>

  return (
    <div className="page-content mx-auto space-y-4 pb-10" data-testid="admin-invites">
      <div>
        <Link to="/profile" className="text-sm text-gray-400">← Profile</Link>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight">Profile invites</h1>
        <p className="mt-1 text-sm text-gray-400">Personal /i/ links that greet each person by name, unlock the VIP badge, and can carry a free ticket. Import contacts, check the list, create the links, then copy or text them yourself. Nothing is sent automatically.</p>
      </div>

      <section className="card space-y-3 p-4" data-testid="invite-import">
        <h2 className="font-semibold">Add contacts</h2>
        <div className="flex flex-wrap gap-2">
          {picker && <button type="button" onClick={pickContacts} className={gold} data-testid="pick-contacts">Pick from contacts</button>}
          <button type="button" onClick={() => fileRef.current?.click()} className={picker ? btn : gold} data-testid="upload-vcf">Upload .vcf file</button>
          <input ref={fileRef} type="file" accept=".vcf,text/vcard,text/x-vcard,text/directory" onChange={onFile} className="hidden" data-testid="vcf-input" />
        </div>
        <p className="text-xs text-gray-400">iPhone: Contacts → Lists → press and hold a list → Export → Save to Files, then upload that .vcf here. Android Chrome can pick contacts directly.</p>
        <div className="space-y-2">
          <label className="block text-sm font-medium" htmlFor="invite-paste">Paste a list</label>
          <textarea id="invite-paste" value={paste} onChange={(e) => setPaste(e.target.value)} rows={3} placeholder={'Aaliyah, 313-555-0101\n3135550102 Marcus'} data-testid="paste-input"
            className="w-full rounded-control bg-raised p-3 text-base ring-1 ring-white/10 focus:outline-none focus:ring-brand/60" />
          <button type="button" onClick={addPaste} disabled={!paste.trim()} className={btn} data-testid="paste-add">Add pasted contacts</button>
        </div>
        <form onSubmit={addManual} className="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_1fr_auto]">
          <input value={manual.name} onChange={(e) => setManual((m) => ({ ...m, name: e.target.value }))} placeholder="Display name" aria-label="Display name" maxLength={40} className={input} data-testid="manual-name" />
          <input value={manual.phone} onChange={(e) => setManual((m) => ({ ...m, phone: e.target.value }))} placeholder="Phone number" aria-label="Phone number" inputMode="tel" className={input} data-testid="manual-phone" />
          <button type="submit" className={btn} data-testid="manual-add">Add</button>
        </form>
        {notes.length > 0 && <p className="text-xs text-primary" role="status" data-testid="import-notes">{notes.join(' ')}</p>}
      </section>

      {rows.length > 0 && (
        <section className="card space-y-3 p-4" data-testid="invite-review">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-semibold">Review ({selected.length} of {rows.length} selected)</h2>
            <div className="flex gap-2">
              <button type="button" onClick={() => setRows((rs) => rs.map((r) => ({ ...r, include: !allOn })))} className={btn} data-testid="select-all">{allOn ? 'Deselect all' : 'Select all'}</button>
              <button type="button" onClick={() => { setRows([]); setNotes([]) }} className={btn + ' text-red-300'}>Clear</button>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 rounded-control bg-white/[0.04] p-2.5 ring-1 ring-white/10">
            <Toggle on={bulkOn} onChange={bulkFree} label="Give free ticket to all selected" testid="bulk-free" disabled={!bulkEvent || !selected.length} />
            <span className="text-sm">Give free ticket to all selected</span>
            <select value={bulkEvent} onChange={(e) => { const v = e.target.value; setBulkEvent(v); if (bulkOn && v) setRows((rs) => rs.map((r) => (r.include && r.freeEventId ? { ...r, freeEventId: v } : r))) }} aria-label="Free ticket event for all selected" className={input + ' sm:w-auto sm:flex-1'} data-testid="bulk-event">
              {!events.some((e) => e.id === NYE_EVENT_ID) && <option value={NYE_EVENT_ID}>New Year's Eve Ball · Club Caribbean</option>}
              {events.map((e) => <option key={e.id} value={e.id}>{eventLabel(e)}</option>)}
            </select>
          </div>
          {Object.entries(freeCounts).map(([id, n]) => {
            const g = giveaway[id]
            return <p key={id} className="text-xs text-gray-400" data-testid="free-count">{n} new free ticket{n === 1 ? '' : 's'} for {eventTitle(id) || 'the event'}{g ? ` · ${money(g.left_cents)} of ${money(g.cap_cents)} giveaway left` : ''}</p>
          })}
          <ul className="space-y-2">
            {rows.map((r) => {
              const ex = existingByPhone.get(invitePhone(r.phone))
              const badPhone = !invitePhone(r.phone)
              return (
                <li key={r.id} className={'space-y-2 rounded-control p-3 ring-1 ' + (r.include ? 'bg-white/[0.04] ring-white/10' : 'bg-transparent opacity-60 ring-white/5')} data-testid="stage-row">
                  <div className="flex items-center gap-2">
                    <input type="checkbox" checked={r.include} onChange={(e) => patch(r.id, { include: e.target.checked })} aria-label={'Include ' + (r.name || prettyPhone(r.phone))} className="h-5 w-5" data-testid="stage-include" />
                    <input value={r.name} onChange={(e) => patch(r.id, { name: e.target.value })} placeholder="Display name" aria-label="Display name" maxLength={40} className={input} data-testid="stage-name" />
                  </div>
                  <div className="flex gap-2 pl-7">
                    {r.phones.length > 1 ? (
                      <select value={r.phone} onChange={(e) => patch(r.id, { phone: e.target.value })} aria-label="Phone number" className={input} data-testid="stage-phone-select">
                        {r.phones.map((p) => <option key={p.e164} value={p.e164}>{prettyPhone(p.e164)}{p.label ? ' (' + p.label + ')' : ''}</option>)}
                      </select>
                    ) : (
                      <input value={r.phone} onChange={(e) => patch(r.id, { phone: e.target.value })} onBlur={() => { const p = invitePhone(r.phone); if (p) patch(r.id, { phone: p }) }} aria-label="Phone number" inputMode="tel" className={input + (badPhone ? ' ring-red-400/70' : '')} data-testid="stage-phone" />
                    )}
                  </div>
                  {badPhone && <p className="pl-7 text-xs text-red-300">Check this phone number.</p>}
                  {ex && <p className="pl-7 text-xs text-amber-300" data-testid="stage-existing">Already invited{ex.claimed ? ' and claimed' : ''}: saving updates their name and VIP badge{ex.free_event_id ? ' (their free ticket stays unless you change it)' : ''}.</p>}
                  <div className="pl-7">
                    <InvitePageAttach page={r.page || null} onChange={(pg) => patch(r.id, { page: pg, pageTouched: true })} />
                  </div>
                  <div className="flex flex-wrap items-center gap-3 pl-7">
                    <span className="flex items-center gap-2 text-sm"><Toggle on={r.vip} onChange={(v) => patch(r.id, { vip: v })} label="VIP badge" testid="stage-vip" /> VIP badge</span>
                    <select value={r.freeEventId} onChange={(e) => patch(r.id, { freeEventId: e.target.value })} aria-label="Free ticket event" className={input + ' min-w-0 flex-1'} data-testid="stage-event" disabled={!!ex?.claimed}>
                      <option value="">No free ticket</option>
                      {!events.some((e) => e.id === NYE_EVENT_ID) && <option value={NYE_EVENT_ID}>New Year's Eve Ball · Club Caribbean</option>}
                      {events.map((e) => <option key={e.id} value={e.id}>{eventLabel(e)}</option>)}
                      {r.freeEventId && r.freeEventId !== NYE_EVENT_ID && !events.some((e) => e.id === r.freeEventId) && <option value={r.freeEventId}>Current free ticket event</option>}
                    </select>
                  </div>
                </li>
              )
            })}
          </ul>
          {saveError && <p className="rounded-control bg-red-500/10 p-3 text-sm text-red-300" role="alert" data-testid="save-error">{saveError}</p>}
          <button type="button" onClick={save} disabled={saving || !selected.length} className={gold + ' w-full'} data-testid="create-invites">{saving ? 'Saving…' : `Create / update ${selected.length} invite${selected.length === 1 ? '' : 's'}`}</button>
        </section>
      )}
      {rows.length === 0 && saveError && <p className="card p-3 text-sm text-red-300" role="alert">{saveError}</p>}
      {saved && <p className="card p-3 text-sm text-primary" role="status" data-testid="save-ok">{saved}</p>}

      <section className="space-y-2" data-testid="invite-list">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-semibold">Invites{invites ? ` (${invites.length})` : ''}</h2>
          <div className="flex gap-1" role="tablist">
            {[['all', 'All'], ['unclaimed', 'Unclaimed'], ['claimed', 'Claimed']].map(([k, l]) => (
              <button key={k} type="button" role="tab" aria-selected={filter === k} onClick={() => setFilter(k)} data-testid={'filter-' + k}
                className={'touch rounded-full px-3 text-sm ' + (filter === k ? 'bg-brand font-bold text-brand-fg' : 'bg-raised')}>{l}</button>
            ))}
          </div>
        </div>
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name or phone" aria-label="Search invites" className={input} data-testid="invite-search" />
        {loadError && <p className="card p-3 text-sm text-red-400" role="alert">{loadError}</p>}
        {invites === null ? <p className="text-sm text-gray-400" role="status">Loading…</p>
          : shown.length === 0 ? <p className="card p-4 text-sm text-gray-400">{invites.length ? 'No invites match.' : 'No invites yet.'}</p>
          : <ul className="space-y-2">{shown.map((inv) => {
            const url = inviteUrl(inv)
            const msg = inviteMessage(inv, eventTitle(inv.free_event_id))
            return (
              <li key={inv.id || inv.code} className="card space-y-2 p-3" data-testid="invite-row">
                <div className="flex items-start gap-2">
                  <div className="min-w-0 flex-1">
                    <p className="flex flex-wrap items-center gap-1.5 font-semibold">
                      <span className="truncate">{inv.display_name}</span>
                      {inv.vip_badge && <span className="rounded-full bg-brand/20 px-2 text-[11px] font-bold leading-5 text-brand" data-testid="vip-badge">VIP</span>}
                    </p>
                    <p className="text-xs text-gray-400">{prettyPhone(inv.phone_e164)}{inv.free_event_id ? ' · Free ticket: ' + (eventTitle(inv.free_event_id) || 'attached') + (inv.ticket_claimed ? ' (claimed)' : '') : ''}</p>
                    <p className={'text-xs ' + (inv.claimed ? 'text-primary' : 'text-gray-400')}>{inv.page?.name ? 'Page: ' + inv.page.name + ' · ' : ''}{inv.claimed ? 'Claimed' + (inv.claimed_at ? ' ' + formatDay(String(inv.claimed_at).slice(0, 10)) : '') : 'Not claimed yet'}</p>
                    <a href={url} target="_blank" rel="noreferrer" className="block truncate text-xs text-primary underline">{url}</a>
                  </div>
                  <button type="button" onClick={() => editInvite(inv)} className="touch shrink-0 rounded-control bg-raised px-3 text-xs" data-testid="invite-edit">Edit</button>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button type="button" onClick={() => copy(url, 'Link copied')} className={btn} data-testid="copy-link">Copy link</button>
                  <button type="button" onClick={() => copy(msg, 'Message copied')} className={btn} data-testid="copy-message">Copy message</button>
                  <button type="button" onClick={() => textInvite(inv)} className={gold} data-testid="text-invite">Text / Share</button>
                </div>
              </li>
            )
          })}</ul>}
      </section>
    </div>
  )
}
