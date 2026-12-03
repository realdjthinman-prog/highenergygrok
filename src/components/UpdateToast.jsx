import { useRegisterSW } from 'virtual:pwa-register/react'

// A new version is downloaded in the background; we only reload when the user says so,
// so an update can never wipe a flyer form someone is filling in.
export default function UpdateToast() {
  const { needRefresh: [needRefresh, setNeedRefresh], updateServiceWorker } = useRegisterSW({
    onRegisterError: (e) => console.warn('Service worker registration failed', e),
  })
  if (!needRefresh) return null
  return (
    <div className="fixed inset-x-3 z-50 animate-sheet-in bottom-[calc(var(--tabbar)+0.75rem)] md:bottom-4 md:left-auto md:right-4 md:w-96" role="status">
      <div className="flex items-center gap-3 rounded-card border border-white/15 bg-surface/95 p-3 pl-4 shadow-2xl backdrop-blur-xl">
        <p className="flex-1 text-sm">A new version is ready.</p>
        <button type="button" onClick={() => updateServiceWorker(true)} className="min-h-[44px] rounded-control bg-brand px-4 text-sm font-bold text-brand-fg">Reload</button>
        <button type="button" onClick={() => setNeedRefresh(false)} className="touch rounded-full text-gray-400" aria-label="Later">✕</button>
      </div>
    </div>
  )
}
