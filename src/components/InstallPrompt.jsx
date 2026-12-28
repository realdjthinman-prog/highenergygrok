import { useEffect, useState } from 'react'
import { useInstallState, promptInstall, dismissInstall, installDismissed } from '../lib/install'
import { CloseIcon, ShareIcon } from './Icons'

// Sits at the top, under the heading / top buttons, so it never covers the buy button on the event screen or the card form on the payment page.
// Optional, dismissible "Add to Home Screen" hint. Appears a few seconds in, never when already installed,
// and stays away for 30 days after the user closes it. Profile has a permanent Install button.
export default function InstallPrompt() {
  const state = useInstallState()
  const [show, setShow] = useState(false)

  useEffect(() => {
    if (state === 'prompt' || state === 'ios') {
      if (installDismissed()) return
      const t = setTimeout(() => setShow(true), 6000)
      return () => clearTimeout(t)
    }
    setShow(false)
  }, [state])

  if (!show) return null
  const close = () => { dismissInstall(); setShow(false) }

  return (
    <aside
      className="fixed inset-x-3 z-30 animate-sheet-in top-[calc(env(safe-area-inset-top)+3.5rem)] md:top-[4.75rem] md:left-auto md:right-4 md:w-96"
      role="dialog" aria-label="Install High Energy"
    >
      <div className="rounded-card border border-white/15 bg-surface/95 p-4 shadow-2xl backdrop-blur-xl">
        <div className="flex items-start gap-3">
          <img src="/icon-192.png" alt="" className="h-12 w-12 rounded-xl" />
          <div className="min-w-0 flex-1">
            <p className="font-display font-bold">Add High Energy to your Home Screen</p>
            {state === 'ios' ? (
              <p className="mt-1 text-sm text-gray-300">
                Tap <ShareIcon className="inline h-4 w-4 -mt-1" /> <span className="font-semibold">Share</span>, then <span className="font-semibold">Add to Home Screen</span> for a full-screen app.
              </p>
            ) : (
              <p className="mt-1 text-sm text-gray-300">Full-screen, instant launch, and works offline for events you’ve seen.</p>
            )}
          </div>
          <button type="button" onClick={close} className="touch -mr-2 -mt-2 rounded-full text-gray-400" aria-label="Dismiss"><CloseIcon width="20" height="20" /></button>
        </div>
        {state === 'prompt' && (
          <div className="mt-3 flex gap-2">
            <button type="button" onClick={async () => { await promptInstall(); close() }} className="flex-1 min-h-[44px] rounded-control bg-brand text-brand-fg font-bold">Install</button>
            <button type="button" onClick={close} className="min-h-[44px] rounded-control bg-raised px-4 text-sm">Not now</button>
          </div>
        )}
      </div>
    </aside>
  )
}
