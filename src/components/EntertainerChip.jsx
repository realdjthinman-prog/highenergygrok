// An entertainer chip, in the original's styling (px-1.5 py-0.5 rounded bg-muted text-[10px] font-medium).
// Tapping the chip follows / unfollows the entertainer; a followed chip takes the primary tint and a check so state is
// not colour alone. The name itself opens their page (/dj/<slug>), as the original chip did, and small social icons
// (Instagram ...) follow when the person's record has stored accounts.
import { Link } from 'react-router-dom'
import VerifiedMark from './VerifiedMark'
import SocialIconLinks from './SocialIconLinks'
import { personPagePath } from '../lib/entitySocials'
import { pt } from '../lib/pointerCopy'

// `verified`: an approved promoter / venue account (public roles) -> a small gold check after the name.
export default function EntertainerChip({ name, following, verified = false, onToggle, socials = null }) {
  const to = personPagePath(name, 'entertainer')
  return (
    <span className="inline-flex items-center gap-1">
    <button
      type="button"
      onClick={onToggle}
      aria-pressed={following}
      aria-label={following ? pt(`Following ${name}. Tap to unfollow`) : `Follow ${name}`}
      className={`inline-flex items-center rounded px-1.5 py-0.5 text-[10px] font-medium transition-colors ${
        following ? 'bg-primary/20 text-primary' : 'bg-muted text-foreground hover:bg-muted-foreground/20'
      }`}
    >
      {following && <span aria-hidden="true">✓ </span>}{to
        ? <Link to={to} onClick={e => e.stopPropagation()} aria-label={name + ', DJ page'} data-testid="entertainer-page-link"
            className="underline decoration-muted-foreground/40 underline-offset-2 hover:text-foreground">{name}</Link>
        : name}{verified && <VerifiedMark size={10} className="ml-1" />}
    </button>
    <SocialIconLinks socials={socials} name={name} />
    </span>
  )
}
