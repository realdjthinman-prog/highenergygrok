// Personal profile invites: the gold-glow welcome ("Hi <Name>" / "Thinman invites you to claim your profile"), the VIP badge preview,
// the free-ticket teaser, and the invited version of the welcome sheet's first step.
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { cleanName, displayNameProblem, profileErrorText } from '../../lib/profile'
import { inviteGreeting, inviteLine, inviteTicket, ticketTeaser } from '../../lib/profileInvites'
import { claimMyProfileInvite } from '../../lib/profileInviteApi'

const CSS = `
@keyframes heInvGlow { 0%,100% { box-shadow: 0 0 0 1px rgb(232 186 48 / .45), 0 0 28px rgb(232 186 48 / .25) } 50% { box-shadow: 0 0 0 1px rgb(244 205 92 / .8), 0 0 48px rgb(232 186 48 / .5) } }
@keyframes heInvRise { from { opacity: 0; transform: translateY(10px) scale(.98) } to { opacity: 1; transform: none } }
@keyframes heInvSpark { 0% { opacity: 0; transform: translateY(6px) scale(.4) } 40% { opacity: 1 } 100% { opacity: 0; transform: translateY(-18px) scale(1.1) } }
.he-inv-card { animation: heInvGlow 3.2s ease-in-out infinite, heInvRise .6s ease-out both; background: radial-gradient(120% 90% at 50% 0%, rgb(232 186 48 / .18), transparent 60%), rgb(18 18 18); }
.he-inv-rise { animation: heInvRise .6s ease-out both }
.he-inv-spark { position: absolute; width: 6px; height: 6px; border-radius: 9999px; background: rgb(244 205 92); animation: heInvSpark 2.4s ease-in-out infinite }
@media (prefers-reduced-motion: reduce) { .he-inv-card, .he-inv-rise, .he-inv-spark { animation: none } .he-inv-spark { opacity: .7 } }
`

export function VipBadge({ className = '' }) {
  return (
    <span className={'inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[12px] font-bold tracking-wide he-chip-role ' + className} data-testid="vip-badge" aria-label="VIP">
      <span aria-hidden="true">★</span> VIP
    </span>
  )
}

export function InviteHero({ invite, compact = false }) {
  const teaser = ticketTeaser(invite)
  return (
    <div className={'he-inv-card relative overflow-hidden rounded-2xl text-center ' + (compact ? 'px-4 py-5' : 'px-5 py-8')} data-testid="invite-hero">
      <style>{CSS}</style>
      {[['12%', '22%', '0s'], ['82%', '18%', '.6s'], ['24%', '70%', '1.1s'], ['74%', '66%', '1.6s'], ['50%', '10%', '.3s']].map(([l, t, d], i) => (
        <span key={i} className="he-inv-spark" style={{ left: l, top: t, animationDelay: d }} aria-hidden="true" />
      ))}
      <p className="he-inv-rise font-display text-3xl font-extrabold text-white" data-testid="invite-greeting">{inviteGreeting(invite)}</p>
      <p className="he-inv-rise mt-2 text-base text-amber-200" style={{ animationDelay: '.15s' }} data-testid="invite-line">{inviteLine(invite)}</p>
      {invite?.vip_badge && <div className="he-inv-rise mt-3" style={{ animationDelay: '.3s' }}><VipBadge /></div>}
      {teaser && (
        <p className="he-inv-rise mt-4 rounded-xl bg-black/30 px-3 py-2 text-sm text-gray-100 ring-1 ring-amber-300/30" style={{ animationDelay: '.45s' }} data-testid="invite-ticket-teaser">
          🎟️ {teaser}
        </p>
      )}
    </div>
  )
}

// After claiming: confirmation + one tap to the coupled free ticket (the real pass claim page /p/<token>).
export function InviteClaimed({ result, onDone }) {
  const t = inviteTicket(result)
  return (
    <div className="space-y-4 text-center" data-testid="invite-claimed">
      <InviteHero invite={result} compact />
      <p className="text-sm text-gray-300">Your profile is claimed{result?.vip_badge ? ' and your VIP badge is on' : ''}.</p>
      {t?.path && !t.claimedByMe && t.open && (
        <Link to={t.path} onClick={onDone} className="flex min-h-[48px] items-center justify-center rounded-control bg-brand font-bold text-brand-fg" data-testid="invite-claim-ticket">
          Claim your free ticket{t.title ? ' for ' + t.title : ''}
        </Link>
      )}
      {t?.claimedByMe && <Link to="/tickets" onClick={onDone} className="block text-sm text-primary underline">Your free ticket is in My Tickets</Link>}
      <button type="button" onClick={onDone} className="w-full text-center text-sm text-gray-400 underline-offset-2 hover:underline" data-testid="invite-continue">Continue</button>
    </div>
  )
}

// The invited first step: greeting, name prefilled with the invited name (editable), VIP, free ticket, "Claim my profile".
export function InviteClaimStep({ invite, profile, code = null, onClaimed, onSkip }) {
  const existing = cleanName(profile?.display_name || '')
  const [name, setName] = useState(existing || cleanName(invite?.display_name || ''))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function claim(e) {
    e?.preventDefault?.()
    const n = cleanName(name)
    if (!n) return setError('Enter a display name.')
    const bad = displayNameProblem(n)
    if (bad) return setError(profileErrorText({ code: bad }))
    setBusy(true); setError('')
    try { onClaimed(await claimMyProfileInvite(code, n)) } catch (err) { setError(err?.message || 'Could not claim. Try again.') } finally { setBusy(false) }
  }
  return (
    <form onSubmit={claim} className="space-y-4" data-testid="invite-claim-step">
      <InviteHero invite={invite} compact />
      <label className="block text-sm">
        <span className="mb-1 block text-gray-300">Your display name</span>
        <input value={name} onChange={e => setName(e.target.value)} maxLength={40} className="w-full rounded-control bg-raised px-3 py-3 text-base" data-testid="invite-name" />
      </label>
      {error && <p className="text-sm text-red-400" role="alert">{error}</p>}
      <button type="submit" disabled={busy} className="w-full min-h-[48px] rounded-control bg-brand font-bold text-brand-fg disabled:opacity-60" data-testid="invite-claim">
        {busy ? 'Claiming…' : 'Claim my profile'}
      </button>
      <button type="button" onClick={onSkip} className="w-full text-center text-sm text-gray-400 underline-offset-2 hover:underline" data-testid="invite-later">Not now</button>
    </form>
  )
}
