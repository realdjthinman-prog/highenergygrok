import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { getGroup, ticketErrorText } from '../../lib/ticketApi'
import { b64ToBytes, liveCode, seatUrl, usd, windowAt } from '../../lib/ticketEngine'
import QrCode from '../../components/QrCode'
import FlyerImage from '../../components/FlyerImage'
import { Chip, Empty, evWhen, GhostButton, GoldButton, Spinner } from '../../components/tix/TixUi'
import { CheckIcon, RefreshIcon, ShareIcon } from '../../components/Icons'

// Format a timestamp like "9:42 PM" in local time for redeemed tickets.
function fmtTime(iso) {
  if (!iso) return ''
  try {
    return new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
  } catch {
    return ''
  }
}

// Compute and rotate the 30-second live QR code for a single seat in a group link.
function useSeatLiveCode(seat, skewMs) {
  const [code, setCode] = useState('')
  const bytes = useMemo(() => (seat?.qr_secret ? b64ToBytes(seat.qr_secret) : null), [seat?.qr_secret])

  useEffect(() => {
    if (!bytes || !seat?.view_id) {
      setCode('')
      return undefined
    }
    let alive = true
    const tick = async () => {
      try {
        const win = windowAt(Date.now() + skewMs)
        const next = await liveCode(bytes, seat.view_id, win)
        if (alive) setCode(next)
      } catch {
        if (alive) setCode('')
      }
    }
    tick()
    const timer = setInterval(tick, 1000)
    return () => {
      alive = false
      clearInterval(timer)
    }
  }, [bytes, seat?.view_id, skewMs])

  return code
}

// Share helper: Web Share API first, clipboard fallback.
async function shareOrCopy({ title, text, url }) {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      await navigator.share({ title, text, url })
      return 'shared'
    }
  } catch (e) {
    if (e?.name === 'AbortError') return 'cancelled'
  }
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(url)
      return 'copied'
    }
  } catch {
    // fallback below
  }
  try {
    const ta = document.createElement('textarea')
    ta.value = url
    ta.setAttribute('readonly', '')
    ta.style.position = 'fixed'
    ta.style.opacity = '0'
    document.body.appendChild(ta)
    ta.select()
    document.execCommand('copy')
    document.body.removeChild(ta)
    return 'copied'
  } catch {
    return 'failed'
  }
}

function GroupSeatCard({ seat, index, total, groupToken, eventTitle, skewMs, highlighted, onShareSeat }) {
  const code = useSeatLiveCode(seat, skewMs)
  const origin = typeof window !== 'undefined' ? window.location.origin : 'https://highenergy.app'
  const isRedeemed = seat?.entry?.state === 'in'
  const isReserved = seat?.status === 'reserved'
  const isPending = seat?.status === 'pending'
  const isInactive = ['refunded', 'void', 'expired'].includes(seat?.status)
  const canShowQr = !isInactive && !!seat?.qr_secret
  const qrPayload = code && seat?.view_id ? seatUrl(origin, seat.view_id, code) : ''
  const [seatCopied, setSeatCopied] = useState(false)

  const handleShareOne = async () => {
    const res = await onShareSeat(seat)
    if (res === 'copied') {
      setSeatCopied(true)
      setTimeout(() => setSeatCopied(false), 2400)
    }
  }

  return (
    <article
      data-testid={`group-seat-card-${seat.seat_no || index + 1}`}
      data-redeemed={isRedeemed ? 'true' : 'false'}
      className={`rounded-[22px] border p-4 transition ${
        highlighted
          ? 'border-[#eab308]/70 bg-[#17140b] shadow-[0_0_0_1px_rgba(234,179,8,0.25)]'
          : isRedeemed
            ? 'border-emerald-500/30 bg-[#0f1612]'
            : 'border-white/10 bg-[#111114]'
      }`}
    >
      {/* Card top row: Ticket X of N + status badge */}
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="font-display text-[17px] font-bold tracking-tight text-white">
            Ticket {seat.seat_no || index + 1} of {seat.seat_count || total}
          </p>
          {seat.tier_name && (
            <p className="text-[12px] font-medium text-[#eab308] truncate">
              {seat.tier_name}{seat.tier_notes ? ` · ${seat.tier_notes}` : ''}
            </p>
          )}
        </div>

        {isRedeemed ? (
          <span
            data-testid={`seat-status-${seat.seat_no}`}
            className="inline-flex shrink-0 items-center gap-1 rounded-full border border-emerald-400/40 bg-emerald-500/15 px-2.5 py-1 text-[12px] font-semibold text-emerald-300"
          >
            <CheckIcon width="13" height="13" strokeWidth="2.8" />
            Redeemed{seat.entry?.first_at ? ` · ${fmtTime(seat.entry.first_at)}` : ''}
          </span>
        ) : isInactive ? (
          <span
            data-testid={`seat-status-${seat.seat_no}`}
            className="inline-flex shrink-0 items-center rounded-full border border-red-400/30 bg-red-500/10 px-2.5 py-1 text-[12px] font-semibold text-red-300"
          >
            {seat.status_label || 'Inactive'}
          </span>
        ) : isReserved ? (
          <span
            data-testid={`seat-status-${seat.seat_no}`}
            className="inline-flex shrink-0 items-center rounded-full border border-amber-400/40 bg-amber-500/15 px-2.5 py-1 text-[12px] font-semibold text-amber-300"
          >
            Reserved · Pay at door
          </span>
        ) : isPending ? (
          <span
            data-testid={`seat-status-${seat.seat_no}`}
            className="inline-flex shrink-0 items-center rounded-full border border-white/20 bg-white/10 px-2.5 py-1 text-[12px] font-semibold text-white/75"
          >
            Confirming
          </span>
        ) : (
          <span
            data-testid={`seat-status-${seat.seat_no}`}
            className="inline-flex shrink-0 items-center rounded-full border border-[#eab308]/45 bg-[#eab308]/15 px-2.5 py-1 text-[12px] font-semibold text-[#facc15]"
          >
            Ready at door
          </span>
        )}
      </div>

      {/* QR code + independent door code */}
      <div className="mt-4 flex flex-col items-center">
        {canShowQr ? (
          <div className={`relative rounded-[18px] bg-white p-2.5 shadow-md transition ${isRedeemed ? 'opacity-45' : ''}`}>
            {qrPayload ? (
              <QrCode
                text={qrPayload}
                bolt
                label={`Ticket ${seat.seat_no} of ${seat.seat_count} QR code`}
                className="h-[196px] w-[196px] !rounded-none"
              />
            ) : (
              <div className="flex h-[196px] w-[196px] items-center justify-center text-[13px] font-medium text-black/60">
                <span className="inline-block h-6 w-6 animate-spin rounded-full border-2 border-black/15 border-t-black/60" aria-label="Loading QR" />
              </div>
            )}
            {isRedeemed && (
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                <span className="rounded-full bg-black/85 px-3.5 py-1.5 text-[13px] font-bold uppercase tracking-wider text-emerald-300 ring-1 ring-emerald-400/50">
                  Checked in
                </span>
              </div>
            )}
          </div>
        ) : (
          <div className="flex h-[140px] w-full items-center justify-center rounded-2xl border border-white/10 bg-white/[0.03] px-4 text-center text-[13px] text-white/55">
            {isInactive ? 'This ticket is no longer active.' : 'QR code unavailable for this event.'}
          </div>
        )}

        {/* Human-readable code & per-ticket share button */}
        <div className="mt-3 flex w-full items-center justify-between gap-2 rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2">
          <div className="min-w-0">
            <span className="block text-[10px] font-semibold uppercase tracking-[0.08em] text-white/45">
              Door code
            </span>
            <span
              data-testid={`seat-code-${seat.seat_no}`}
              className="font-mono text-[13px] font-semibold tracking-wider text-white/90"
            >
              {code ? `${String(seat.view_id || '').slice(0, 4).toUpperCase()}-${code}` : String(seat.view_id || '').slice(0, 8).toUpperCase()}
            </span>
          </div>

          {!isInactive && (
            <button
              type="button"
              onClick={handleShareOne}
              data-testid={`share-seat-${seat.seat_no}`}
              className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg border border-white/15 bg-white/[0.06] px-3 text-[12px] font-semibold text-white/90 hover:bg-white/[0.12] active:scale-[0.98]"
            >
              <ShareIcon width="13" height="13" />
              {seatCopied ? 'Copied!' : `Share #${seat.seat_no}`}
            </button>
          )}
        </div>
      </div>
    </article>
  )
}

export default function GroupTicketView({ token }) {
  const [searchParams, setSearchParams] = useSearchParams()
  const [data, setData] = useState(null)
  const [err, setErr] = useState('')
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [shareNote, setShareNote] = useState('')
  const [skewMs, setSkewMs] = useState(0)
  const mounted = useRef(true)

  const focusSeatParam = Number(searchParams.get('seat') || 0)
  const focusSeat = Number.isInteger(focusSeatParam) && focusSeatParam >= 1 ? focusSeatParam : null
  const isPaidReturn = searchParams.get('paid') === '1'

  const load = useCallback(async ({ sync = false, quiet = false } = {}) => {
    if (!quiet) setLoading(true)
    else setRefreshing(true)
    try {
      const res = await getGroup(token, { sync })
      if (!mounted.current) return
      setData(res)
      setErr('')
      if (res?.server_time_ms) setSkewMs(Number(res.server_time_ms) - Date.now())
    } catch (e) {
      if (!mounted.current) return
      setErr(ticketErrorText(e) || 'Could not load these tickets.')
    } finally {
      if (mounted.current) {
        setLoading(false)
        setRefreshing(false)
      }
    }
  }, [token])

  useEffect(() => {
    mounted.current = true
    load({ sync: isPaidReturn })
    return () => {
      mounted.current = false
    }
  }, [load, isPaidReturn])

  // Poll while payment is confirming, or gently refresh redeemed state every 15s while open.
  useEffect(() => {
    if (!data) return undefined
    const pending = data.status === 'pending'
    const interval = setInterval(() => {
      load({ sync: pending, quiet: true })
    }, pending ? 3000 : 15000)
    return () => clearInterval(interval)
  }, [data?.status, load])

  const seats = Array.isArray(data?.seats) ? data.seats : []
  const totalSeats = data?.seat_count || seats.length || 4
  const redeemedCount = data?.redeemed_count ?? seats.filter((s) => s?.entry?.state === 'in').length
  const ev = data?.event || {}
  const tierName = data?.tier_name || 'VIP'
  const groupSubtitle = `${tierName} · table for ${totalSeats}`

  const orderedSeats = useMemo(() => {
    if (!focusSeat) return seats
    const focused = seats.filter((s) => s.seat_no === focusSeat)
    const rest = seats.filter((s) => s.seat_no !== focusSeat)
    return [...focused, ...rest]
  }, [seats, focusSeat])

  const handleShareAll = async () => {
    const origin = typeof window !== 'undefined' ? window.location.origin : 'https://highenergy.app'
    const url = `${origin}/t/${token}`
    const res = await shareOrCopy({
      title: `${ev.title || 'High Energy'} — ${groupSubtitle}`,
      text: `Here are our ${totalSeats} ${tierName} tickets for ${ev.title || 'High Energy'}. Each ticket scans independently at the door.`,
      url,
    })
    if (res === 'copied') {
      setShareNote('Group ticket link copied!')
      setTimeout(() => setShareNote(''), 2600)
    } else if (res === 'shared') {
      setShareNote('Shared!')
      setTimeout(() => setShareNote(''), 2200)
    }
  }

  const handleShareSeat = async (seat) => {
    const origin = typeof window !== 'undefined' ? window.location.origin : 'https://highenergy.app'
    const url = `${origin}/t/${token}?seat=${seat.seat_no}`
    const res = await shareOrCopy({
      title: `${ev.title || 'High Energy'} — Ticket ${seat.seat_no} of ${totalSeats}`,
      text: `Here is your ${tierName} ticket (Ticket ${seat.seat_no} of ${totalSeats}) for ${ev.title || 'High Energy'}. Show this QR at the door.`,
      url,
    })
    if (res === 'copied') {
      setShareNote(`Link for Ticket #${seat.seat_no} copied!`)
      setTimeout(() => setShareNote(''), 2600)
    }
    return res
  }

  if (loading && !data) {
    return (
      <div className="min-h-dvh bg-[#070709] text-white">
        <div className="mx-auto flex min-h-[60vh] max-w-[430px] items-center justify-center">
          <Spinner />
        </div>
      </div>
    )
  }

  if (err && !data) {
    return (
      <div className="min-h-dvh bg-[#070709] px-4 py-12 text-white">
        <div className="mx-auto max-w-[430px]">
          <Empty title="Tickets not found" body={err} />
          <div className="mt-6 flex justify-center">
            <Link to="/" className="inline-flex h-11 items-center rounded-xl bg-brand px-5 text-sm font-semibold text-brand-fg">
              Browse events
            </Link>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="min-h-dvh bg-[#070709] pb-12 text-white" data-testid="group-ticket-page">
      <div className="mx-auto max-w-[430px] px-4 pt-3">
        {/* Top bar */}
        <header className="flex h-12 items-center justify-between">
          <Link to="/" aria-label="High Energy home" className="flex items-center">
            <img src="/logo-wordmark.png" alt="High Energy" width="140" height="35" className="h-5 w-auto" draggable="false" />
          </Link>
          <button
            type="button"
            onClick={() => load({ sync: data?.status === 'pending', quiet: true })}
            disabled={refreshing}
            aria-label="Refresh ticket status"
            data-testid="group-refresh"
            className="inline-flex h-9 items-center gap-1.5 rounded-full border border-white/15 bg-white/[0.04] px-3 text-[12px] font-medium text-white/80 hover:bg-white/[0.08] disabled:opacity-50"
          >
            <RefreshIcon width="13" height="13" className={refreshing ? 'animate-spin' : ''} />
            Refresh
          </button>
        </header>

        {/* Event summary card */}
        <section className="mt-2 flex items-center gap-3.5 rounded-[22px] border border-white/10 bg-[#111114] p-3.5" data-testid="group-event-header">
          {ev.flyer_url && (
            <FlyerImage
              src={ev.flyer_url}
              alt={ev.title || 'Event flyer'}
              width={80}
              className="h-20 w-16 shrink-0 rounded-xl object-cover bg-white/5"
            />
          )}
          <div className="min-w-0 flex-1 space-y-0.5">
            <p className="text-[11px] font-bold uppercase tracking-[0.08em] text-[#eab308]" data-testid="group-tier-heading">
              {groupSubtitle}
            </p>
            <h1 className="font-display text-[17px] font-extrabold leading-tight text-white line-clamp-2">
              {ev.title || 'High Energy Event'}
            </h1>
            {evWhen(ev) && <p className="text-[13px] font-medium text-white/75">{evWhen(ev)}</p>}
            {ev.venue_name && <p className="text-[12px] text-white/55 truncate">{ev.venue_name}</p>}
          </div>
        </section>

        {/* Group status + share bar */}
        <section className="mt-3 rounded-[22px] border border-[#eab308]/35 bg-gradient-to-b from-[#1a1508] to-[#111114] p-4 space-y-3" data-testid="group-summary-card">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Chip tone={data?.status === 'paid' ? 'ok' : data?.status === 'reserved' ? 'warn' : 'muted'}>
                {data?.status_label || 'ACTIVE'}
              </Chip>
              <span className="text-[13px] font-semibold text-white/90" data-testid="group-redeemed-count">
                {redeemedCount} of {totalSeats} redeemed
              </span>
            </div>
            {data?.receipt_no && (
              <span className="font-mono text-[11px] text-white/45">#{data.receipt_no}</span>
            )}
          </div>

          {data?.tier_notes && (
            <p className="text-[13px] font-medium text-[#facc15]/90">{data.tier_notes}</p>
          )}

          {Number(data?.fee_cents) > 0 && Number(data?.paid_cents) > 0 && (
            <p className="text-[13px] text-white/60" data-testid="group-fee">
              Paid <strong>{usd(data.paid_cents)}</strong> + service fee <strong>{usd(data.fee_cents)}</strong> = <strong>{usd(Number(data.paid_cents) + Number(data.fee_cents))}</strong>
              {Number(data?.fee_refunded_cents) > 0 ? <> · refunded incl. {usd(data.fee_refunded_cents)} service fee</> : null}
            </p>
          )}
          {data?.status === 'reserved' && data?.owes_cents > 0 && (
            <p className="rounded-xl border border-amber-400/30 bg-amber-500/10 px-3 py-2 text-[13px] text-amber-200">
              Reserved — pay <strong>{usd(data.owes_cents)}</strong> at the door. Each guest still scans their own ticket below.
            </p>
          )}

          {data?.status === 'pending' && (
            <p className="rounded-xl border border-white/15 bg-white/[0.05] px-3 py-2 text-[13px] text-white/80">
              Confirming your payment… this updates automatically.
            </p>
          )}

          <p className="text-[13px] leading-snug text-white/65">
            This single link holds all {totalSeats} tickets. Keep it or share it with your guests — each ticket has its own live code to scan once at the door.
          </p>

          <GoldButton
            icon={ShareIcon}
            onClick={handleShareAll}
            data-testid="group-share-all"
          >
            Share all {totalSeats} tickets
          </GoldButton>

          {shareNote && (
            <p className="text-center text-[13px] font-semibold text-emerald-300" role="status" data-testid="group-share-note">
              {shareNote}
            </p>
          )}
        </section>

        {/* Focused single-ticket banner if opened via ?seat=N */}
        {focusSeat && (
          <div className="mt-3 flex items-center justify-between rounded-xl border border-[#eab308]/40 bg-[#eab308]/10 px-3.5 py-2.5 text-[13px]">
            <span className="font-semibold text-[#facc15]">Showing Ticket {focusSeat} of {totalSeats} first</span>
            <button
              type="button"
              onClick={() => {
                const next = new URLSearchParams(searchParams)
                next.delete('seat')
                setSearchParams(next, { replace: true })
              }}
              className="font-semibold text-white/80 underline underline-offset-2"
            >
              Show in order
            </button>
          </div>
        )}

        {/* All ticket cards */}
        <section className="mt-4 space-y-3.5" aria-label={`All ${totalSeats} tickets`} data-testid="group-seats-list">
          {orderedSeats.map((seat, idx) => (
            <GroupSeatCard
              key={seat.seat_id || idx}
              seat={seat}
              index={idx}
              total={totalSeats}
              groupToken={token}
              eventTitle={ev.title}
              skewMs={skewMs}
              highlighted={focusSeat === seat.seat_no}
              onShareSeat={handleShareSeat}
            />
          ))}
        </section>

        {/* Footer links */}
        <div className="mt-6 flex flex-col items-center gap-2 text-center">
          {ev.id && (
            <Link to={`/e/${ev.id}`} className="text-[13px] font-medium text-white/60 underline underline-offset-4 hover:text-white">
              View event details
            </Link>
          )}
          <p className="text-[11px] text-white/40">
            Codes refresh every 30 seconds · Works signed out with this link
          </p>
        </div>
      </div>
    </div>
  )
}
