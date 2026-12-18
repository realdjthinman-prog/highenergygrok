import { useEffect, useRef, useState } from 'react'

const LOOP_MS = 6000
const MAX_CANVAS_EDGE = 540

const reducedMotion = () =>
  typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches

function hexToRgb(hex) {
  const h = String(hex || '#ffd966').replace('#', '')
  if (h.length !== 6) return [255, 217, 102]
  return [parseInt(h.slice(0, 2), 16) || 255, parseInt(h.slice(2, 4), 16) || 217, parseInt(h.slice(4, 6), 16) || 102]
}

function rgba(rgb, a) {
  return `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${Math.max(0, Math.min(1, a)).toFixed(3)})`
}

// Deterministic hash [0..1) so every loop & re-render has identical organic particle positions
function hash01(seed) {
  const x = Math.sin(seed * 12.9898 + 78.233) * 43758.5453
  return x - Math.floor(x)
}

function drawStarGlint(ctx, cx, cy, size, rgb, alpha) {
  if (alpha <= 0.01 || size <= 0.5) return
  ctx.save()
  ctx.translate(cx, cy)
  // Soft core glow
  const g = ctx.createRadialGradient(0, 0, 0, 0, 0, size * 0.9)
  g.addColorStop(0, rgba([255, 255, 255], alpha * 0.95))
  g.addColorStop(0.35, rgba(rgb, alpha * 0.55))
  g.addColorStop(1, rgba(rgb, 0))
  ctx.fillStyle = g
  ctx.beginPath()
  ctx.arc(0, 0, size * 0.9, 0, Math.PI * 2)
  ctx.fill()

  // 4-point diamond flare
  ctx.fillStyle = rgba([255, 255, 255], alpha * 0.92)
  for (let arm = 0; arm < 2; arm++) {
    ctx.save()
    ctx.rotate((arm * Math.PI) / 2)
    ctx.beginPath()
    ctx.moveTo(-size, 0)
    ctx.quadraticCurveTo(0, -size * 0.14, size, 0)
    ctx.quadraticCurveTo(0, size * 0.14, -size, 0)
    ctx.fill()
    ctx.restore()
  }
  ctx.restore()
}

function renderEffect(ctx, eff, w, h, phase, idx) {
  const rgb = hexToRgb(eff.color)
  const inten = Math.max(0.1, Math.min(1, Number(eff.intensity) || 0.6))
  const minDim = Math.min(w, h)

  switch (eff.type) {
    case 'bass_pulse': {
      const beats = Math.max(1, Number(eff.beats_per_loop) || 4)
      const bp = (phase * beats) % 1
      const thump = Math.pow(Math.max(0, 1 - bp * 2.6), 2)
      const cones = Array.isArray(eff.cones) && eff.cones.length
        ? eff.cones
        : [{ x: eff.x ?? 0.5, y: eff.y ?? 0.5, radius: eff.radius ?? 0.12 }]
      for (const c of cones) {
        const cx = (c.x ?? 0.5) * w
        const cy = (c.y ?? 0.5) * h
        const r = Math.max(8, (c.radius ?? 0.1) * minDim * (0.94 + thump * 0.14))
        const g = ctx.createRadialGradient(cx, cy, r * 0.15, cx, cy, r)
        g.addColorStop(0, rgba(rgb, thump * inten * 0.35))
        g.addColorStop(0.75, rgba(rgb, thump * inten * 0.18))
        g.addColorStop(1, rgba(rgb, 0))
        ctx.fillStyle = g
        ctx.beginPath()
        ctx.arc(cx, cy, r, 0, Math.PI * 2)
        ctx.fill()
      }
      break
    }

    case 'title_sheen': {
      const [bx = 0.1, by = 0.3, bw = 0.8, bh = 0.2] = Array.isArray(eff.box) ? eff.box : []
      const passes = Math.max(1, Number(eff.passes) || 2)
      const ang = ((Number(eff.angle_deg) || 24) * Math.PI) / 180
      const p = (phase * passes) % 1
      const rx = bx * w, ry = by * h, rw = bw * w, rh = bh * h
      if (rw <= 2 || rh <= 2) break
      ctx.save()
      ctx.beginPath()
      ctx.rect(rx, ry, rw, rh)
      ctx.clip()
      const cx = rx + rw * (-0.35 + p * 1.7)
      const cy = ry + rh * 0.5
      const bandW = Math.max(24, rw * 0.26)
      ctx.translate(cx, cy)
      ctx.rotate(ang)
      const g = ctx.createLinearGradient(-bandW, 0, bandW, 0)
      const fade = Math.sin(Math.min(1, p) * Math.PI)
      g.addColorStop(0, rgba(rgb, 0))
      g.addColorStop(0.5, rgba([255, 255, 255], inten * fade * 0.42))
      g.addColorStop(0.68, rgba(rgb, inten * fade * 0.32))
      g.addColorStop(1, rgba(rgb, 0))
      ctx.fillStyle = g
      ctx.fillRect(-bandW, -Math.max(rw, rh), bandW * 2, Math.max(rw, rh) * 2)
      ctx.restore()
      break
    }

    case 'radial_rays': {
      const cx = (eff.x ?? 0.5) * w
      const cy = (eff.y ?? 0.2) * h
      const radius = Math.max(30, (eff.radius ?? 0.4) * minDim)
      const rays = Math.max(3, Math.min(18, Number(eff.rays) || 8))
      const speed = Number(eff.speed) || 1
      const rot = phase * Math.PI * 2 * speed
      ctx.save()
      ctx.translate(cx, cy)
      ctx.rotate(rot)
      const halfSpread = (Math.PI / rays) * 0.34
      for (let i = 0; i < rays; i++) {
        const a = (i / rays) * Math.PI * 2
        const g = ctx.createRadialGradient(0, 0, 2, 0, 0, radius)
        g.addColorStop(0, rgba(rgb, inten * 0.34))
        g.addColorStop(0.6, rgba(rgb, inten * 0.12))
        g.addColorStop(1, rgba(rgb, 0))
        ctx.fillStyle = g
        ctx.beginPath()
        ctx.moveTo(0, 0)
        ctx.arc(0, 0, radius, a - halfSpread, a + halfSpread)
        ctx.closePath()
        ctx.fill()
      }
      ctx.restore()
      break
    }

    case 'spark_fountain': {
      const ox = (eff.x ?? 0.5) * w
      const oy = (eff.y ?? 0.5) * h
      const baseAng = ((Number(eff.angle_deg) ?? -90) * Math.PI) / 180
      const spread = ((Number(eff.spread_deg) || 40) * Math.PI) / 180
      const count = Math.max(8, Math.min(48, Number(eff.count) || 24))
      const reach = minDim * 0.22
      for (let i = 0; i < count; i++) {
        const s = idx * 100 + i
        const life = (phase * 2 + hash01(s + 1)) % 1
        const ang = baseAng + (hash01(s + 2) - 0.5) * spread
        const spd = 0.45 + hash01(s + 3) * 0.85
        const px = ox + Math.cos(ang) * reach * spd * life
        const py = oy + Math.sin(ang) * reach * spd * life + life * life * reach * 0.45
        const alpha = Math.sin(life * Math.PI) * inten * 0.9
        const rad = Math.max(1.2, (1 - life * 0.5) * 2.8)
        ctx.fillStyle = rgba(life < 0.35 ? [255, 255, 255] : rgb, alpha)
        ctx.beginPath()
        ctx.arc(px, py, rad, 0, Math.PI * 2)
        ctx.fill()
      }
      break
    }

    case 'neon_flicker': {
      const [bx = 0.1, by = 0.2, bw = 0.8, bh = 0.2] = Array.isArray(eff.box) ? eff.box : []
      const freq = Math.max(1, Number(eff.frequency) || 3)
      const hum = 0.65 + 0.35 * Math.sin(phase * Math.PI * 2 * freq)
      const dip = Math.sin(phase * Math.PI * 2 * (freq * 3 + 1)) > 0.92 ? 0.45 : 1
      const alpha = inten * hum * dip * 0.28
      const rx = bx * w, ry = by * h, rw = bw * w, rh = bh * h
      const cx = rx + rw / 2, cy = ry + rh / 2
      const rad = Math.max(rw, rh) * 0.62
      const g = ctx.createRadialGradient(cx, cy, Math.min(rw, rh) * 0.1, cx, cy, rad)
      g.addColorStop(0, rgba(rgb, alpha))
      g.addColorStop(1, rgba(rgb, 0))
      ctx.fillStyle = g
      ctx.fillRect(rx - rad * 0.2, ry - rad * 0.2, rw + rad * 0.4, rh + rad * 0.4)
      break
    }

    case 'rising_elements': {
      const [bx = 0, by = 0.5, bw = 1, bh = 0.5] = Array.isArray(eff.box) ? eff.box : []
      const count = Math.max(6, Math.min(40, Number(eff.count) || 18))
      const kind = eff.kind || 'bokeh'
      for (let i = 0; i < count; i++) {
        const s = idx * 200 + i
        const life = (phase + hash01(s + 1)) % 1
        const px = (bx + hash01(s + 2) * bw) * w + Math.sin(life * Math.PI * 2 + s) * 8
        const py = (by + (1 - life) * bh) * h
        const alpha = Math.sin(life * Math.PI) * inten * (kind === 'smoke' ? 0.18 : 0.6)
        const rad = kind === 'smoke' ? 14 + hash01(s + 3) * 18 : kind === 'bokeh' ? 4 + hash01(s + 3) * 8 : 1.8 + hash01(s + 3) * 2.8
        const g = ctx.createRadialGradient(px, py, 0, px, py, rad)
        g.addColorStop(0, rgba(kind === 'bubbles' ? [255, 255, 255] : rgb, alpha))
        g.addColorStop(1, rgba(rgb, 0))
        ctx.fillStyle = g
        ctx.beginPath()
        ctx.arc(px, py, rad, 0, Math.PI * 2)
        ctx.fill()
      }
      break
    }

    case 'falling_elements': {
      const [bx = 0, by = 0, bw = 1, bh = 0.7] = Array.isArray(eff.box) ? eff.box : []
      const count = Math.max(8, Math.min(44, Number(eff.count) || 22))
      const kind = eff.kind || 'confetti'
      for (let i = 0; i < count; i++) {
        const s = idx * 300 + i
        const life = (phase + hash01(s + 1)) % 1
        const px = (bx + hash01(s + 2) * bw) * w + Math.sin(life * Math.PI * 2 + s) * 10
        const py = (by + life * bh) * h
        const alpha = Math.sin(life * Math.PI) * inten * 0.72
        ctx.save()
        ctx.translate(px, py)
        ctx.rotate(life * Math.PI * 4 + s)
        ctx.fillStyle = rgba(rgb, alpha)
        if (kind === 'confetti' || kind === 'petals') {
          const sz = 3 + hash01(s + 3) * 3.5
          ctx.fillRect(-sz * 0.6, -sz * 0.35, sz * 1.2, sz * 0.7)
        } else {
          const sz = 1.6 + hash01(s + 3) * 2.4
          ctx.beginPath()
          ctx.arc(0, 0, sz, 0, Math.PI * 2)
          ctx.fill()
        }
        ctx.restore()
      }
      break
    }

    case 'star_glints': {
      const pts = Array.isArray(eff.points) ? eff.points : []
      for (let i = 0; i < pts.length; i++) {
        const pt = pts[i]
        const px = (Array.isArray(pt) ? pt[0] : pt?.x ?? 0.5) * w
        const py = (Array.isArray(pt) ? pt[1] : pt?.y ?? 0.5) * h
        const twinkle = Math.pow(0.5 + 0.5 * Math.sin((phase * 2 + i * 0.37) * Math.PI * 2), 3)
        const size = (8 + (i % 3) * 4) * (0.55 + twinkle * 0.75)
        drawStarGlint(ctx, px, py, size, rgb, twinkle * inten)
      }
      break
    }

    case 'color_wash': {
      const cx = (eff.x ?? 0.5) * w
      const cy = (eff.y ?? 0.5) * h
      const radius = Math.max(40, (eff.radius ?? 0.35) * minDim)
      const beats = Math.max(1, Number(eff.beats_per_loop) || 2)
      const wave = 0.5 + 0.5 * Math.sin(phase * Math.PI * 2 * beats)
      const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, radius)
      g.addColorStop(0, rgba(rgb, wave * inten * 0.28))
      g.addColorStop(1, rgba(rgb, 0))
      ctx.fillStyle = g
      ctx.beginPath()
      ctx.arc(cx, cy, radius, 0, Math.PI * 2)
      ctx.fill()
      break
    }
    default:
      break
  }
}

export default function FlyerCanvasMotion({
  plan,
  active = true,
  className = 'absolute inset-0 h-full w-full rounded-xl',
}) {
  const canvasRef = useRef(null)
  const [inView, setInView] = useState(typeof IntersectionObserver === 'undefined')
  const reduce = reducedMotion()

  useEffect(() => {
    const el = canvasRef.current
    if (!el || typeof IntersectionObserver === 'undefined') return undefined
    const io = new IntersectionObserver(([e]) => setInView(e.isIntersecting), { rootMargin: '40px' })
    io.observe(el)
    return () => io.disconnect()
  }, [])

  useEffect(() => {
    if (!plan || !active || !inView || reduce) return undefined
    const canvas = canvasRef.current
    if (!canvas) return undefined
    const ctx = canvas.getContext('2d')
    if (!ctx) return undefined

    let rafId = 0
    let start = performance.now()
    let lastDraw = 0
    const FRAME_MIN_MS = 1000 / 36 // smooth & battery-friendly on mobile

    const syncSize = () => {
      const rect = canvas.getBoundingClientRect()
      if (rect.width < 4 || rect.height < 4) return false
      const scale = Math.min(1, MAX_CANVAS_EDGE / Math.max(rect.width, rect.height))
      const cw = Math.max(2, Math.round(rect.width * scale))
      const ch = Math.max(2, Math.round(rect.height * scale))
      if (canvas.width !== cw || canvas.height !== ch) {
        canvas.width = cw
        canvas.height = ch
      }
      return true
    }

    const tick = (now) => {
      rafId = requestAnimationFrame(tick)
      if (now - lastDraw < FRAME_MIN_MS) return
      lastDraw = now
      if (!syncSize()) return
      const w = canvas.width
      const h = canvas.height
      const phase = ((now - start) % LOOP_MS) / LOOP_MS
      ctx.clearRect(0, 0, w, h)
      ctx.save()
      ctx.globalCompositeOperation = 'lighter'
      const effects = Array.isArray(plan.effects) ? plan.effects : []
      for (let i = 0; i < effects.length; i++) {
        renderEffect(ctx, effects[i], w, h, phase, i)
      }
      ctx.restore()
    }

    rafId = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(rafId)
  }, [plan, active, inView, reduce])

  if (!plan || reduce) return null
  return (
    <canvas
      ref={canvasRef}
      data-testid="flyer-canvas-motion"
      aria-hidden="true"
      className={`pointer-events-none ${className}`}
    />
  )
}
