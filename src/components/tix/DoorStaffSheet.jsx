import { useCallback, useEffect, useMemo, useState } from 'react'
import FloatSheet from '../FloatSheet'
import { KeyIcon, MailIcon, LinkIcon, TrashIcon, ShieldIcon, ClockIcon, CheckIcon, ChevronDownIcon, ListIcon, ShareIcon, CoinIcon, QrIcon } from '../Icons'
import { getDoorLinks, doorOpen, doorSet, doorOff, doorPhoneOff, doorSendCode, getDoorActivity, ticketErrorText, engineOn } from '../../lib/ticketApi'
import { qrPath } from '../../lib/qr'

// "Door staff" (api/_lib/doorLinks.js): the host lets any phone run this door without an account. One link per event / pay link;
// a 6-digit one-time code is e-mailed to each staffer (the host never sees it, only "code sent to j…@g…"). Staff phones can scan,
// check in / refuse, undo their own check-in within 10 minutes and use the offline list; take payment only when turned on here.
// Before the door SQL is applied the button renders nothing (door-links answers { pending: true }).

const fmt = (iso, opts) => { try { return new Intl.DateTimeFormat('en-US', { timeZone: 'America/Detroit', ...opts }).format(new Date(iso)) } catch { return '' } }
const when = (iso) => (iso ? fmt(iso, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).replace(/,/g, '') : '')
const clock = (iso) => (iso ? fmt(iso, { hour: 'numeric', minute: '2-digit' }) : '')
const EMAIL = /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/
const RESULT_WORD = { admit: 'Checked in', admit_collected: 'Paid + in', reentry_admitted: 'Re-entry', reentry: 'Already inside', undo: 'Undone', not_paid: 'Not paid', wrong_event: 'Wrong event',
  not_found: 'Not a ticket', code_stale: 'Old code', code_reused: 'Code reused', refunded: 'Refunded', void: 'Cancelled', expired: 'Expired', static_link: 'Static link', legacy_code: 'Old ticket' }

// The host's entry point. state: preloaded door-links answer (optional). Hidden until the feature is live.
export function useDoorLinks(ctx, on = true) {
  const [st, setSt] = useState(null)
  const key = ctx.eventId || ctx.linkId
  const reload = useCallback(async () => {
    try { const s = await getDoorLinks(ctx); setSt(s?.pending === true ? { pending: true } : s); return s } catch (e) { setSt({ error: e }); return null }
  }, [key]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (on && engineOn() && key) reload() }, [on, key, reload])
  return [st, setSt, reload]
}

// variant: '' the full "Door staff" button, 'labelled' the clear "Staff link & code" button on /door/<id>, 'compact' the key icon.
export function DoorStaffButton({ ctx, title, className = '', compact = false, variant = '' }) {
  const [st, setSt, reload] = useDoorLinks(ctx)
  const [open, setOpen] = useState(false)
  if (!st || st.pending || st.error) return null
  const phones = st.phones?.length || 0
  const badge = phones ? <span className="rounded-full bg-emerald-400/15 px-2 py-0.5 text-[12px] text-emerald-300">{phones} phone{phones === 1 ? '' : 's'}</span> : null
  return (
    <>
      {variant === 'labelled'
        ? <button type="button" onClick={() => setOpen(true)} data-testid="door-staff-open" className={'flex min-h-[44px] w-full items-center justify-center gap-2 rounded-2xl bg-brand/10 px-4 text-[14.5px] font-semibold text-brand ring-1 ring-brand/40 hover:bg-brand/15 ' + className}>
            <KeyIcon width="18" height="18" />Staff link &amp; code{badge}
          </button>
        : compact
        ? <button type="button" onClick={() => setOpen(true)} aria-label="Door staff" data-testid="door-staff-open" className={'flex h-11 w-11 items-center justify-center rounded-full bg-white/[0.07] text-white/85 ring-1 ring-white/10 ' + className}><KeyIcon width="19" height="19" /></button>
        : <button type="button" onClick={() => setOpen(true)} data-testid="door-staff-open" className={'flex min-h-[48px] w-full items-center justify-center gap-2 rounded-2xl bg-white/[0.06] text-[15px] font-semibold ring-1 ring-white/10 ' + className}>
            <KeyIcon width="19" height="19" className="text-brand" />Door staff{badge}
          </button>}
      {open && <DoorStaffSheet ctx={ctx} title={title} state={st} setState={setSt} reload={reload} onClose={() => setOpen(false)} />}
    </>
  )
}

export default function DoorStaffSheet({ ctx, title, state, setState, reload, onClose }) {
  const st = state || {}
  const link = st.link || null
  const [email, setEmail] = useState('')
  const [name, setName] = useState('')
  const [busy, setBusy] = useState('')
  const [err, setErr] = useState('')
  const [sent, setSent] = useState(null)
  const [copied, setCopied] = useState(false)
  const [showQr, setShowQr] = useState(false)
  const [activity, setActivity] = useState(null)
  const [confirmOff, setConfirmOff] = useState(false)
  const act = async (k, fn) => { setBusy(k); setErr(''); try { const out = await fn(); return out } catch (e) { setErr(ticketErrorText(e)); return null } finally { setBusy('') } }
  const apply = (s) => { if (s && !s.pending) setState(s) }
  const create = () => act('open', async () => apply(await doorOpen(ctx)))
  const send = (e) => {
    e.preventDefault()
    const em = email.trim()
    if (em && !EMAIL.test(em)) { setErr('That e-mail doesn’t look right'); return }
    act('send', async () => { const r = await doorSendCode(ctx, link.id, { email: em, name: name.trim() }); setSent(r); setEmail(''); setName(''); reload() })
  }
  const toggle = () => act('collect', async () => apply(await doorSet(ctx, link.id, !link.allow_collect)))
  const removePhone = (id) => act('phone-' + id, async () => apply(await doorPhoneOff(ctx, id)))
  const turnOff = () => act('off', async () => { apply(await doorOff(ctx, link.id)); setConfirmOff(false); setSent(null) })
  const copy = async () => { try { await navigator.clipboard.writeText(link.url); setCopied(true); setTimeout(() => setCopied(false), 1600) } catch { /* no clipboard */ } }
  const share = async () => { try { await navigator.share({ title: 'Door · ' + (title || 'event'), text: 'Open this on your phone, then enter the door code', url: link.url }) } catch { /* cancelled */ } }
  const loadActivity = () => act('activity', async () => setActivity(await getDoorActivity(ctx)))
  const qr = useMemo(() => (showQr && link?.url ? qrPath(link.url, 2) : null), [showQr, link?.url])

  return (
    <FloatSheet label="Door staff" onClose={onClose} testid="door-staff-sheet">
      <div className="px-1 pb-2">
        <p className="flex items-center gap-2 font-display text-[19px] font-bold"><KeyIcon width="20" height="20" className="text-brand" />Door staff</p>
        <p className="mt-1 text-[13px] text-white/60">Let any phone scan tickets for {title || 'this event'}. No account needed: each staffer gets a one-time code shown here.</p>

        {!link ? (
          <div className="mt-4 rounded-2xl bg-white/[0.05] p-4 ring-1 ring-white/10" data-testid="door-staff-empty">
            <ul className="space-y-1.5 text-[13.5px] text-white/75">
              <li className="flex gap-2"><CheckIcon width="16" height="16" className="mt-0.5 shrink-0 text-emerald-300" />Scan, check in, refuse, offline list</li>
              <li className="flex gap-2"><CheckIcon width="16" height="16" className="mt-0.5 shrink-0 text-emerald-300" />Only first name + last initial, never e-mails or money</li>
              <li className="flex gap-2"><CheckIcon width="16" height="16" className="mt-0.5 shrink-0 text-emerald-300" />Signed out 6 hours after the event ends</li>
            </ul>
            <button type="button" onClick={create} disabled={!!busy} data-testid="door-staff-create" className="mt-4 flex h-12 w-full items-center justify-center gap-2 rounded-2xl bg-brand font-bold text-brand-fg disabled:opacity-60">
              <LinkIcon width="18" height="18" />{busy === 'open' ? 'Making the link…' : 'Make a door link'}
            </button>
          </div>
        ) : (
          <>
            <form onSubmit={send} className="mt-4 rounded-2xl bg-white/[0.05] p-3 ring-1 ring-white/10" data-testid="door-staff-send">
              <p className="mb-2 text-[12px] font-semibold uppercase tracking-wide text-white/50">Get a code for a staffer</p>
              <input value={email} onChange={e => setEmail(e.target.value)} type="email" inputMode="email" autoCapitalize="none" autoCorrect="off" placeholder="E-mail (optional)" aria-label="Staff e-mail" data-testid="door-staff-email"
                className="h-12 w-full rounded-xl bg-black/30 px-3 text-base outline-none ring-1 ring-white/10 placeholder:text-white/35 focus:ring-brand/60" />
              <div className="mt-2 flex gap-2">
                <input value={name} onChange={e => setName(e.target.value)} maxLength={40} placeholder="Name (optional)" aria-label="Staff name" data-testid="door-staff-name"
                  className="h-12 min-w-0 flex-1 rounded-xl bg-black/30 px-3 text-base outline-none ring-1 ring-white/10 placeholder:text-white/35 focus:ring-brand/60" />
                <button type="submit" disabled={!!busy} data-testid="door-staff-send-btn" className="flex h-12 shrink-0 items-center gap-1.5 rounded-xl bg-brand px-4 font-bold text-brand-fg disabled:opacity-60"><KeyIcon width="17" height="17" />{busy === 'send' ? 'Getting…' : 'Get code'}</button>
              </div>
              {sent?.code && (
                <div className="mt-3 rounded-2xl bg-black/30 p-3 text-center ring-1 ring-brand/50" role="status" data-testid="door-staff-code">
                  <p className="text-[12px] text-white/60">{sent.staff_name ? 'Code for ' + sent.staff_name : 'Door code'} · works once, on one phone, for 10 minutes</p>
                  <p className="mt-1 font-mono text-[40px] font-bold tracking-[0.3em] text-brand" data-testid="door-staff-code-value">{sent.code}</p>
                  <p className="text-[12px] text-white/60">On their phone: open the door link (scan the QR below), then type this code.{sent.to ? ' Also e-mailed to ' + sent.to + '.' : ''}</p>
                </div>
              )}
              {Array.isArray(st.codes) && st.codes.length > 0 && (
                <ul className="mt-2 space-y-1 text-[12.5px] text-white/55" data-testid="door-staff-codes">
                  {st.codes.map(c => <li key={c.id} className="flex items-center gap-1.5"><ClockIcon width="13" height="13" />Waiting: {c.staff_name ? c.staff_name + ' · ' : ''}{c.email_masked} · until {clock(c.expires_at)}</li>)}
                </ul>
              )}
            </form>

            <div className="mt-3 rounded-2xl bg-white/[0.05] p-3 ring-1 ring-white/10">
              <p className="text-[12px] font-semibold uppercase tracking-wide text-white/50">Door link</p>
              <p className="mt-1 truncate font-mono text-[13px] text-white/80" data-testid="door-staff-url">{link.url}</p>
              <p className="mt-1 text-[12px] text-white/50">Useless without a code. Staff open it on their phone, then type the code from this screen.</p>
              <div className="mt-2 flex gap-2">
                <button type="button" onClick={copy} className="flex h-10 flex-1 items-center justify-center gap-1.5 rounded-xl bg-white/[0.08] text-[14px] font-semibold"><LinkIcon width="16" height="16" />{copied ? 'Copied' : 'Copy'}</button>
                {typeof navigator !== 'undefined' && navigator.share && <button type="button" onClick={share} className="flex h-10 flex-1 items-center justify-center gap-1.5 rounded-xl bg-white/[0.08] text-[14px] font-semibold"><ShareIcon width="16" height="16" />Share</button>}
                <button type="button" onClick={() => setShowQr(v => !v)} aria-pressed={showQr} className="flex h-10 flex-1 items-center justify-center gap-1.5 rounded-xl bg-white/[0.08] text-[14px] font-semibold" data-testid="door-staff-qr-btn"><QrIcon width="16" height="16" />QR</button>
              </div>
              {qr && <div className="mt-3 flex justify-center" data-testid="door-staff-qr"><svg viewBox={'0 0 ' + qr.size + ' ' + qr.size} width="168" height="168" className="rounded-xl bg-white p-1" role="img" aria-label="Door link QR code"><path d={qr.d} fill="#000" /></svg></div>}
            </div>

            <button type="button" role="switch" aria-checked={!!link.allow_collect} onClick={toggle} disabled={!!busy} data-testid="door-staff-collect"
              className="mt-3 flex w-full items-center gap-3 rounded-2xl bg-white/[0.05] p-3 text-left ring-1 ring-white/10 disabled:opacity-60">
              <CoinIcon width="20" height="20" className="shrink-0 text-brand" />
              <span className="min-w-0 flex-1"><span className="block text-[15px] font-semibold">Take payment at the door</span><span className="block text-[12px] text-white/55">{link.allow_collect ? 'On: staff see what an unpaid guest owes and can mark it collected' : 'Off: unpaid guests show “Not paid yet”, no amounts'}</span></span>
              <span className={'relative h-7 w-12 shrink-0 rounded-full transition ' + (link.allow_collect ? 'bg-brand' : 'bg-white/20')}><span className={'absolute top-1 h-5 w-5 rounded-full bg-white transition-all ' + (link.allow_collect ? 'left-6' : 'left-1')} /></span>
            </button>

            <div className="mt-3 rounded-2xl bg-white/[0.05] p-3 ring-1 ring-white/10" data-testid="door-staff-phones">
              <p className="text-[12px] font-semibold uppercase tracking-wide text-white/50">Phones signed in · {st.phones?.length || 0}</p>
              {(st.phones || []).length === 0 ? <p className="mt-1 text-[13px] text-white/55">None yet</p> : (
                <ul className="mt-1 divide-y divide-white/[0.07]">
                  {st.phones.map(p => (
                    <li key={p.id} className="flex items-center gap-3 py-2" data-testid="door-staff-phone">
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[15px] font-semibold">{p.staff_name || p.email_masked || 'Door staff'}</span>
                        <span className="block truncate text-[12px] text-white/50">{[p.device, p.staff_name ? p.email_masked : null, (p.scans || 0) + ' scans', p.last_seen_at ? 'seen ' + clock(p.last_seen_at) : null].filter(Boolean).join(' · ')}</span>
                      </span>
                      <button type="button" onClick={() => removePhone(p.id)} disabled={!!busy} className="flex h-9 items-center gap-1 rounded-xl bg-red-500/10 px-3 text-[13px] font-semibold text-red-200 ring-1 ring-red-300/25 disabled:opacity-60" data-testid="door-staff-phone-off">Sign out</button>
                    </li>
                  ))}
                </ul>
              )}
              {st.ends_at && <p className="mt-2 flex items-center gap-1.5 text-[12px] text-white/50"><ShieldIcon width="13" height="13" />Phones sign out by themselves {when(st.ends_at)}</p>}
            </div>

            <button type="button" onClick={() => (activity ? setActivity(null) : loadActivity())} aria-expanded={!!activity} data-testid="door-staff-activity-btn" className="mt-3 flex h-11 w-full items-center gap-2 rounded-2xl bg-white/[0.05] px-3 text-[14px] font-semibold ring-1 ring-white/10">
              <ListIcon width="17" height="17" /><span className="flex-1 text-left">Door activity</span><ChevronDownIcon width="17" height="17" className={activity ? 'rotate-180' : ''} />
            </button>
            {activity && !activity.pending && (
              <div className="mt-2 rounded-2xl bg-black/25 p-3 ring-1 ring-white/10" data-testid="door-staff-activity">
                {(activity.by_staff || []).length > 0 && <p className="mb-2 text-[12.5px] text-white/65">{activity.by_staff.map(s => s.name + ': ' + s.admitted + ' in').join(' · ')}</p>}
                {(activity.rows || []).length === 0 ? <p className="text-[13px] text-white/55">No scans yet</p> : (
                  <ul className="max-h-64 space-y-1 overflow-y-auto text-[13px]">
                    {activity.rows.slice(0, 100).map(r => (
                      <li key={r.id} className="flex gap-2"><span className="w-16 shrink-0 tabular-nums text-white/45">{clock(r.at)}</span><span className="min-w-0 flex-1 truncate">{RESULT_WORD[r.result] || r.result}{r.guest ? ' · ' + r.guest : ''}</span><span className={'shrink-0 ' + (r.staff ? 'text-brand' : 'text-white/45')}>{r.by}</span></li>
                    ))}
                  </ul>
                )}
              </div>
            )}

            {!confirmOff
              ? <button type="button" onClick={() => setConfirmOff(true)} className="mt-4 flex h-11 w-full items-center justify-center gap-2 rounded-2xl text-[14px] font-semibold text-red-300 ring-1 ring-red-300/25" data-testid="door-staff-off"><TrashIcon width="16" height="16" />Turn off the link</button>
              : <div className="mt-4 rounded-2xl bg-red-500/10 p-3 ring-1 ring-red-300/30">
                  <p className="text-[13.5px] text-red-100">Every phone is signed out and its saved list wiped. Codes waiting in e-mails stop working.</p>
                  <div className="mt-2 flex gap-2">
                    <button type="button" onClick={() => setConfirmOff(false)} className="h-10 flex-1 rounded-xl bg-white/[0.08] text-[14px] font-semibold">Keep it</button>
                    <button type="button" onClick={turnOff} disabled={!!busy} className="h-10 flex-1 rounded-xl bg-red-500 text-[14px] font-bold text-white disabled:opacity-60" data-testid="door-staff-off-confirm">Turn off</button>
                  </div>
                </div>}
          </>
        )}
        {err && <p className="mt-3 text-center text-[13px] text-red-300" role="alert">{err}</p>}
      </div>
    </FloatSheet>
  )
}
