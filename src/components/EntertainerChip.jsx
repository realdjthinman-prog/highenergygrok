// An entertainer chip, in the original's styling (px-1.5 py-0.5 rounded bg-muted text-[10px] font-medium).
// Deviation: tapping it follows / unfollows the entertainer (the original chip links to their profile page, which
// this app does not have yet); a followed chip takes the primary tint and a check so state is not colour alone.
import VerifiedMark from './VerifiedMark'
import { pt } from '../lib/pointerCopy'

// `verified`: an approved promoter / venue account (public roles) -> a small gold check after the name.
export default function EntertainerChip({ name, following, verified = false, onToggle }) {
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-pressed={following}
      aria-label={following ? pt(`Following ${name}. Tap to unfollow`) : `Follow ${name}`}
      className={`inline-flex items-center rounded px-1.5 py-0.5 text-[10px] font-medium transition-colors ${
        following ? 'bg-primary/20 text-primary' : 'bg-muted text-foreground hover:bg-muted-foreground/20'
      }`}
    >
      {following && <span aria-hidden="true">✓ </span>}{name}{verified && <VerifiedMark size={10} className="ml-1" />}
    </button>
  )
}
