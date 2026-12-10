import { useEffect, useMemo, useState } from 'react'
import FloatSheet from './FloatSheet'
import { DownloadIcon } from './Icons'
import { CARD_H, CARD_W, downloadBlob, linkLabel, logoDataUrl, makeQrCard, qrCardSvg, fitLabel } from '../lib/qrCard'

// "QR code" for owners, admins and promoters: a lightly branded QR card pointing at any URL (an event's
// highenergy.app/e/<id>?src=qr now; /dj, /venue and /p pages later), with high-res PNG and SVG downloads.
export default function QrCodeSheet({ url, title = '', subtitle = '', filename = 'qr-code', heading = 'QR code', onClose }) {
  const [logoHref, setLogoHref] = useState('')
  const [png, setPng] = useState(null)
  const [note, setNote] = useState('')
  useEffect(() => { let live = true; logoDataUrl().then((d) => { if (live) setLogoHref(d) }); return () => { live = false } }, [])
  const preview = useMemo(() => qrCardSvg({ url, title: fitLabel(title, 32), subtitle: fitLabel(subtitle, 48), logoHref }), [url, title, subtitle, logoHref])

  const card = async () => {
    if (png) return { png, svg: qrCardSvg({ url, title: fitLabel(title, 32), subtitle: fitLabel(subtitle, 48), logoHref }) }
    const c = await makeQrCard({ url, title, subtitle, logoHref })
    setPng(c.png)
    return c
  }
  const savePng = async () => {
    try { const c = await card(); downloadBlob(c.png, `${filename}.png`); setNote('PNG saved (2400 × 3120 px)') } catch { setNote('Couldn’t make the PNG. Try again.') }
  }
  const saveSvg = async () => {
    try { const c = await card(); downloadBlob(new Blob([c.svg], { type: 'image/svg+xml;charset=utf-8' }), `${filename}.svg`); setNote('SVG saved (vector, best for print)') } catch { setNote('Couldn’t make the SVG. Try again.') }
  }

  const btn = 'touch inline-flex min-h-[48px] flex-1 items-center justify-center gap-2 rounded-full px-4 text-[15px] font-semibold'
  return (
    <FloatSheet label={`${heading}: ${title || linkLabel(url)}`} onClose={onClose} testid="qr-code-sheet">
      <div className="flex flex-col items-center gap-3 pb-1">
        <p className="text-base font-semibold text-white">{heading}</p>
        <img src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(preview)}`} alt={`QR code for ${title || linkLabel(url)}`}
          width={CARD_W} height={CARD_H} className="h-auto w-[58vw] max-w-[260px] shrink-0 rounded-xl ring-1 ring-white/10" data-testid="qr-card-preview" />
        <p className="text-center text-[13px] leading-snug text-white/70">Put it on flyers and posters. Scanning opens <span className="font-semibold text-primary">{linkLabel(url)}</span></p>
        <div className="flex w-full gap-2.5">
          <button type="button" onClick={savePng} data-testid="qr-download-png" className={`${btn} bg-primary text-[#17120a]`}>
            <DownloadIcon width="20" height="20" /> PNG
          </button>
          <button type="button" onClick={saveSvg} data-testid="qr-download-svg" className={`${btn} text-primary ring-1 ring-primary/40`}>
            <DownloadIcon width="20" height="20" /> SVG
          </button>
        </div>
        {note && <p className="text-center text-xs text-white/60" role="status" data-testid="qr-note">{note}</p>}
      </div>
    </FloatSheet>
  )
}
