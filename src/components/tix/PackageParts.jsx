import { useEffect, useRef, useState } from 'react'
import { pt } from '../../lib/pointerCopy'
import { Link } from 'react-router-dom'
import { GiftIcon, DownloadIcon, ShareIcon, CheckIcon, ClockIcon, ChevronRightIcon, UsersIcon } from '../Icons'
import { Chip, GoldButton, GhostButton } from './TixUi'
import FlyerImage from '../FlyerImage'
import { flyerSrc } from '../../lib/flyer'
import { getMyPackages, partyDecide, ticketErrorText, engineOn } from '../../lib/ticketApi'
import { downloadBirthdayFlyer, shareBirthdayFlyer, flyerLive } from '../../lib/partyFlyer'
import { packageSteps, packageOverdue, STAGE_LABEL, dayLabel, packageOccasionOf, PACKAGE_TYPES } from '../../lib/partyPackage'
import { showToast } from '../../lib/toast'
import { useAuth } from '../../lib/auth'
import { evWhen } from './TixUi'

const TONE = { awaiting_payment: 'amber', processing: 'amber', flyer_review: 'gold', live: 'green', cancelled: 'grey', refunded: 'grey' }

// The steps list of the confirmation (Paid · Processing · Ready for your OK · Live)
export function PackageSteps({ pkg }) {
  return (
    <ul className="space-y-2 rounded-2xl bg-white/[0.04] p-3 ring-1 ring-white/10" data-testid="package-steps">
      {packageSteps(pkg).map((s) => (
        <li key={s.key} className="flex items-start gap-2.5 text-[14px]" data-state={s.state}>
          <span className={'mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full ' + (s.state === 'done' ? 'bg-emerald-400/20 text-emerald-300' : s.state === 'now' ? 'bg-brand/20 text-brand' : 'bg-white/10 text-white/35')}>{s.state === 'done' ? <CheckIcon width="13" height="13" /> : <ClockIcon width="12" height="12" />}</span>
          <span className={s.state === 'todo' ? 'text-white/40' : 'text-white/90'}>{s.label}{s.sub && <span className="ml-1.5 font-semibold text-brand">{s.sub}</span>}</span>
        </li>
      ))}
    </ul>
  )
}

// The flyer card of one booking: in review -> approve / ask for a change; live -> the digital flyer with Download (full resolution) and Share.
export function PackageFlyer({ pkg, onChange }) {
  const [busy, setBusy] = useState('')
  const [asking, setAsking] = useState(false)
  const [note, setNote] = useState('')
  const [error, setError] = useState('')
  const url = pkg?.flyer?.url
  if (!url || !(pkg.stage === 'flyer_review' || pkg.stage === 'live')) return null
  const decide = async (approve) => {
    setBusy(approve ? 'ok' : 'ask'); setError('')
    try { const out = await partyDecide(pkg.id, approve, approve ? '' : note.trim()); onChange?.(out.package); if (approve) showToast({ text: 'Approved. The flyer is live', ms: 3500 }); else { setAsking(false); showToast({ text: 'We’ll make a new one', ms: 3500 }) } } catch (e) { setError(ticketErrorText(e)) }
    setBusy('')
  }
  const act = async (kind) => {
    setBusy(kind); setError('')
    try {
      const r = kind === 'dl' ? await downloadBirthdayFlyer(pkg) : await shareBirthdayFlyer(pkg, { origin: window.location.origin })
      if (r === 'failed') setError('Could not ' + (kind === 'dl' ? 'save' : 'share') + ' the flyer. Try again')
      else if (r === 'copied') showToast({ text: 'Link copied', ms: 2500 })
      else if (r === 'downloaded') showToast({ text: pt('Saved to your phone'), ms: 2500 })
    } catch { setError('Could not ' + (kind === 'dl' ? 'save' : 'share') + ' the flyer. Try again') }
    setBusy('')
  }
  const review = pkg.stage === 'flyer_review'
  return (
    <section className="rounded-[22px] border border-brand/30 bg-brand/[0.04] p-3" data-testid={review ? 'package-review' : 'package-flyer'}>
      <p className="mb-2 flex items-center gap-1.5 font-display text-[16px] font-semibold uppercase">{review ? 'Your flyer is ready for your OK' : 'Your ' + packageOccasionOf(pkg) + ' flyer'}{!review && <Chip tone="green" icon={CheckIcon}>Live</Chip>}</p>
      <div className="mx-auto w-[62%] overflow-hidden rounded-xl bg-zinc-900 ring-1 ring-white/10"><FlyerImage src={flyerSrc(url, { w: 960 })} alt={PACKAGE_TYPES[packageOccasionOf(pkg)].short + ' flyer for ' + (pkg.honoree_name || '')} className="block w-full" /></div>
      {review ? (
        asking ? (
          <div className="mt-3">
            <textarea value={note} onChange={(e) => setNote(e.target.value.slice(0, 500))} rows={3} placeholder="What should change?" aria-label="What should change" className="w-full resize-none rounded-xl bg-white/[0.07] p-3 text-[15px] text-white outline-none ring-1 ring-white/10 placeholder:text-white/35 focus:ring-brand/60" data-testid="package-change-note" />
            <div className="mt-2 flex gap-2.5"><GhostButton onClick={() => setAsking(false)} className="!h-12 !text-[15px]">Back</GhostButton><GoldButton busy={busy === 'ask'} onClick={() => decide(false)} className="!h-12 !text-[15px]" data-testid="package-change-send">Send</GoldButton></div>
          </div>
        ) : (
          <div className="mt-3 flex gap-2.5"><GhostButton onClick={() => setAsking(true)} className="!h-12 !text-[15px]" data-testid="package-change">Ask for a change</GhostButton><GoldButton icon={CheckIcon} busy={busy === 'ok'} onClick={() => decide(true)} className="!h-12 !text-[15px]" data-testid="package-approve">Approve</GoldButton></div>
        )
      ) : (
        <>
          <div className="mt-3 flex gap-2.5">
            <GoldButton icon={DownloadIcon} busy={busy === 'dl'} onClick={() => act('dl')} className="!h-12 !text-[15px]" data-testid="package-download">Download</GoldButton>
            <GhostButton icon={ShareIcon} onClick={() => act('share')} className="!h-12 !text-[15px]" data-testid="package-share">Share</GhostButton>
          </div>
          <p className="mt-1.5 text-center text-[11.5px] text-white/45">Full resolution, ready to post to Instagram, Facebook or send to friends</p>
        </>
      )}
      {error && <p className="mt-2 text-center text-sm text-red-300" role="alert">{error}</p>}
    </section>
  )
}

// One line per booking: the honoree, the night, the status and (when live) Download / Share. Opens /me/packages/<id>.
export function PackageRow({ pkg, onChange }) {
  const ev = pkg.event || {}
  const live = flyerLive(pkg)
  const tone = packageOverdue(pkg) ? 'red' : TONE[pkg.stage] || 'grey'
  return (
    <li className="rounded-2xl bg-brand/[0.04] ring-1 ring-brand/30" data-testid="package-row" data-stage={pkg.stage}>
      <Link to={'/me/packages/' + pkg.id} className="flex items-center gap-2.5 p-2.5" aria-label={'Birthday package for ' + (pkg.honoree_name || 'a guest') + ', ' + (STAGE_LABEL[pkg.stage] || '')}>
        <span className="block h-[60px] w-[48px] shrink-0 overflow-hidden rounded-lg bg-zinc-800">{(live || pkg.stage === 'flyer_review' ? pkg.flyer?.url : ev.flyer_url) && <FlyerImage src={flyerSrc(live || pkg.stage === 'flyer_review' ? pkg.flyer.url : ev.flyer_url, { w: 160 })} alt="" className="h-full w-full object-cover" />}</span>
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1.5 font-display text-[15px] font-semibold uppercase"><GiftIcon width="15" height="15" className="shrink-0 text-brand" /><span className="truncate">Birthday · {pkg.honoree_name || 'Package'}</span></span>
          <span className="block truncate text-[13px] text-white/60">{ev.title}{ev.event_date ? ' · ' + evWhen(ev) : ''}</span>
          <span className="mt-1 flex flex-wrap items-center gap-1.5"><Chip tone={tone}>{packageOverdue(pkg) ? 'Overdue' : STAGE_LABEL[pkg.stage] || pkg.stage}</Chip><Chip tone="grey" icon={UsersIcon}>{pkg.guests || pkg.seats?.length || ''}</Chip></span>
        </span>
        <ChevronRightIcon width="18" height="18" className="shrink-0 text-white/40" />
      </Link>
      {(live || pkg.stage === 'flyer_review') && <div className="px-2.5 pb-2.5"><PackageFlyerMini pkg={pkg} onChange={onChange} /></div>}
    </li>
  )
}

// Download + Share straight on the list row (live flyer), or "Review flyer" while it waits for the host's OK
function PackageFlyerMini({ pkg }) {
  const [busy, setBusy] = useState('')
  if (pkg.stage === 'flyer_review') return <Link to={'/me/packages/' + pkg.id} className="flex h-11 items-center justify-center rounded-xl bg-brand text-[15px] font-bold text-brand-fg" data-testid="package-review-link">Review your flyer</Link>
  const act = async (kind) => {
    setBusy(kind)
    try {
      const r = kind === 'dl' ? await downloadBirthdayFlyer(pkg) : await shareBirthdayFlyer(pkg, { origin: window.location.origin })
      if (r === 'failed') showToast({ text: 'Could not ' + (kind === 'dl' ? 'save' : 'share') + ' the flyer. Try again' })
      else if (r === 'copied') showToast({ text: 'Link copied', ms: 2500 })
    } catch { showToast({ text: 'Could not ' + (kind === 'dl' ? 'save' : 'share') + ' the flyer. Try again' }) }
    setBusy('')
  }
  return (
    <div className="flex gap-2">
      <button type="button" onClick={() => act('dl')} disabled={!!busy} className="flex h-11 flex-1 items-center justify-center gap-2 rounded-xl bg-brand text-[15px] font-bold text-brand-fg disabled:opacity-60" data-testid="package-row-download"><DownloadIcon width="18" height="18" />Download flyer</button>
      <button type="button" onClick={() => act('share')} disabled={!!busy} className="flex h-11 flex-1 items-center justify-center gap-2 rounded-xl bg-white/[0.08] text-[15px] font-semibold ring-1 ring-brand/40 text-brand disabled:opacity-60" data-testid="package-row-share"><ShareIcon width="18" height="18" />Share</button>
    </div>
  )
}

// "Birthday packages" at the top of My Tickets and My events: the signed-in account's bookings. Renders nothing when there are none (or the
// ticket engine / birthday SQL is off), so a normal account never sees it.
export default function MyPackages({ className = '' }) {
  const { user } = useAuth()
  const [list, setList] = useState(null)
  const on = useRef(engineOn())
  useEffect(() => {
    if (!user || !on.current) return undefined
    let live = true
    getMyPackages().then((r) => { if (live) setList(r.packages || []) }, () => { if (live) setList([]) })
    return () => { live = false }
  }, [user])
  if (!list || !list.length) return null
  const swap = (p) => p && setList((l) => l.map((x) => (x.id === p.id ? p : x)))
  return (
    <section className={'space-y-2 ' + className} data-testid="my-packages" aria-label="Birthday packages">
      <h2 className="flex items-center gap-1.5 font-display text-[13px] font-semibold uppercase tracking-wide text-white/55"><GiftIcon width="15" height="15" className="text-brand" />Birthday packages</h2>
      <ul className="space-y-2">{list.map((p) => <PackageRow key={p.id} pkg={p} onChange={swap} />)}</ul>
    </section>
  )
}
