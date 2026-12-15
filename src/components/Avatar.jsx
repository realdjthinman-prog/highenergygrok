import { initials, isShowableAvatar } from '../lib/profile'

// A round profile picture, or the person's initials when there is none (or it was removed / is still being checked
// and the viewer is someone else: the server only returns approved pictures to others).
export default function Avatar({ url, name, size = 40, className = '', ring = false }) {
  const s = { width: size, height: size, fontSize: Math.max(11, Math.round(size * 0.38)) }
  if (isShowableAvatar(url)) {
    return <img src={url} alt="" width={size} height={size} style={s} loading="lazy" decoding="async"
      className={'shrink-0 rounded-full bg-raised object-cover ' + (ring ? 'ring-2 ring-primary/60 ' : '') + className} data-testid="avatar-img" />
  }
  return (
    <span aria-hidden="true" style={s} data-testid="avatar-initials"
      className={'inline-flex shrink-0 select-none items-center justify-center rounded-full bg-gradient-to-br from-primary/35 to-primary/10 font-display font-bold text-primary ' + (ring ? 'ring-2 ring-primary/60 ' : '') + className}>
      {initials(name)}
    </span>
  )
}
