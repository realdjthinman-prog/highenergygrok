// Small social icon links (Instagram, and Facebook / TikTok when stored) for a DJ, promoter or venue.
// Same look as the profile social links: round, bg-raised, brand-coloured icon.
import { InstagramIcon, FacebookIcon } from './Icons'
import { socialLinkList } from '../lib/entitySocials'

const TikTokIcon = (p) => (
  <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...p}>
    <path d="M14 4v10.5a3.5 3.5 0 1 1-3.5-3.5" /><path d="M14 4c.4 2.6 2.2 4.3 4.8 4.6" />
  </svg>
)
const ICON = { instagram: InstagramIcon, facebook: FacebookIcon, tiktok: TikTokIcon }

// socials: { instagram?, facebook?, tiktok? }. name: whose accounts (for the screen-reader label). size: 'sm' on event pages.
export default function SocialIconLinks({ socials, name = '', size = 'sm', className = '' }) {
  const list = socialLinkList(socials)
  if (!list.length) return null
  const box = size === 'sm' ? 'h-5 w-5' : 'h-11 w-11'
  const icon = size === 'sm' ? 12 : 18
  return (
    <span className={'inline-flex shrink-0 items-center gap-1 align-middle ' + className} data-testid="social-icon-links">
      {list.map(s => {
        const Icon = ICON[s.key]
        return (
          <a key={s.key} href={s.url} target="_blank" rel="noopener noreferrer"
            aria-label={(name ? name + ' on ' : '') + s.label + ' @' + s.handle} title={s.label + ' @' + s.handle}
            onClick={e => e.stopPropagation()}
            className={'relative inline-flex ' + box + " items-center justify-center rounded-full bg-raised text-brand ring-1 ring-white/10 active:scale-95 before:absolute before:-inset-1.5 before:content-['']"}>
            <Icon width={icon} height={icon} />
          </a>
        )
      })}
    </span>
  )
}
