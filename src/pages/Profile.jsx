import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useInstallState, promptInstall } from '../lib/install'
import { shareLink } from '../lib/share'
import { UserIcon, ShareIcon } from '../components/Icons'

function Row({ children, ...p }) {
  return <div className="flex items-center justify-between gap-3 border-t border-white/10 first:border-t-0 px-4 py-3 min-h-[56px]" {...p}>{children}</div>
}

export default function Profile() {
  const install = useInstallState()
  const [note, setNote] = useState('')

  async function share() {
    const r = await shareLink({ title: 'High Energy Events', text: 'Detroit nightlife, past, now and next.', url: window.location.origin })
    if (r === 'copied') { setNote('Link copied'); setTimeout(() => setNote(''), 1800) }
  }

  return (
    <div className="mx-auto max-w-xl space-y-4">
      <h1 className="text-2xl sm:text-3xl font-bold">Profile</h1>

      <section className="card p-5 flex items-center gap-4">
        <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-raised text-brand"><UserIcon width="28" height="28" /></span>
        <div className="min-w-0">
          <p className="font-display text-lg font-bold">Guest</p>
          <p className="text-sm text-gray-400">Accounts and ticket purchases are on highenergy.app for now.</p>
        </div>
      </section>
      <a href="https://highenergy.app/login" target="_blank" rel="noopener noreferrer" className="flex min-h-[48px] items-center justify-center rounded-control bg-brand font-bold text-brand-fg">
        Sign in on highenergy.app
      </a>

      <section className="card overflow-hidden" aria-label="App">
        <Row>
          <div>
            <p className="font-medium">Install app</p>
            <p className="text-xs text-gray-400">
              {install === 'installed' && 'Installed. You’re using the app.'}
              {install === 'prompt' && 'Full-screen, instant launch, offline-ready.'}
              {install === 'ios' && 'Tap Share, then “Add to Home Screen”.'}
              {install === 'none' && 'Use your browser’s menu: “Install app” or “Add to Home Screen”.'}
            </p>
          </div>
          {install === 'prompt' && (
            <button type="button" onClick={promptInstall} className="min-h-[44px] rounded-control bg-brand px-4 text-sm font-bold text-brand-fg">Install</button>
          )}
          {install === 'ios' && <ShareIcon className="text-brand" />}
        </Row>
        <Row>
          <p className="font-medium">Share this app</p>
          <button type="button" onClick={share} className="touch gap-2 rounded-control bg-raised px-4 text-sm"><ShareIcon width="18" height="18" /> {note || 'Share'}</button>
        </Row>
        <Row>
          <p className="font-medium">Post an event</p>
          <Link to="/create" className="touch rounded-control bg-raised px-4 text-sm">Create</Link>
        </Row>
      </section>
    </div>
  )
}
