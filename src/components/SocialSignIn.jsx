import { useEffect, useState } from 'react'
import { useAuth } from '../lib/auth'
import { useSocialProviders } from '../lib/useSocialProviders'
import { safeNext } from '../lib/authCore'
import PhoneSignIn from './PhoneSignIn'

// The page the person is on; on /signin itself that is its own ?next=, so the round trip never lands back on the sign-in page.
const returnTarget = (loc) => (loc.pathname === '/signin' ? safeNext(new URLSearchParams(loc.search).get('next')) : loc.pathname + loc.search)

// Brand marks. Apple, X and Facebook paths are from Simple Icons (CC0); the Google "G" is Google's own four-colour mark.
const Svg = ({ children, viewBox = '0 0 24 24', size = 20 }) => <svg width={size} height={size} viewBox={viewBox} aria-hidden="true" focusable="false" className="shrink-0">{children}</svg>
const MARKS = {
  google: () => (
    <Svg viewBox="0 0 18 18" size={20}>
      <path fill="#EA4335" d="M9 3.48c1.69 0 2.83.73 3.48 1.34l2.54-2.48C13.46.89 11.43 0 9 0 5.48 0 2.44 2.02.96 4.96l2.91 2.26C4.6 5.05 6.62 3.48 9 3.48z" />
      <path fill="#4285F4" d="M17.64 9.2c0-.74-.06-1.28-.19-1.84H9v3.34h4.96c-.1.83-.64 2.08-1.84 2.92l2.84 2.2c1.7-1.57 2.68-3.88 2.68-6.62z" />
      <path fill="#FBBC05" d="M3.88 10.78A5.54 5.54 0 0 1 3.58 9c0-.62.11-1.22.29-1.78L.96 4.96A9.008 9.008 0 0 0 0 9c0 1.45.35 2.82.96 4.04l2.92-2.26z" />
      <path fill="#34A853" d="M9 18c2.43 0 4.47-.8 5.96-2.18l-2.84-2.2c-.76.53-1.78.9-3.12.9-2.38 0-4.4-1.57-5.12-3.74L.97 13.04C2.45 15.98 5.48 18 9 18z" />
    </Svg>
  ),
  facebook: () => <Svg size={22}><path fill="#fff" d="M9.101 23.691v-7.98H6.627v-3.667h2.474v-1.58c0-4.085 1.848-5.978 5.858-5.978.401 0 .955.042 1.468.103a8.68 8.68 0 0 1 1.141.195v3.325a8.623 8.623 0 0 0-.653-.036 26.805 26.805 0 0 0-.733-.009c-.707 0-1.259.096-1.675.309a1.686 1.686 0 0 0-.679.622c-.258.42-.374.995-.374 1.752v1.297h3.919l-.386 2.103-.287 1.564h-3.246v8.245C19.396 23.238 24 18.179 24 12.044c0-6.627-5.373-12-12-12s-12 5.373-12 12c0 5.628 3.874 10.35 9.101 11.647Z" /></Svg>,
  apple: () => <Svg size={20}><path fill="#000" d="M12.152 6.896c-.948 0-2.415-1.078-3.96-1.04-2.04.027-3.91 1.183-4.961 3.014-2.117 3.675-.546 9.103 1.519 12.09 1.013 1.454 2.208 3.09 3.792 3.039 1.52-.065 2.09-.987 3.935-.987 1.831 0 2.35.987 3.96.948 1.637-.026 2.676-1.48 3.676-2.948 1.156-1.688 1.636-3.325 1.662-3.415-.039-.013-3.182-1.221-3.22-4.857-.026-3.04 2.48-4.494 2.597-4.559-1.429-2.09-3.623-2.324-4.39-2.376-2-.156-3.675 1.09-4.61 1.09zM15.53 3.83c.843-1.012 1.4-2.427 1.245-3.83-1.207.052-2.662.805-3.532 1.818-.78.896-1.454 2.338-1.273 3.714 1.338.104 2.715-.688 3.559-1.701" /></Svg>,
  phone: () => <Svg size={20}><path fill="none" stroke="#fff" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" d="M8 2.8h8a1.7 1.7 0 0 1 1.7 1.7v15a1.7 1.7 0 0 1-1.7 1.7H8a1.7 1.7 0 0 1-1.7-1.7v-15A1.7 1.7 0 0 1 8 2.8Zm3 15.6h2" /></Svg>,
  x: () => <Svg size={18}><path fill="#fff" d="M14.234 10.162 22.977 0h-2.072l-7.591 8.824L7.251 0H.258l9.168 13.343L.258 24H2.33l8.016-9.318L16.749 24h6.993zm-2.837 3.299-.929-1.329L3.076 1.56h3.182l5.965 8.532.929 1.329 7.754 11.09h-3.182z" /></Svg>,
}

// Brand-guideline looks on a dark page: Google "dark" button (#131314 fill, #8E918F outline, #E3E3E3 text, colour G); Facebook blue #1877F2 with
// the white mark; Apple's white button with black text and mark (Apple's HIG style for dark backgrounds); X black with a light outline and white mark.
const LOOK = {
  google: 'bg-[#131314] text-[#E3E3E3] border border-[#8E918F] hover:bg-[#1f1f21]',
  facebook: 'bg-[#1877F2] text-white border border-[#1877F2] hover:bg-[#166fe5]',
  apple: 'bg-white text-black border border-white hover:bg-[#f2f2f2]',
  x: 'bg-black text-white border border-white/40 hover:bg-[#16181c]',
  phone: 'bg-white/10 text-white border border-white/25 hover:bg-white/[0.16]',
}
const FONT = { apple: '-apple-system, BlinkMacSystemFont, "SF Pro Text", "Helvetica Neue", system-ui, sans-serif', google: 'Roboto, "Helvetica Neue", Arial, system-ui, sans-serif' }

// Continue with Google / Facebook / Apple / X / phone, for whichever providers are switched on in Supabase. Renders nothing when none are.
// variant "panel": the sign-in card; "claim": the rounder, taller look of the claim / pass pages. onError(message) shows the failure in the host form.
// onPhoneMode(open): the host hides its own email form while the phone steps are showing.
export default function SocialSignIn({ next, variant = 'panel', onError, dividerText = 'or use your email', onPhoneMode }) {
  const auth = useAuth()
  const providers = useSocialProviders()
  const [busyKey, setBusyKey] = useState('')
  const [phoneOpen, setPhoneOpen] = useState(false)
  useEffect(() => { onPhoneMode?.(phoneOpen) }, [phoneOpen]) // eslint-disable-line react-hooks/exhaustive-deps
  // Back button after the provider page: the page can come back from the cache with the button still spinning.
  useEffect(() => {
    const onShow = (e) => { if (e.persisted) setBusyKey('') }
    window.addEventListener('pageshow', onShow)
    return () => window.removeEventListener('pageshow', onShow)
  }, [])
  if (!providers.length) return null

  async function pick(p) {
    if (p.kind === 'phone') { onError?.(''); setPhoneOpen(true); return }
    setBusyKey(p.key); onError?.('')
    // Back to the page the person is on when no target was given (the sign-in sheet on an event card, for example).
    const target = next || returnTarget(window.location)
    try { await auth.signInWithProvider(p.id, target, p.scopes ? { scopes: p.scopes } : undefined) } catch (err) { onError?.(err.message); setBusyKey('') }
  }
  const shape = variant === 'claim' ? 'h-14 rounded-2xl text-[16px]' : 'min-h-[48px] rounded-control text-[15px]'
  if (phoneOpen && providers.some(p => p.kind === 'phone')) {
    return <div className="space-y-2.5" data-testid="social-signin" data-mode="phone"><PhoneSignIn variant={variant} onBack={() => setPhoneOpen(false)} /></div>
  }
  return (
    <div className="space-y-2.5" data-testid="social-signin" data-first={providers[0].key}>
      <div className="space-y-2">
        {providers.map(p => {
          const Mark = MARKS[p.key]
          return (
            <button key={p.key} type="button" onClick={() => pick(p)} disabled={!!busyKey} data-provider={p.key} aria-label={p.label}
              style={FONT[p.key] ? { fontFamily: FONT[p.key] } : undefined}
              className={`flex w-full items-center justify-center gap-2.5 px-4 font-semibold outline-none transition-colors focus-visible:ring-2 focus-visible:ring-white/70 focus-visible:ring-offset-2 focus-visible:ring-offset-black disabled:opacity-60 ${shape} ${LOOK[p.key]}`}>
              <Mark />
              <span>{busyKey === p.key ? 'Opening…' : p.label}</span>
            </button>
          )
        })}
      </div>
      <div className="flex items-center gap-3 text-xs text-gray-500" aria-hidden="true"><span className="h-px flex-1 bg-white/10" />{dividerText}<span className="h-px flex-1 bg-white/10" /></div>
    </div>
  )
}
