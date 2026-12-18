import { useState } from 'react'
import { WhatsAppIcon } from '../Icons'
import { whatsappEventsByIds } from '../../lib/socialShareApi'
import { shareOnWhatsApp, reserveWhatsAppTab } from '../../lib/whatsappShare'
import { resolveShareSlugForEvent, resolveShareSlugsForEvents } from '../../lib/eventSlug'
import { supabase } from '../../lib/supabase'
import { showToast } from '../../lib/toast'

// Client-only "Share to WhatsApp" for the picked events: the same message as the single-event menu (src/lib/whatsappShare.js:
// *name*, date, venue, link per event). No backend, no Meta, no connected account. WhatsApp builds the picture card from the links.
// The picked items only carry card fields, so the full event rows are loaded first; the tab is opened during the tap so
// pop-up blockers allow it.
export async function shareItemsOnWhatsApp(items) {
  const win = reserveWhatsAppTab()
  try {
    const ids = (items || []).map(i => i.event_id).filter(Boolean)
    const rows = await whatsappEventsByIds(ids)
    const events = ids.map(id => rows[id]).filter(Boolean)
    if (!events.length) throw new Error('no events')
    const slug = events.length === 1 ? await resolveShareSlugForEvent(events[0], supabase) : ''
    const slugs = events.length > 1 ? await resolveShareSlugsForEvents(events, supabase) : null
    const r = await shareOnWhatsApp(events, { win, slug, slugs })
    if (r === 'copied') showToast({ text: 'WhatsApp didn’t open. The message is copied; paste it in WhatsApp.', ms: 5000 })
    else if (r === 'blocked' || r === 'empty') showToast({ text: 'WhatsApp didn’t open. Allow pop-ups and try again.', ms: 5000 })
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
      <button type="button" disabled={busy || n === 0} onClick={async () => { setBusy(true); try { await shareItemsOnWhatsApp(items) } finally { setBusy(false) } }}
        className="flex w-full items-center gap-3 rounded-card border border-white/10 bg-black/25 px-3.5 py-3 text-left disabled:opacity-60" data-testid="whatsapp-share">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-raised text-[#25D366]"><WhatsAppIcon width="22" height="22" /></span>
        <span className="min-w-0 flex-1">
          <span className="block font-medium">WhatsApp</span>
          <span className="block text-xs text-gray-400">{n === 1 ? 'Opens WhatsApp with this event’s link. The flyer shows as the preview.' : `Opens WhatsApp with all ${n} events’ links. The first flyer shows as the preview.`}</span>
        </span>
        <span className="shrink-0 text-sm font-medium text-primary">{busy ? 'Opening…' : 'Open'}</span>
      </button>
    </section>
  )
}
