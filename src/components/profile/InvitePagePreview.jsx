// VIP invite with an attached DJ / promoter / venue page: the recipient sees their page (name, verified mark, role, counts)
// and up to 6 of its public flyers before signing in, then one gold "Claim my page".
import Avatar from '../Avatar'
import VerifiedMark from '../VerifiedMark'
import { VipBadge } from './InviteWelcome'
import { inviteGreeting, invitePageLine, pageCountsLine, pageKindLabel } from '../../lib/profileInvites'

const CSS = `
@keyframes heInvGlow { 0%,100% { box-shadow: 0 0 0 1px rgb(232 186 48 / .45), 0 0 28px rgb(232 186 48 / .25) } 50% { box-shadow: 0 0 0 1px rgb(244 205 92 / .8), 0 0 48px rgb(232 186 48 / .5) } }
.he-inv-page-hero { animation: heInvGlow 3.2s ease-in-out infinite; background: radial-gradient(120% 90% at 50% 0%, rgb(232 186 48 / .18), transparent 60%), rgb(14 14 14); }
@media (prefers-reduced-motion: reduce) { .he-inv-page-hero { animation: none } }
`
const shortDate = (d) => { try { return d ? new Date(d).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }) : '' } catch { return '' } }

export function InvitePageHero({ invite }) {
  return (
    <div className="he-inv-page-hero relative overflow-hidden rounded-2xl px-5 py-8 text-center" data-testid="invite-page-hero">
      <style>{CSS}</style>
      <p className="font-display text-3xl font-extrabold text-white" data-testid="invite-greeting">{inviteGreeting(invite)}</p>
      <p className="mt-2 text-lg text-amber-200" data-testid="invite-line">{invitePageLine(invite)}</p>
      {invite?.vip_badge && <div className="mt-3"><VipBadge /></div>}
    </div>
  )
}

export function InvitePageCard({ page }) {
  return (
    <section className="card space-y-3 p-4" aria-label="Your page preview" data-testid="invite-page-card">
      <div className="flex items-center gap-3">
        <Avatar url={page.avatar} name={page.name} size={52} />
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-1.5 truncate text-lg font-bold"><span className="truncate">{page.name}</span><VerifiedMark roles={[page.kind]} size={15} /></p>
          <p className="flex flex-wrap items-center gap-1.5 text-[13px] text-gray-400">
            <span className="rounded-full bg-brand/15 px-2 py-0.5 text-[11px] font-semibold text-brand">{pageKindLabel(page.kind)}</span>
            <span data-testid="invite-page-counts">{pageCountsLine(page)}</span>
          </p>
        </div>
      </div>
      {page.flyers.length > 0 && (
        <ul className="grid grid-cols-3 gap-2" data-testid="invite-page-flyers">
          {page.flyers.map(f => (
            <li key={f.id} className="min-w-0">
              <img src={f.flyer_url} alt={f.title || 'Flyer'} loading="lazy" className="aspect-[4/5] w-full rounded-lg object-cover ring-1 ring-white/10" />
              <p className="mt-1 truncate text-[12px] text-gray-200">{f.title}</p>
              <p className="truncate text-[11px] text-gray-500">{[shortDate(f.date), f.venue].filter(Boolean).join(' · ')}</p>
            </li>
          ))}
        </ul>
      )}
      {page.more > 0 && <p className="text-center text-[13px] text-gray-400" data-testid="invite-page-more">+{page.more} more flyer{page.more === 1 ? '' : 's'} on your page</p>}
    </section>
  )
}
