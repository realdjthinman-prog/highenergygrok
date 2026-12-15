import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../../lib/auth'
import { listPartyRequests, setPartyRequest, ticketErrorText } from '../../lib/ticketApi'
import { showToast } from '../../lib/toast'
import { Chip, RoundBtn, Empty } from '../../components/tix/TixUi'
import { BackIcon, ShieldIcon, UsersIcon, MailIcon, CheckIcon, HourglassIcon, BanIcon } from '../../components/Icons'

// Party requests (5+ guests), ADMIN ONLY for now (user, 2026-12-10): /admin/party-requests. A plain list: who, how many, the note, the event.
// The custom quote is a manual follow-up (an email or a call); here an admin marks a request Quoted or Closed and can keep a note.
const STATUS = { new: ['New', 'amber', HourglassIcon], quoted: ['Quoted', 'gold', CheckIcon], closed: ['Closed', 'grey', BanIcon] }
const TABS = [['new', 'New'], ['quoted', 'Quoted'], ['closed', 'Closed']]

export default function PartyRequests() {
  const { ready, isAdmin } = useAuth()
  const nav = useNavigate()
  const [tab, setTab] = useState('new')
  const [rows, setRows] = useState(null)
  const [error, setError] = useState('')
  useEffect(() => {
    if (!isAdmin) return
    let live = true
    setRows(null); setError('')
    listPartyRequests().then(r => { if (live) setRows(r.requests || []) }, e => { if (live) { setError(ticketErrorText(e)); setRows([]) } })
    return () => { live = false }
  }, [isAdmin])
  if (!ready) return <div className="skeleton mx-auto mt-6 h-64 max-w-md" />
  if (!isAdmin) return <Empty title="Admins only">Party requests aren’t available on this account.</Empty>
  const mark = async (r, status) => {
    const note = status === 'quoted' ? (window.prompt('Quote note (optional, only admins see it)', r.admin_note || '') ?? null) : undefined
    if (note === null) return
    try {
      const out = await setPartyRequest({ id: r.id, status, adminNote: note || undefined })
      setRows(x => x.map(y => (y.id === r.id ? { ...y, status: out.status, admin_note: out.admin_note ?? y.admin_note } : y)))
    } catch (e) { showToast({ text: ticketErrorText(e) }) }
  }
  const shown = (rows || []).filter(r => r.status === tab)
  const count = (k) => (rows || []).filter(r => r.status === k).length
  return (
    <div className="page-compact mx-auto pb-8" data-testid="party-requests">
      <div className="mb-4 flex items-center gap-3">
        <RoundBtn icon={BackIcon} label="Back" onClick={() => nav(-1)} />
        <h1 className="flex-1 font-display text-[22px] font-semibold">Party requests</h1>
        <span className="inline-flex items-center gap-1 rounded-full bg-brand/10 px-2 py-0.5 text-[10.5px] font-bold uppercase tracking-wide text-brand ring-1 ring-brand/35"><ShieldIcon width="12" height="12" />Admin</span>
      </div>
      <div className="mb-3 grid grid-cols-3 gap-1 rounded-full bg-white/[0.06] p-1" role="tablist">
        {TABS.map(([k, label]) => (
          <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)}
            className={`flex h-10 items-center justify-center gap-1.5 rounded-full text-[14px] font-semibold ${tab === k ? 'bg-brand text-brand-fg' : 'text-white/70'}`}>
            {label}{count(k) > 0 && <span className={`min-w-[20px] rounded-full px-1.5 text-[11px] leading-5 ${tab === k ? 'bg-black/20' : 'bg-white/10'}`}>{count(k)}</span>}
          </button>
        ))}
      </div>
      {error && <p className="mb-2 text-sm text-red-300" role="alert">{error}</p>}
      {!rows && !error && <div className="skeleton h-40" />}
      {rows && !shown.length && !error && <p className="py-8 text-center text-sm text-white/45">Nothing here</p>}
      <ul className="space-y-2">
        {shown.map(r => {
          const [label, tone, Icon] = STATUS[r.status] || STATUS.new
          return (
            <li key={r.id} className="rounded-2xl bg-white/[0.05] p-3.5 ring-1 ring-white/10" data-testid="party-row">
              <div className="flex items-center gap-2">
                <span className="min-w-0 flex-1 truncate font-semibold text-white">{r.name}</span>
                <Chip tone="gold" icon={UsersIcon}>{r.guests}</Chip>
                <Chip tone={tone} icon={Icon}>{label}</Chip>
              </div>
              <p className="mt-0.5 truncate text-[12.5px] text-white/50">{r.event?.title}</p>
              {r.note && <p className="mt-2 text-[14px] leading-snug text-white/80">{r.note}</p>}
              {r.admin_note && <p className="mt-2 rounded-xl bg-brand/10 px-3 py-2 text-[13px] text-brand">{r.admin_note}</p>}
              <div className="mt-3 flex items-center gap-2">
                <a href={`mailto:${r.email}?subject=${encodeURIComponent(`Your party request for ${r.event?.title || 'the event'}`)}`} aria-label={`Email ${r.name}`} className="flex h-10 w-10 items-center justify-center rounded-full bg-white/[0.07] text-white/80"><MailIcon width="18" height="18" /></a>
                <span className="flex-1" />
                {r.status !== 'quoted' && <button type="button" onClick={() => mark(r, 'quoted')} aria-label="Mark quoted" className="flex h-10 items-center gap-1.5 rounded-full bg-brand/15 px-3.5 text-[14px] font-semibold text-brand"><CheckIcon width="16" height="16" />Quoted</button>}
                {r.status !== 'closed' && <button type="button" onClick={() => mark(r, 'closed')} aria-label="Close request" className="flex h-10 w-10 items-center justify-center rounded-full bg-white/[0.07] text-white/70"><BanIcon width="18" height="18" /></button>}
              </div>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
