// Optional Facebook / TikTok on the DJ and venue claim forms, saved to the user's own profile (only once the socials migration is live).
import { useProfile, saveMyProfile } from '../../lib/profileApi'
import { FacebookIcon } from '../Icons'
import { TikTokIcon } from './SocialFields'
import { normalizeSocial, socialProblems } from '../../lib/socialHandles'
import { fieldCls } from './ProfileFields'

export function useProfileSocials() {
  const st = useProfile()
  return st.profile && 'facebook' in st.profile ? st.profile : null
}

export async function saveExtraSocials(profile, extra) {
  if (!profile || !extra) return
  if (socialProblems(extra).length) return
  const patch = {}
  for (const k of ['facebook', 'tiktok']) {
    const h = normalizeSocial(k, extra[k]) || null
    if (h && h !== (profile[k] || null)) patch[k] = h
  }
  if (Object.keys(patch).length) await saveMyProfile(patch)
}

export default function ExtraSocials({ profile, value, onChange, idPrefix }) {
  if (!profile) return null
  const v = value || { facebook: profile.facebook ? '@' + profile.facebook : '', tiktok: profile.tiktok ? '@' + profile.tiktok : '' }
  return (
    <div className="grid grid-cols-2 gap-2" data-testid={idPrefix}>
      {[['facebook', 'Facebook', FacebookIcon], ['tiktok', 'TikTok', TikTokIcon]].map(([k, label, Icon]) => (
        <div key={k} className="relative">
          <Icon width="16" height="16" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-gray-500" />
          <input value={v[k]} onChange={e => onChange({ ...v, [k]: e.target.value })} aria-label={label + ' (optional)'} placeholder={label} autoCapitalize="none" autoComplete="off"
            className={fieldCls + ' pl-9'} data-testid={idPrefix + '-' + k} />
        </div>
      ))}
    </div>
  )
}
