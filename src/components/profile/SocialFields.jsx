// Instagram / Facebook / TikTok handle inputs (icon + @handle) and the clickable links shown once they're saved.
import { InstagramIcon, FacebookIcon } from '../Icons'
import { SOCIALS, socialProblems, profileSocials } from '../../lib/socialHandles'
import { fieldCls } from './ProfileFields'

export const TikTokIcon = (p) => (
  <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...p}>
    <path d="M14 4v10.5a3.5 3.5 0 1 1-3.5-3.5" /><path d="M14 4c.4 2.6 2.2 4.3 4.8 4.6" />
  </svg>
)
const ICON = { instagram: InstagramIcon, facebook: FacebookIcon, tiktok: TikTokIcon }

// values: { instagram, facebook, tiktok } (as typed). onChange(key, value).
export function SocialInputs({ values, onChange, idPrefix = 'social', optional = true }) {
  const bad = new Set(socialProblems(values))
  return (
    <div className="space-y-2" data-testid={idPrefix + '-fields'}>
      {SOCIALS.map(s => {
        const Icon = ICON[s.key]
        return (
          <div key={s.key} className="relative">
            <Icon width="16" height="16" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-gray-500" />
            <input id={idPrefix + '-' + s.key} value={values?.[s.key] || ''} onChange={e => onChange(s.key, e.target.value)} aria-label={s.label + (optional ? ' (optional)' : '')}
              className={fieldCls + ' pl-9' + (bad.has(s.key) ? ' ring-red-400/70' : '')} placeholder={s.label + (optional ? ' (optional)' : '') + ' · @yourname'}
              autoCapitalize="none" autoComplete="off" inputMode="text" aria-invalid={bad.has(s.key) ? 'true' : undefined} data-testid={idPrefix + '-' + s.key} />
          </div>
        )
      })}
      {bad.size > 0 && <p className="text-xs text-red-300" role="alert">Check the highlighted handle{bad.size === 1 ? '' : 's'}.</p>}
    </div>
  )
}

export function SocialLinks({ profile, className = '' }) {
  const list = profileSocials(profile)
  if (!list.length) return null
  return (
    <div className={'flex flex-wrap gap-2 ' + className} data-testid="profile-socials">
      {list.map(s => {
        const Icon = ICON[s.key]
        return (
          <a key={s.key} href={s.url} target="_blank" rel="noopener noreferrer" aria-label={s.label + ' @' + s.handle}
            className="inline-flex min-h-[32px] max-w-full items-center gap-1.5 rounded-full bg-raised px-2.5 text-[12px] text-gray-200 ring-1 ring-white/10">
            <Icon width="14" height="14" className="shrink-0 text-brand" /><span className="truncate">@{s.handle}</span>
          </a>
        )
      })}
    </div>
  )
}
