import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { APPROVAL_KIND, approvalCard, pickApprovalNote } from '../lib/creatorPolish'
import { CheckIcon, CloseIcon, ZapIcon } from './Icons'

// The newest unread "your access request was reviewed" notification (the database writes it when an admin approves or declines).
// Kept apart from useNotifications (OwnerMedia), which feeds the flyer-approval badge on /me/events and skips this kind.
export function useApprovalNote(userId, canCreate) {
  const [note, setNote] = useState(null)
  useEffect(() => {
    if (!userId) { setNote(null); return undefined }
    let live = true
    supabase.from('notifications').select('id, kind, title, created_at, read_at').eq('kind', APPROVAL_KIND).is('read_at', null).order('created_at', { ascending: false }).limit(5)
      .then(({ data }) => { if (live) setNote(pickApprovalNote(data)) }, () => {})
    return () => { live = false }
    // canCreate flips when the access refresh lands: look again so a note that arrived with the approval shows up without a reload
  }, [userId, canCreate])
  const markRead = useCallback(async () => {
    const id = note?.id
    setNote(null)
    if (id) { try { await supabase.rpc('mark_notifications_read', { p_ids: [id] }) } catch { /* it comes back next visit, harmless */ } }
  }, [note])
  return [note, markRead]
}

/** The dismissible "You're approved" card. Renders nothing without an unread review note. Dismissing or tapping the button marks it read. */
export default function ApprovalCard({ className = '' }) {
  const { user, canCreate } = useAuth()
  const [note, markRead] = useApprovalNote(user?.id || null, canCreate)
  const card = note ? approvalCard(note, { canCreate }) : null
  if (!card) return null
  const good = card.tone === 'approved'
  return (
    <section className={`relative rounded-card border p-4 ${good ? 'border-primary/40 bg-primary/10' : 'border-white/10 bg-raised'} ${className}`} role="status" data-testid="approval-card" data-tone={card.tone}>
      <button type="button" onClick={markRead} aria-label="Dismiss" data-testid="approval-dismiss" className="absolute right-1.5 top-1.5 flex h-10 w-10 items-center justify-center rounded-full text-white/60"><CloseIcon width="16" height="16" /></button>
      <div className="flex items-start gap-3 pr-8">
        <span className={`mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-full ${good ? 'bg-primary/20 text-primary' : 'bg-white/10 text-gray-300'}`} aria-hidden="true">
          {good ? <CheckIcon width="20" height="20" /> : <ZapIcon width="20" height="20" />}
        </span>
        <div className="min-w-0">
          <p className="font-display text-lg font-bold" data-testid="approval-heading">{card.heading}</p>
          <p className="mt-0.5 text-sm text-gray-300" data-testid="approval-body">{card.body}</p>
          <Link to={card.cta.to} onClick={markRead} data-testid="approval-cta" className="mt-3 inline-flex min-h-[44px] items-center rounded-control bg-brand px-5 text-sm font-bold text-brand-fg">{card.cta.label}</Link>
        </div>
      </div>
    </section>
  )
}
