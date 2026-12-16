import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '../../lib/auth'
import { passwordFieldProps } from '../../lib/authCore'
import { useSocialProviders } from '../../lib/useSocialProviders'
import { linkProvider } from '../../lib/accountApi'
import { linkErrorText } from '../../lib/account'
import { useProfile } from '../../lib/profileApi'
import { wantsFinishAccount, clearFinishAccount } from '../../lib/guestClaim'
import { KeyIcon, CloseIcon, CheckIcon, UserIcon, FacebookIcon } from '../Icons'

const GoogleMark = () => <span aria-hidden="true" className="flex h-[18px] w-[18px] items-center justify-center rounded-full bg-white text-[11px] font-black text-[#4285F4]">G</span>
const NAME = { google: 'Google', facebook: 'Facebook' }
const MARK = { google: GoogleMark, facebook: () => <FacebookIcon width="18" height="18" className="text-[#1877F2]" /> }

// "Finish your account" on the You're in screen, only right after a guest signed in with an e-mail code. Optional: a password, or
// Google / Facebook on the same account (Supabase manual linking), and the profile step (phase 2) when it applies. Closes for the visit.
export default function FinishAccount() {
  const { user, updatePassword } = useAuth()
  const providers = useSocialProviders()
  const prof = useProfile()
  const [open, setOpen] = useState(() => wantsFinishAccount())
  const [pw, setPw] = useState('')
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [saved, setSaved] = useState(false)
  if (!open || !user) return null
  const close = () => { clearFinishAccount(); setOpen(false) }
  const savePw = async (e) => {
    e.preventDefault(); setBusy('pw'); setError('')
    try { await updatePassword(pw); setSaved(true); setPw('') } catch (err) { setError(err.message) }
    setBusy('')
  }
  const link = async (key) => { setBusy(key); setError(''); try { clearFinishAccount(); await linkProvider(key) } catch (err) { setError(linkErrorText(err)); setBusy('') } }
  const social = providers.filter(p => MARK[p.key])
  const profileStep = prof?.available === true && prof.profile && !prof.profile.onboarded
  const pill = 'flex h-12 flex-1 items-center justify-center gap-2 rounded-2xl bg-white/[0.06] text-[14px] font-semibold ring-1 ring-white/10 disabled:opacity-50'
  return (
    <section className="mt-4 rounded-[20px] bg-white/[0.04] p-3.5 ring-1 ring-white/10" aria-label="Finish your account" data-testid="finish-account">
      <div className="flex items-center gap-3">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white/[0.08] text-brand"><KeyIcon width="19" height="19" /></span>
        <div className="min-w-0 flex-1"><p className="text-[15px] font-semibold leading-tight">Finish your account</p><p className="text-[12.5px] text-white/50">A way back in. Optional.</p></div>
        <button type="button" onClick={close} aria-label="Not now" className="flex h-9 w-9 items-center justify-center rounded-full text-white/50" data-testid="finish-close"><CloseIcon width="16" height="16" /></button>
      </div>
      {saved
        ? <p className="mt-3 flex items-center gap-2 text-[13.5px] text-emerald-300" role="status" data-testid="finish-saved"><CheckIcon width="16" height="16" />Password set. Sign in with {user.email} next time.</p>
        : (
          <form onSubmit={savePw} className="mt-3 flex gap-2">
            <input {...passwordFieldProps('new')} value={pw} onChange={(e) => setPw(e.target.value)} placeholder="Password" aria-label="Password"
              className="h-12 min-w-0 flex-1 rounded-2xl bg-white/[0.07] px-4 text-base outline-none ring-1 ring-white/10 placeholder:text-white/40 focus:ring-brand/60" data-testid="finish-password" />
            <button type="submit" disabled={!pw || busy === 'pw'} aria-label="Save password" className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-brand text-brand-fg disabled:opacity-45" data-testid="finish-password-save"><CheckIcon width="20" height="20" /></button>
          </form>
        )}
      {(social.length > 0 || profileStep) && (
        <div className="mt-2 flex gap-2">
          {social.map(p => { const M = MARK[p.key]; return <button key={p.key} type="button" onClick={() => link(p.key)} disabled={!!busy} className={pill} aria-label={'Add ' + NAME[p.key]} data-testid={'finish-' + p.key}><M />{NAME[p.key]}</button> })}
          {profileStep && <Link to="/welcome" className={pill} aria-label="Your profile" data-testid="finish-profile"><UserIcon width="18" height="18" />Profile</Link>}
        </div>
      )}
      {error && <p className="mt-2 text-[13px] text-red-300" role="alert">{error}</p>}
    </section>
  )
}
