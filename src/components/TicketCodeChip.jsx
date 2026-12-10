import { useEffect, useRef, useState } from 'react'
import { ClipboardIcon, CheckIcon } from './Icons'
import { copyText } from '../lib/clipboard'

// Small copyable chip with the creator's "High Energy code", shown next to Tickets only for outside ticket links that are not
// Eventbrite (Eventbrite links carry the code in the URL). Tap = copy the code.
export default function TicketCodeChip({ code, className = '' }) {
  const [copied, setCopied] = useState(false)
  const timer = useRef(null)
  useEffect(() => () => clearTimeout(timer.current), [])
  if (!code) return null
  const copy = async (e) => {
    e.preventDefault(); e.stopPropagation()
    if (await copyText(code)) { setCopied(true); clearTimeout(timer.current); timer.current = setTimeout(() => setCopied(false), 1600) }
  }
  return (
    <button type="button" onClick={copy} aria-label={copied ? `Code ${code} copied` : `Copy code ${code}`} data-testid="ticket-code-chip" data-copied={copied ? '1' : undefined}
      className={`pointer-events-auto inline-flex h-7 max-w-[200px] items-center gap-1 rounded-full border border-[#e8ba30]/45 bg-[rgb(12_10_6/0.82)] px-2.5 text-[12px] font-semibold tracking-wide text-[#f6ecd0] shadow-md backdrop-blur-md ${className}`}>
      {copied ? <CheckIcon width="13" height="13" className="shrink-0 text-brand" /> : <ClipboardIcon width="13" height="13" className="shrink-0 text-brand" />}
      <span className="truncate">{code}</span>
    </button>
  )
}
