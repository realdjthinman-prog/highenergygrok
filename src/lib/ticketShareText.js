// Ticket / pass share wording (user, 2026-12-19):
//   "<Name>, claim your free ticket <link>"        free pass / free (comp) ticket
//   "<Name>, claim your discounted ticket <link>"  pass priced below the regular ticket
//   "<Name>, claim your ticket <link>"            a regular (paid) ticket sent to a friend
// The name is the recipient name on the ticket / link. With no name the line starts at "Claim".
import { linkOnlyUrl } from './passes.js'

export const cleanRecipientName = (v) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, 60)

// 'free' | 'discounted' | 'ticket'
export function ticketDeal({ dueCents, faceCents, free } = {}) {
  if (free === true) return 'free'
  const due = Number(dueCents)
  if (dueCents == null || !Number.isFinite(due)) return 'ticket'
  if (due === 0) return 'free'
  const face = Number(faceCents)
  if (Number.isFinite(face) && face > due) return 'discounted'
  return 'ticket'
}

const PHRASE = { free: 'claim your free ticket', discounted: 'claim your discounted ticket', ticket: 'claim your ticket' }

// The message without the link: "Jordan, claim your free ticket" / "Claim your free ticket"
export function ticketShareLine({ name, deal = 'ticket' } = {}) {
  const n = cleanRecipientName(name)
  const phrase = PHRASE[deal] || PHRASE.ticket
  return n ? n + ', ' + phrase : phrase.charAt(0).toUpperCase() + phrase.slice(1)
}

// The whole message: "Jordan, claim your free ticket https://highenergy.app/p/abc"
export function ticketShareMessage({ name, deal = 'ticket', url } = {}) {
  const link = linkOnlyUrl(url)
  // The link goes last, on its own line, with nothing after it, so Messages always detects it and builds the preview.
  return [ticketShareLine({ name, deal }), link].filter(Boolean).join('\n')
}

// What the phone's share sheet gets: the words as text, the bare link as url (apps join them).
export function ticketSharePayload({ name, deal = 'ticket', url, title } = {}) {
  const link = linkOnlyUrl(url)
  return { ...(title ? { title } : {}), text: ticketShareLine({ name, deal }), url: link, copyText: ticketShareMessage({ name, deal, url: link }) }
}

// Deal of a promoter pass from its pass json ({ due_cents, face_cents }).
export const passDeal = (pass) => ticketDeal({ dueCents: pass?.due_cents ?? 0, faceCents: pass?.face_cents })

// Deal of a ticket sent to a friend: a comp / free seat is free, anything else is a regular ticket.
export const seatDeal = (seat) => (seat?.status === 'comp' || seat?.status === 'free' || seat?.pass?.due_cents === 0 ? 'free' : 'ticket')

// Claim name rule (user, 2026-12-19): a signed-in person who already has a display name keeps their own name; otherwise the name on the
// ticket / link fills the name field, and they can change it.
export function claimNameChoice({ signedIn, displayName, ticketName } = {}) {
  const own = String(displayName ?? '').trim()
  if (signedIn && own) return { name: own, fromAccount: true }
  return { name: cleanRecipientName(ticketName), fromAccount: false }
}
