import { CheckIcon, PlusIcon } from './Icons'

// A tappable entertainer. Tapping toggles Follow; the icon + colour show the state (not colour alone).
// The button is 44px tall for touch; the visible pill is smaller.
export default function EntertainerChip({ name, following, onToggle }) {
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-pressed={following}
      aria-label={following ? `Following ${name}. Tap to unfollow` : `Follow ${name}`}
      className="press inline-flex min-h-[44px] max-w-full items-center -my-1.5"
    >
      <span
        className={`inline-flex max-w-full items-center gap-1.5 rounded-full py-1.5 pl-2.5 pr-3 text-sm font-medium transition-colors ${
          following ? 'bg-[hsl(var(--accent)/0.2)] text-[hsl(var(--accent-text))] ring-1 ring-[hsl(var(--accent)/0.55)]' : 'bg-white/[0.07] text-gray-100 ring-1 ring-white/10'
        }`}
      >
        {following ? <CheckIcon width="14" height="14" /> : <PlusIcon width="14" height="14" className="text-[hsl(var(--accent-text))]" />}
        <span className="truncate">{name}</span>
      </span>
    </button>
  )
}
