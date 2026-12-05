import { useEffect, useState } from 'react'
import { onToast } from '../lib/toast'

export default function Toaster() {
  const [items, setItems] = useState([])
  useEffect(() => onToast(t => {
    setItems(list => [...list.slice(-2), t])
    setTimeout(() => setItems(list => list.filter(x => x.id !== t.id)), t.ms)
  }), [])
  if (!items.length) return null
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-[calc(var(--tabbar,64px)+12px)] z-50 flex flex-col items-center gap-2 px-4" aria-live="polite">
      {items.map(t => (
        <div key={t.id} className="pointer-events-auto flex max-w-md items-center gap-3 rounded-control bg-raised px-4 py-3 text-sm shadow-lg ring-1 ring-white/10" role="status">
          <span className="flex-1">{t.text}</span>
          {t.actionLabel && (
            <button type="button" className="touch rounded-control px-3 font-semibold text-brand"
              onClick={() => { setItems(list => list.filter(x => x.id !== t.id)); t.onAction?.() }}>{t.actionLabel}</button>
          )}
        </div>
      ))}
    </div>
  )
}
