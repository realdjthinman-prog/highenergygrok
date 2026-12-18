import { useCallback, useEffect, useState } from 'react'
import Avatar from './Avatar'
import { listRecapComments, addRecapComment, deleteRecapComment } from '../lib/recapSocialApi'
import {
  COMMENT_MAX_CHARS,
  canDeleteComment,
  commentErrorMessage,
  formatCommentTime,
  sortComments,
  validateCommentInput,
} from '../lib/recapSocial'

// Comments on a past event's recap (hidden behind the recap social flag). Separate from verified-attendee
// reviews: no stars, no vibe tags. Each comment shows the writer's picture and name.
export default function RecapCommentsSection({ eventId, isPast, user, isAdmin = false, isEventOwner = false, onRequireSignIn }) {
  const uid = user?.id || null
  const [items, setItems] = useState([])
  const [ready, setReady] = useState(null) // null = loading, false = SQL not applied yet
  const [draft, setDraft] = useState('')
  const [posting, setPosting] = useState(false)
  const [error, setError] = useState('')
  const [deletingId, setDeletingId] = useState(null)

  const load = useCallback(async () => {
    try {
      const res = await listRecapComments(eventId)
      setItems(sortComments(res.items))
      setReady(res.schemaReady)
    } catch {
      setReady(false)
    }
  }, [eventId])

  useEffect(() => { load() }, [load, uid])

  async function submit(e) {
    e?.preventDefault?.()
    if (!uid) { onRequireSignIn?.(); return }
    const v = validateCommentInput(draft)
    if (!v.ok) { setError(v.error); return }
    setPosting(true)
    setError('')
    try {
      const row = await addRecapComment({ eventId, body: v.value })
      if (row?.id) setItems(prev => sortComments([...prev, row]))
      else await load()
      setDraft('')
    } catch (err) {
      setError(commentErrorMessage(err))
    } finally {
      setPosting(false)
    }
  }

  async function remove(id) {
    setDeletingId(id)
    try {
      await deleteRecapComment(id)
      setItems(prev => prev.filter(c => c.id !== id))
    } catch {
      setError('Couldn’t delete that comment.')
    } finally {
      setDeletingId(null)
    }
  }

  // Until the staged SQL exists, show nothing rather than a broken box.
  if (ready !== true) return null

  return (
    <section className="mt-5 space-y-3" aria-label="Comments" data-testid="recap-comments">
      <h2 className="flex items-center gap-2 font-display text-sm font-bold uppercase tracking-wide text-white/85">
        Comments
        <span className="rounded-full bg-white/[0.08] px-1.5 py-px text-[11px] font-bold tabular-nums text-white/75" data-testid="recap-comments-count">
          {items.length}
        </span>
      </h2>

      {items.length === 0 ? (
        <p className="rounded-2xl border border-dashed border-border bg-white/[0.02] px-4 py-5 text-center text-xs text-muted-foreground" data-testid="recap-comments-empty">
          No comments yet. {isPast ? 'Be the first to talk about the night.' : 'Comments open after the event.'}
        </p>
      ) : (
        <ul className="space-y-2" data-testid="recap-comments-list">
          {items.map(c => {
            const canDelete = canDeleteComment(c, { userId: uid, isAdmin, isEventOwner })
            return (
              <li key={c.id} className="flex items-start gap-2.5 rounded-2xl border border-white/[0.08] bg-[#121215] px-3.5 py-2.5" data-testid="recap-comment">
                <Avatar url={c.author_avatar} name={c.author_name || 'Attendee'} size={30} />
                <div className="min-w-0 flex-1">
                  <div className="flex min-w-0 items-center gap-1.5">
                    <span className="truncate text-[12.5px] font-semibold text-foreground" data-testid="recap-comment-author">
                      {c.author_name || 'Attendee'}
                    </span>
                    {c.created_at && <span className="shrink-0 text-[11px] text-muted-foreground">· {formatCommentTime(c.created_at)}</span>}
                  </div>
                  <p className="mt-0.5 whitespace-pre-wrap break-words text-[13px] leading-[1.42] text-foreground/90">{c.body}</p>
                </div>
                {canDelete && (
                  <button
                    type="button"
                    onClick={() => remove(c.id)}
                    disabled={deletingId === c.id}
                    aria-label="Delete comment"
                    data-testid="recap-comment-delete"
                    className="shrink-0 rounded-full px-2 py-1 text-xs text-muted-foreground hover:bg-red-500/15 hover:text-red-200 disabled:opacity-50"
                  >
                    {deletingId === c.id ? '…' : 'Delete'}
                  </button>
                )}
              </li>
            )
          })}
        </ul>
      )}

      {isPast && (
        uid ? (
          <form onSubmit={submit} className="flex items-end gap-2" data-testid="recap-comment-form">
            <label className="sr-only" htmlFor="recap-comment-input">Add a comment</label>
            <textarea
              id="recap-comment-input"
              value={draft}
              onChange={e => { setDraft(e.target.value.slice(0, COMMENT_MAX_CHARS + 50)); if (error) setError('') }}
              rows={1}
              maxLength={COMMENT_MAX_CHARS + 50}
              placeholder="Add a comment…"
              data-testid="recap-comment-input"
              className="min-h-[44px] flex-1 resize-none rounded-2xl border border-white/10 bg-white/[0.04] px-3.5 py-2.5 text-[13px] text-foreground placeholder:text-muted-foreground focus:border-brand/50 focus:outline-none"
            />
            <button
              type="submit"
              disabled={posting || !draft.trim()}
              data-testid="recap-comment-post"
              className="gold inline-flex h-[44px] shrink-0 items-center rounded-full px-4 text-sm font-bold disabled:opacity-50"
            >
              {posting ? '…' : 'Post'}
            </button>
          </form>
        ) : (
          <button
            type="button"
            onClick={() => onRequireSignIn?.()}
            data-testid="recap-comment-signin"
            className="chrome chrome-gold inline-flex min-h-[40px] items-center rounded-full px-4 text-xs font-semibold text-brand"
          >
            Sign in to comment
          </button>
        )
      )}
      {error && <p role="alert" className="text-xs text-red-300" data-testid="recap-comment-error">{error}</p>}
    </section>
  )
}
