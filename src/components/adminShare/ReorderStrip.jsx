// The picked flyers in post order. Drag to reorder (pointer events: works with touch, mouse and pen), or focus a
// thumbnail and use the arrow keys / the move buttons. Wraps to rows instead of scrolling sideways so a drag never
// fights a horizontal scroll on a phone.
import { useRef, useState } from 'react'
import { moveItem } from '../../lib/adminShareFilters'
import { Letterbox } from './bits'

export default function ReorderStrip({ items, onReorder, onRemove, max = 10 }) {
  const [drag, setDrag] = useState(null) // { id, from, over, dx, dy }
  const [focus, setFocus] = useState(null)
  const start = useRef(null)
  const order = drag ? moveItem(items, drag.from, drag.over) : items

  function down(e, i) {
    if (e.button !== undefined && e.button !== 0) return
    e.currentTarget.setPointerCapture?.(e.pointerId)
    start.current = { x: e.clientX, y: e.clientY, i, moved: false }
  }
  function move(e) {
    const s = start.current
    if (!s) return
    const dx = e.clientX - s.x, dy = e.clientY - s.y
    if (!s.moved && Math.hypot(dx, dy) < 6) return
    s.moved = true
    const el = document.elementsFromPoint(e.clientX, e.clientY).find(n => n.dataset?.slot)
    const over = el ? Number(el.dataset.slot) : (drag?.over ?? s.i)
    setDrag({ id: items[s.i].event.id, from: s.i, over, dx, dy })
  }
  function up() {
    const s = start.current
    start.current = null
    if (s?.moved && drag && drag.from !== drag.over) onReorder(moveItem(items, drag.from, drag.over))
    setDrag(null)
  }
  function key(e, i) {
    if (e.key === 'ArrowLeft' && i > 0) { e.preventDefault(); onReorder(moveItem(items, i, i - 1)) }
    if (e.key === 'ArrowRight' && i < items.length - 1) { e.preventDefault(); onReorder(moveItem(items, i, i + 1)) }
    if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); onRemove(items[i].event.id) }
  }
  const fIdx = items.findIndex(x => x.event.id === focus)

  return (
    <div data-testid="as-reorder">
      <ol className="grid grid-cols-5 gap-1.5 sm:grid-cols-10" aria-label="Post order. Drag, or use the arrow keys, to reorder.">
        {order.map((it, i) => {
          const dragging = drag?.id === it.event.id
          return (
            <li key={it.event.id} data-slot={i}
              className={`relative select-none rounded-lg ${dragging ? 'z-10 scale-105 opacity-90 shadow-2xl ring-2 ring-brand' : 'ring-1 ring-white/15'} ${focus === it.event.id && !drag ? 'ring-2 ring-brand/70' : ''}`}
              style={{ touchAction: 'none', transform: dragging ? `translate(${drag.dx * 0.15}px, ${drag.dy * 0.15}px) scale(1.06)` : undefined, transition: dragging ? 'none' : 'transform 160ms ease' }}
              tabIndex={0} role="button" aria-label={`${i + 1}. ${it.event.title}`}
              onPointerDown={e => down(e, items.indexOf(it))} onPointerMove={move} onPointerUp={up} onPointerCancel={up}
              onFocus={() => setFocus(it.event.id)} onKeyDown={e => key(e, items.indexOf(it))}>
              <div className="pointer-events-none overflow-hidden rounded-lg"><Letterbox url={it.event.flyer_url} slideUrl={it.slideUrl} w={160} /></div>
              <span className="pointer-events-none absolute left-1 top-1 flex h-5 min-w-[20px] items-center justify-center rounded bg-brand px-1 text-[11px] font-bold text-brand-fg">{i + 1}</span>
            </li>
          )
        })}
        {Array.from({ length: Math.max(0, Math.min(max, 5 * Math.ceil(Math.max(order.length, 1) / 5)) - order.length) }, (_, k) => (
          <li key={`empty-${k}`} aria-hidden="true" className="rounded-lg border border-dashed border-white/10" style={{ aspectRatio: '4 / 5' }} />
        ))}
      </ol>
      <div className="mt-2 flex min-h-[44px] items-center gap-2 text-xs text-gray-400">
        {fIdx >= 0 ? (
          <>
            <span className="min-w-0 flex-1 truncate"><b className="text-gray-200">{fIdx + 1}.</b> {items[fIdx].event.title}</span>
            <button type="button" className="touch rounded-control bg-raised px-3 text-sm disabled:opacity-40" disabled={fIdx === 0} onClick={() => onReorder(moveItem(items, fIdx, fIdx - 1))} aria-label="Move earlier">←</button>
            <button type="button" className="touch rounded-control bg-raised px-3 text-sm disabled:opacity-40" disabled={fIdx === items.length - 1} onClick={() => onReorder(moveItem(items, fIdx, fIdx + 1))} aria-label="Move later">→</button>
            <button type="button" className="touch rounded-control bg-raised px-3 text-sm text-red-300" onClick={() => { onRemove(items[fIdx].event.id); setFocus(null) }}>Remove</button>
          </>
        ) : <span>Drag to change the order. Slide 1 is the cover.</span>}
      </div>
    </div>
  )
}
