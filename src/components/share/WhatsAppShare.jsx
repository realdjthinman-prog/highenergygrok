import { useState } from 'react'
import { WhatsAppIcon } from '../Icons'
import { whatsappEventsByIds } from '../../lib/socialShareApi'
import { buildWhatsAppShare, openWhatsApp, reserveWhatsAppTab } from '../../lib/whatsappShare'
import { showToast } from '../../lib/toast'

// Client-only "Share to WhatsApp": builds the text from the picked events' own rows and opens WhatsApp with it ready.
// No backend, no Meta, no connected account. Loads the full rows first (the picked items only carry card fields).
export async function shareOnWhatsApp(items, { now } = {}) {
  const win = reserveWhatsAppTab()
  try {
    // sheet picks are { event_id }; the single-event arc passes the full event row ({ id }) and needs no fetch
    const list = items || []
    const ids = list.map(i => i.event_id || i.id).filter(Boolean)
    const full = list.every(i => !i.event_id && i.id)
    const rows = full ? Object.fromEntries(list.map(e => [e.id, e])) : await whatsappEventsByIds(ids)
    const events = ids.map(id => rows[id]).filter(Boolean)
    if (!events.length) throw new Error('no events')
    const r = buildWhatsAppShare(events, now ? { now } : {})
    if (openWhatsApp(r.url, win) === 'blocked') {
      const ok = await navigator.clipboard?.writeText(r.text).then(() => true, () => false)
      showToast({ text: ok ? 'WhatsApp didn’t open. The message is copied; paste it in WhatsApp.' : 'WhatsApp didn’t open. Allow pop-ups and try again.', ms: 5000 })
    }
  } catch {
    try { win?.close() } catch { /* ignore */ }
    showToast({ text: 'Couldn’t load the event details for WhatsApp. Try again.', ms: 4500 })
  }
}

export default function WhatsAppRow({ items }) {
  const [busy, setBusy] = useState(false)
  const n = items.length
  return (
    <section aria-label="Share on WhatsApp" data-testid="whatsapp-target">
      <p className="mb-2 px-1 text-[11px] font-semibold uppercase tracking-wide text-gray-500">Or send it yourself</p>
      <button type="button" disabled={busy || n === 0} onClick={async () => { setBusy(true); try { await shareOnWhatsApp(items) } finally { setBusy(false) } }}
        className="flex w-full items-center gap-3 rounded-card border border-white/10 bg-black/25 px-3.5 py-3 text-left disabled:opacity-60" data-testid="whatsapp-share">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-raised text-[#25D366]"><WhatsAppIcon width="22" height="22" /></span>
        <span className="min-w-0 flex-1">
          <span className="block font-medium">WhatsApp</span>
          <span className="block text-xs text-gray-400">{n === 1 ? 'Opens WhatsApp with this event and its link ready to send.' : `Opens WhatsApp with all ${n} events and their links ready to send.`}</span>
        </span>
        <span className="shrink-0 text-sm font-medium text-primary">{busy ? 'Opening…' : 'Open'}</span>
      </button>
    </section>
  )
}
