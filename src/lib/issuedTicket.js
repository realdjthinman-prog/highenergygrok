// Display only: the stored status, claiming, QR and door admission stay unchanged.
// Public receipts for pass tickets that nobody has claimed carry status 'issued'.
export function issuedTicketLabel(receipt, seat, now = Date.now()) {
  const hold = Date.parse(seat?.hold_until || '')
  const ends = Date.parse(receipt?.event?.ends_at || '')
  const pass = seat?.ticket_passes
  if (!Number.isFinite(hold) || hold <= now || receipt?.event?.ended === true || (Number.isFinite(ends) && ends <= now)) return 'EXPIRED'
  if (seat.pass_id) {
    if (!pass) return 'EXPIRED'
    if (pass.cancelled_at) return 'VOID'
    if (pass.status === 'closed') return 'EXPIRED'
    const expires = Date.parse(pass.expires_at || '')
    if (!Number.isFinite(expires) || expires <= now) return 'EXPIRED'
  }
  if (seat.entry_state === 'in' || Number(seat.entries) > 0 || receipt?.entry?.state === 'in' || Number(receipt?.entry?.entries) > 0) return 'USED'
  if (pass?.status === 'paused') return 'PAUSED'
  if (pass && pass.status !== 'open') return 'EXPIRED'
  return 'VALID'
}
