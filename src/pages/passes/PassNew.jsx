import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useAuth } from '../../lib/auth'
import { accountPrefill } from '../../lib/rsvp'
import { requireContact } from '../../lib/phoneAuth'
import { getQuote, getPassSettings, getEventPasses, passCreate, ticketErrorText } from '../../lib/ticketApi'
import { Chip, GoldButton, RoundBtn, Empty, evWhen } from '../../components/tix/TixUi'
import { BackIcon, LinkIcon, GiftIcon, UsersIcon, ShareIcon, CheckIcon, ClipboardIcon, ListIcon, TicketIcon, CloseIcon, PlusIcon } from '../../components/Icons'
import { shareLink } from '../../lib/share'
import { showToast } from '../../lib/toast'
import { slugProblem } from '../../lib/passSlug'
import { ticketSharePayload, passDeal, cleanRecipientName } from '../../lib/ticketShareText'
import { KINDS, SNAPS, MAX_PERSON_TOTAL, MAX_PER_RECIPIENT, dollars, dueFor, dueFromText, pctOff, snapOf, slugify, slugOk, giveaway, capMessage, personTotalTickets, personCreateLabel } from '../../lib/passes'

// /me/events/<id>/passes/new: make a pass link (a price for anyone who opens it), a batch for one person to hand out, or one link per person.
// The price is chosen here once and locked: every forward costs the same and the claimer pays it online. Nothing is charged to the maker.
const HOURS = [['night', 'When the night ends'], ['24', '24 hours'], ['72', '3 days'], ['168', '7 days']]
const card = 'rounded-2xl bg-white/[0.04] p-3.5 ring-1 ring-white/10'

function Ready({ made, ev, nav }) {
  const { pass, links } = made
  const msg = (l) => {
    const cnt = Number(l.seat_count) || 1
    const baseDeal = passDeal(pass)
    const deal = cnt > 1 ? cnt + ' tickets · ' + baseDeal : baseDeal
    return ticketSharePayload({ name: l.recipient_name || (links.length === 1 ? made.recipient : '') || '', deal, url: l.url, title: ev.title })
  }
  const share = async (l) => { const how = await shareLink(msg(l)); if (how === 'copied') showToast({ text: 'Message copied', ms: 2500 }) }
  const copy = async (l) => { try { await navigator.clipboard.writeText(msg(l).copyText); showToast({ text: 'Message copied', ms: 2500 }) } catch { showToast({ text: msg(l).copyText }) } }
  return (
    <div className="page-compact mx-auto pb-8" data-testid="pass-ready">
      <div className="mb-3 flex items-center gap-3"><RoundBtn icon={BackIcon} label="Back to passes" to={'/me/events/' + pass.event_id + '/passes'} /><h1 className="flex-1 font-display text-[22px] font-semibold">{pass.kind === 'link' ? (pass.label || 'Your') + '’s link is live' : pass.kind === 'bundle' ? 'Your batch is ready' : 'Your passes are ready'}</h1></div>
      <div className={card}>
        <p className="text-[12.5px] text-white/55">{pass.kind === 'bundle' ? 'Send this one link to the person who hands them out' : pass.kind === 'person' ? 'One direct link per recipient · tickets drop straight into My Tickets' : 'Post this link anywhere'}</p>
        <ul className="mt-2 space-y-2">
          {links.map((l, i) => {
            const who = l.recipient_name || (links.length === 1 ? made.recipient : '')
            const cnt = Number(l.seat_count) || 1
            const meta = [who ? 'For ' + who : '', cnt > 1 ? cnt + ' tickets' : ''].filter(Boolean).join(' · ')
            return (
              <li key={l.token || i} className="rounded-xl bg-black/30 p-2.5 ring-1 ring-white/10" data-testid="pass-ready-link">
                <p className="truncate font-mono text-[13px] text-brand" data-testid="pass-url">{l.url.replace(/^https?:\/\//, '')}</p>
                {meta && <p className="mt-1 truncate text-[12.5px] text-white/60" data-testid="pass-ready-recipient">{meta}</p>}
                <div className="mt-2 flex gap-2">
                  <button type="button" onClick={() => share(l)} className="flex h-11 flex-1 items-center justify-center gap-1.5 rounded-xl bg-brand text-[15px] font-bold text-brand-fg"><ShareIcon width="18" height="18" />Share link</button>
                  <button type="button" onClick={() => copy(l)} className="flex h-11 flex-1 items-center justify-center gap-1.5 rounded-xl bg-white/[0.08] text-[15px] font-semibold ring-1 ring-white/10"><ClipboardIcon width="18" height="18" />Copy</button>
                </div>
              </li>
            )
          })}
        </ul>
      </div>
      <ul className="mt-3 space-y-1.5 text-[13.5px] text-white/70">
        {pass.kind === 'link' && <li className="flex gap-2"><CheckIcon width="16" height="16" className="mt-0.5 text-brand" />One pass each. Up to {pass.qty} people can use it.</li>}
        <li className="flex gap-2"><CheckIcon width="16" height="16" className="mt-0.5 text-brand" />{pass.due_cents === 0 ? 'Free for the guest.' : 'They pay ' + dollars(pass.due_cents) + ' online when they claim. Never at the door.'}</li>
        <li className="flex gap-2"><CheckIcon width="16" height="16" className="mt-0.5 text-brand" />They sign in to claim. You see each claim and entry.</li>
        <li className="flex gap-2"><CheckIcon width="16" height="16" className="mt-0.5 text-brand" />Closes when the night ends.</li>
      </ul>
      <GoldButton icon={ListIcon} onClick={() => nav('/me/passes/stats/' + pass.id)} className="mt-5" data-testid="pass-see-stats">See link stats</GoldButton>
    </div>
  )
}

export default function PassNew() {
  const { id } = useParams()
  const nav = useNavigate()
  const { user } = useAuth()
  const [q, setQ] = useState(null)
  const [settings, setSettings] = useState(null)
  const [committed, setCommitted] = useState(0)
  const [err, setErr] = useState('')
  const [kind, setKind] = useState('link')
  const [label, setLabel] = useState('')
  const [recipient, setRecipient] = useState('')
  const [personRows, setPersonRows] = useState([{ name: '', qty: 1 }])   // one link per person: each row = 1 recipient link + ticket count
  const [slug, setSlug] = useState('')
  const [slugTouched, setSlugTouched] = useState(false)
  const [tierId, setTierId] = useState('')
  const [snap, setSnap] = useState('20')
  const [custom, setCustom] = useState('')
  const [qty, setQty] = useState(50)
  const [hold, setHold] = useState(false)
  const [ends, setEnds] = useState('night')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [made, setMade] = useState(null)

  useEffect(() => {
    let live = true
    Promise.all([getQuote(id), getPassSettings(), getEventPasses(id).catch(() => null)]).then(([quote, st, rep]) => {
      if (!live) return
      setQ(quote); setSettings(st); setCommitted(rep?.giveaway?.committed_cents || 0)
      const t = (quote.tiers || [])[0]; if (t) setTierId(t.id)
    }, (e) => { if (live) setErr(e.status === 403 ? 'forbidden' : 'error') })
    return () => { live = false }
  }, [id])
  useEffect(() => { if (kind === 'person') setPersonRows([{ name: '', qty: 1 }]); else setQty(kind === 'link' ? 50 : 4) }, [kind])
  useEffect(() => { if (!slugTouched) setSlug(slugify(label)) }, [label, slugTouched])

  const tier = (q?.tiers || []).find((t) => t.id === tierId) || null
  const face = tier ? tier.price_cents : 0
  const due = useMemo(() => {
    if (snap === 'custom') return dueFromText(face, custom)
    const s = SNAPS.find((x) => x.id === snap); return s ? dueFor(face, s.pct) : 0
  }, [snap, custom, face])
  const totalQty = kind === 'person' ? personTotalTickets(personRows) : qty
  const give = due == null ? 0 : giveaway(totalQty, face, due)
  const capCents = settings?.cap_cents ?? 40000
  const cap = capMessage(committed, give, capCents)
  const paidOff = due > 0 && settings && settings.paid_ok === false
  const needLabel = kind === 'link' ? label.trim().length < 2 : false
  const slugMsg = kind === 'link' && slug !== '' ? (slugOk(slug) ? slugProblem(slug) : 'Use 2 to 30 letters, numbers or dashes.') : ''
  const slugBad = !!slugMsg

  if (err === 'forbidden') return <Empty title="Not your event">Only the event’s owner or an admin can make passes.</Empty>
  if (err) return <Empty title="Could not open this">Check your connection and try again.</Empty>
  if (!q || !settings) return <div className="page-compact mx-auto py-6" aria-busy="true"><div className="skeleton h-96" /></div>
  if (!settings.can_create) return <Empty title="Passes are not turned on yet">Promoter passes are not open for your account yet.</Empty>
  const ev = q.event || {}
  if (made) return <Ready made={made} ev={ev} nav={nav} />
  // no ticket types (an RSVP-only event): a link can still hand out spots, at no cost; charging needs a ticket price on the event first
  const noTier = !(q.tiers || []).length

  const expiresAt = () => { const h = ends === 'night' ? 0 : Number(ends); if (!h) return null; const t = new Date(Date.now() + h * 3600e3); return ev.ends_at && new Date(ev.ends_at) < t ? null : t.toISOString() }
  const create = async () => {
    if (!requireContact(user)) return
    setBusy(true); setError('')
    try {
      const nm = user?.user_metadata?.full_name || user?.user_metadata?.name || ''
      const isPerson = kind === 'person'
      const counts = isPerson ? personRows.map((row) => Math.max(1, Math.min(MAX_PER_RECIPIENT, Number(row.qty) || 1))) : undefined
      const r = await passCreate({
        eventId: id,
        kind,
        label: label.trim() || (kind === 'bundle' ? 'Batch' : 'Passes'),
        tierId,
        dueCents: due,
        qty: totalQty,
        link_counts: counts,
        hold,
        slug: kind === 'link' && slug ? slug : undefined,
        expiresAt: expiresAt(),
        recipient_name: isPerson ? undefined : (cleanRecipientName(recipient) || undefined),
        recipient_names: isPerson ? personRows.map((row) => cleanRecipientName(row.name)) : undefined,
        name: nm || undefined,
        email: accountPrefill(user).email || undefined,
      })
      const typed = isPerson ? personRows.map((row) => row.name) : []
      // the typed names & counts drive the share message even before the recipient-name table exists on the server
      setMade({
        ...r,
        links: (r.links || []).map((l, i) => ({
          ...l,
          seat_count: l.seat_count || (isPerson ? counts[i] : 1) || 1,
          recipient_name: l.recipient_name || cleanRecipientName(typed[i]) || undefined,
        })),
        recipient: isPerson ? '' : cleanRecipientName(recipient),
      })
    } catch (e) { setError(e.code === 'over_cap' ? 'This is over the giveaway limit for the event. Lower the discount or the number of passes.' : ticketErrorText(e)) }
    setBusy(false)
  }
  const canGo = due != null && totalQty >= 1 && totalQty <= (kind === 'link' ? 500 : MAX_PERSON_TOTAL) && cap.ok && !needLabel && !slugBad && !paidOff && (!!tierId || (noTier && due === 0))
  const KindIcon = { link: LinkIcon, bundle: GiftIcon, person: UsersIcon }

  return (
    <div className="page-compact mx-auto pb-8" data-testid="pass-new">
      <div className="mb-3 flex items-center gap-3"><RoundBtn icon={BackIcon} label="Back" onClick={() => nav(-1)} /><h1 className="flex-1 font-display text-[22px] font-semibold">New pass</h1></div>
      <div className={'mb-3 ' + card}><p className="font-display text-[16px] font-semibold uppercase">{ev.title}</p><p className="text-[12.5px] text-white/55">{evWhen(ev)}{ev.venue ? ' · ' + ev.venue : ''}</p></div>

      <p className="mb-1.5 px-1 text-[13px] font-semibold text-white/70">What are you making?</p>
      <div className="space-y-2" role="radiogroup" aria-label="Kind of pass">
        {KINDS.map((k) => { const I = KindIcon[k.id]; const on = kind === k.id; return (
          <button key={k.id} type="button" role="radio" aria-checked={on} onClick={() => setKind(k.id)} data-testid={'pass-kind-' + k.id} className={'flex w-full items-start gap-3 rounded-2xl p-3 text-left ring-1 ' + (on ? 'bg-brand/10 ring-brand/60' : 'bg-white/[0.04] ring-white/10')}>
            <span className={'flex h-10 w-10 shrink-0 items-center justify-center rounded-full ' + (on ? 'bg-brand text-brand-fg' : 'bg-white/10')}><I width="20" height="20" /></span>
            <span><span className="block text-[15px] font-semibold">{k.title}</span><span className="block text-[12.5px] text-white/55">{k.blurb}</span></span>
          </button>) })}
      </div>

      <div className={'mt-4 space-y-3 ' + card}>
        <label className="block"><span className="mb-1 block text-[12.5px] text-white/55">{kind === 'link' ? 'Whose link is it? (shown on the stats)' : kind === 'bundle' ? 'Who is it for?' : 'Label'}</span>
          <input value={label} onChange={(e) => setLabel(e.target.value.slice(0, 40))} placeholder={kind === 'link' ? 'Benga' : kind === 'bundle' ? 'DJ Benga' : 'Guest list'} aria-label="Label" data-testid="pass-label" className="h-12 w-full rounded-xl bg-white/[0.07] px-3.5 text-[16px] outline-none ring-1 ring-white/10 focus:ring-brand/60" /></label>
        {kind !== 'person' && (
          <label className="block"><span className="mb-1 block text-[12.5px] text-white/55">Recipient name (optional)</span>
            <input value={recipient} onChange={(e) => setRecipient(e.target.value.slice(0, 60))} placeholder="Who is this ticket for? e.g. Jordan" aria-label="Recipient name (optional)" data-testid="pass-recipient" className="h-12 w-full rounded-xl bg-white/[0.07] px-3.5 text-[16px] outline-none ring-1 ring-white/10 focus:ring-brand/60" />
            <span className="mt-1 block text-[12px] text-white/45">Goes in the share message, like “Jordan, claim your free ticket”, and fills in their name when they claim.</span></label>
        )}
        {kind === 'person' && (
          <div data-testid="pass-person-rows">
            <div className="mb-1 flex items-center justify-between gap-2"><span className="text-[12.5px] text-white/55">Recipients (names optional, one link each)</span><span className="text-[12px] text-white/45" data-testid="pass-person-total">{personRows.length} link{personRows.length === 1 ? '' : 's'} · {totalQty} ticket{totalQty === 1 ? '' : 's'}</span></div>
            <div className="space-y-1.5">
              {personRows.map((row, i) => {
                const n = Math.max(1, Math.min(MAX_PER_RECIPIENT, Number(row.qty) || 1))
                const setRow = (patch) => setPersonRows((rows) => rows.map((r, j) => (j === i ? { ...r, ...patch } : r)))
                return (
                  <div key={i} className="flex items-center gap-1.5" data-testid="pass-person-row">
                    <input value={row.name} onChange={(e) => setRow({ name: e.target.value.slice(0, 60) })} placeholder={'Link ' + (i + 1) + ' · name'} aria-label={'Recipient name for link ' + (i + 1)} data-testid="pass-person-name" className="h-11 min-w-0 flex-1 rounded-xl bg-white/[0.07] px-3 text-[16px] outline-none ring-1 ring-white/10 focus:ring-brand/60" />
                    <span className="flex shrink-0 items-center gap-1" role="group" aria-label={'Tickets for link ' + (i + 1)}>
                      <button type="button" aria-label={'Fewer tickets for link ' + (i + 1)} disabled={n <= 1} onClick={() => setRow({ qty: Math.max(1, n - 1) })} className="h-9 w-9 rounded-full bg-white/10 text-[20px] disabled:opacity-35">−</button>
                      <span className="w-6 text-center text-[15px] font-semibold tabular-nums" data-testid="pass-person-qty" aria-live="polite">{n}</span>
                      <button type="button" aria-label={'More tickets for link ' + (i + 1)} disabled={n >= MAX_PER_RECIPIENT || totalQty >= MAX_PERSON_TOTAL} onClick={() => setRow({ qty: Math.min(MAX_PER_RECIPIENT, n + 1) })} className="h-9 w-9 rounded-full bg-brand text-[20px] text-brand-fg disabled:opacity-35">+</button>
                    </span>
                    {personRows.length > 1 && <button type="button" aria-label={'Remove link ' + (i + 1)} data-testid="pass-person-remove" onClick={() => setPersonRows((rows) => rows.filter((_, j) => j !== i))} className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-white/55 hover:bg-white/10"><CloseIcon width="16" height="16" /></button>}
                  </div>
                )
              })}
            </div>
            <button type="button" data-testid="pass-person-add" disabled={personRows.length >= MAX_PERSON_TOTAL || totalQty >= MAX_PERSON_TOTAL} onClick={() => setPersonRows((rows) => [...rows, { name: '', qty: 1 }])} className="mt-2 flex h-10 w-full items-center justify-center gap-1.5 rounded-xl bg-white/[0.06] text-[14px] font-semibold ring-1 ring-white/10 disabled:opacity-35"><PlusIcon width="16" height="16" />Add another person</button>
            <p className="mt-1.5 text-[12px] text-white/45">Each link goes to one person and can carry 1 to {MAX_PER_RECIPIENT} tickets. Up to {MAX_PERSON_TOTAL} tickets at once.</p>
          </div>
        )}
        {kind === 'link' && (
          <label className="block"><span className="mb-1 block text-[12.5px] text-white/55">Link name (optional)</span>
            <span className="flex items-center rounded-xl bg-white/[0.07] ring-1 ring-white/10 focus-within:ring-brand/60"><span className="pl-3.5 text-[15px] text-white/45">highenergy.app/</span>
              <input value={slug} onChange={(e) => { setSlugTouched(true); setSlug(slugify(e.target.value)) }} placeholder="benga" aria-label="Link name" data-testid="pass-slug" className="h-12 min-w-0 flex-1 bg-transparent px-1 text-[16px] outline-none" /></span>
            {slugBad && <span className="mt-1 block text-[12px] text-red-300" data-testid="pass-slug-error">{slugMsg}</span>}</label>
        )}
        {noTier ? (
          <p className="flex items-start gap-2 rounded-xl bg-black/25 p-2.5 text-[12.5px] text-white/60 ring-1 ring-white/10" data-testid="pass-no-tier"><TicketIcon width="16" height="16" className="mt-0.5 shrink-0 text-brand" />No ticket price on this event, so each claim is a spot at no cost. To charge, add a ticket with a price in Edit first.</p>
        ) : (
        <div><span className="mb-1.5 block text-[12.5px] text-white/55">Ticket</span>
          <div className="space-y-1.5" role="radiogroup" aria-label="Ticket">
            {q.tiers.map((t) => <button key={t.id} type="button" role="radio" aria-checked={tierId === t.id} onClick={() => setTierId(t.id)} className={'flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-left ring-1 ' + (tierId === t.id ? 'bg-brand/10 ring-brand/60' : 'bg-white/[0.04] ring-white/10')}><span className="text-[15px] font-semibold">{t.name}</span><span className="text-[14px] text-white/60">{dollars(t.price_cents)}</span></button>)}
          </div></div>
        )}
      </div>

      {!noTier && (
      <div className={'mt-3 ' + card} data-testid="pass-price-box">
        <p className="text-[12.5px] text-white/55">{kind === 'link' ? 'What each person pays' : 'What each guest pays'}</p>
        <p className="mt-1 font-display text-[44px] font-bold leading-none text-brand" data-testid="pass-due">{due == null ? '—' : due === 0 ? 'Free' : dollars(due)}</p>
        <p className="mt-1 text-[13px] text-white/55">{due == null ? 'Pick $0 or at least $0.50, and no more than ' + dollars(face) : due === face ? 'Regular price' : pctOff(face, due) + '% off the regular price of ' + dollars(face)}</p>
        <div className="mt-3 grid grid-cols-5 gap-1.5" role="radiogroup" aria-label="Discount">
          {SNAPS.map((s) => { const on = snap === s.id; return <button key={s.id} type="button" role="radio" aria-checked={on} onClick={() => setSnap(s.id)} data-testid={'pass-snap-' + s.id} className={'flex h-12 flex-col items-center justify-center rounded-xl text-[13px] font-semibold ring-1 ' + (on ? 'bg-brand text-brand-fg ring-brand' : 'bg-white/[0.05] ring-white/10')}><span>{s.label}</span><span className={'text-[10.5px] font-normal ' + (on ? 'text-brand-fg/70' : 'text-white/45')}>{dollars(dueFor(face, s.pct))}</span></button> })}
        </div>
        <label className="mt-2 flex items-center gap-2"><span className="text-[12.5px] text-white/55">Custom price</span>
          <input inputMode="decimal" value={custom} onFocus={() => setSnap('custom')} onChange={(e) => { setSnap('custom'); setCustom(e.target.value.slice(0, 7)) }} placeholder={'e.g. ' + (face ? ((face * 0.6) / 100).toFixed(2) : '12.00')} aria-label="Custom price" data-testid="pass-custom" className={'h-10 w-28 rounded-lg bg-white/[0.07] px-3 text-[15px] outline-none ring-1 ' + (snap === 'custom' && due == null ? 'ring-red-400/60' : 'ring-white/10 focus:ring-brand/60')} /></label>
        <p className="mt-2 flex items-center gap-1.5 text-[12px] text-white/45"><LinkIcon width="12" height="12" />The price is locked once you create it. Every forward costs the same.</p>
      </div>
      )}

      <div className={'mt-3 space-y-3 ' + card}>
        {kind !== 'person' && (
          <label className="flex items-center justify-between gap-3"><span className="text-[14px] font-semibold">{kind === 'link' ? 'How many people can claim' : 'How many passes'}</span>
            <span className="flex items-center gap-2"><button type="button" aria-label="Fewer" onClick={() => setQty((n) => Math.max(1, n - (kind === 'link' ? 5 : 1)))} className="h-9 w-9 rounded-full bg-white/10 text-[20px]">−</button><input inputMode="numeric" value={qty} onChange={(e) => setQty(Math.min(kind === 'link' ? 500 : 50, Math.max(0, Number(e.target.value.replace(/\D/g, '')) || 0)))} aria-label="Quantity" data-testid="pass-qty" className="h-9 w-14 rounded-lg bg-white/[0.07] text-center text-[16px] outline-none ring-1 ring-white/10" /><button type="button" aria-label="More" onClick={() => setQty((n) => Math.min(kind === 'link' ? 500 : 50, n + (kind === 'link' ? 5 : 1)))} className="h-9 w-9 rounded-full bg-brand text-[20px] text-brand-fg">+</button></span></label>
        )}
        <label className="flex items-center justify-between gap-3"><span className="text-[14px] font-semibold">Link ends</span>
          <select value={ends} onChange={(e) => setEnds(e.target.value)} aria-label="Link ends" className="h-10 rounded-lg bg-white/[0.07] px-2 text-[14px] outline-none ring-1 ring-white/10">{HOURS.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select></label>
        <label className="flex items-start justify-between gap-3"><span><span className="block text-[14px] font-semibold">Hold spots now</span><span className="block text-[12px] text-white/50">{hold ? 'Sets these spots aside from capacity right away.' : 'Off: spots are taken from capacity only as people claim.'}</span></span>
          <button type="button" role="switch" aria-checked={hold} onClick={() => setHold((h) => !h)} data-testid="pass-hold" className={'relative mt-1 h-7 w-12 shrink-0 rounded-full transition ' + (hold ? 'bg-brand' : 'bg-white/20')}><span className={'absolute top-0.5 h-6 w-6 rounded-full bg-white transition-all ' + (hold ? 'left-[22px]' : 'left-0.5')} /></button></label>
      </div>

      {/* no ticket price: nothing is discounted, so there is no giveaway to count */}
      {!noTier && (
        <div className={'mt-3 rounded-2xl p-3.5 ring-1 ' + (cap.ok ? 'bg-white/[0.04] ring-white/10' : 'bg-red-500/10 ring-red-400/40')} data-testid="pass-cap" data-ok={cap.ok}>
          <div className="flex items-center justify-between text-[13px]"><span className="font-semibold">Giveaway limit</span><span className="text-white/60">{dollars(committed + give)} of {dollars(capCents)}</span></div>
          <div className="mt-2 h-2 overflow-hidden rounded-full bg-white/10"><div className={'h-full rounded-full ' + (cap.ok ? 'bg-brand' : 'bg-red-400')} style={{ width: Math.min(100, Math.round(((committed + give) * 100) / Math.max(1, capCents))) + '%' }} /></div>
          <p className={'mt-2 text-[12.5px] ' + (cap.ok ? 'text-white/55' : 'text-red-200')}>{cap.ok ? (give > 0 ? 'This gives away ' + dollars(give) + '. ' : 'No discount given. ') + cap.text + '.' : cap.text + '.'}</p>
        </div>
      )}

      {paidOff && <p className="mt-3 rounded-2xl bg-amber-400/10 p-3 text-[13px] text-amber-200 ring-1 ring-amber-400/30" role="alert" data-testid="pass-paid-off">{settings.paid_message || 'Paid passes are not open yet.'} Pick Free to continue.</p>}
      {error && <p className="mt-3 text-center text-sm text-red-300" role="alert" data-testid="pass-create-error">{error}</p>}
      <GoldButton icon={LinkIcon} busy={busy} disabled={!canGo} onClick={create} className="mt-4" data-testid="pass-create">{kind === 'link' ? 'Create link' : kind === 'bundle' ? 'Create ' + qty + ' passes' : 'Create ' + personCreateLabel(personRows)}</GoldButton>
      <p className="mt-2 text-center text-[11.5px] text-white/40">{noTier ? 'You are never charged. Guests claim a spot and it shows in their tickets.' : 'You are never charged. Each guest pays the price above, online, when they claim.'}</p>
    </div>
  )
}
