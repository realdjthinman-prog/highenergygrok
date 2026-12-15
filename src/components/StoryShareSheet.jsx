import { useEffect, useState } from 'react'
import FloatSheet from './FloatSheet'
import { ShareIcon, DownloadIcon } from './Icons'
import { canShareStoryFile, downloadStory, makeStoryBlob, shareStoryFile, storyFile, storyStickerLink } from '../lib/storyImage'
import { copyText } from '../lib/clipboard'
import { trackAction } from '../lib/trackAction'
import { useShareRef } from '../lib/useShareRef'

// "Share to Story": shows the 1080x1920 Story picture (flyer, title, date, venue, High Energy brand, short link) and
// offers it to the phone's share sheet (pick Instagram -> Story) where files can be shared. The picture is made as soon
// as the sheet opens, so the Share tap can open the share sheet straight away (iOS needs a fresh tap for that).
// Where file sharing is not available the picture downloads instead, with a one-line hint about the link sticker.
// Where the phone's share sheet can't take a picture (most desktops), the picture downloads and the link is copied: this says what to do next.
const DESKTOP_NOTE = 'Story image saved and the event link copied. Open Instagram on your phone, post the image to your Story, then add a link sticker and paste the link.'
export default function StoryShareSheet({ ev, onClose }) {
  const [state, setState] = useState({ status: 'making', blob: null, url: '', hasFlyer: true })
  const [canShare] = useState(() => canShareStoryFile())
  const [note, setNote] = useState('')
  const ref = useShareRef()
  const link = storyStickerLink(ev, ref)

  useEffect(() => {
    let live = true
    let objUrl = ''
    makeStoryBlob(ev).then((blob) => {
      if (!live) return
      objUrl = URL.createObjectURL(blob)
      setState({ status: 'ready', blob, url: objUrl, hasFlyer: blob.hasFlyer !== false })
    }, () => { if (live) setState({ status: 'failed', blob: null, url: '', hasFlyer: false }) })
    return () => { live = false; if (objUrl) URL.revokeObjectURL(objUrl) }
  }, [ev])

  const copyLink = async () => {
    const ok = await copyText(link)
    setNote(ok ? 'Event link copied. In Instagram, add a link sticker and paste it.' : `Add a link sticker in Instagram pointing to ${link.replace(/^https:\/\//, '')}`)
  }

  const onShare = async () => {
    if (state.status !== 'ready') return
    copyLink() // fire-and-forget: the clipboard gets the sticker link while the share sheet opens
    const r = await shareStoryFile(storyFile(state.blob, ev), ev)
    if (r === 'shared') trackAction('share', { eventId: ev.id, channel: 'instagram', ref })
    if (r === 'unsupported' || r === 'failed') { downloadStory(state.blob, ev); trackAction('share', { eventId: ev.id, channel: 'instagram', ref }); setNote(DESKTOP_NOTE) }
  }
  const onDownload = () => {
    if (state.status !== 'ready') return
    downloadStory(state.blob, ev)
    trackAction('share', { eventId: ev.id, channel: 'instagram', ref })
    copyLink()
  }

  const btn = 'touch inline-flex min-h-[48px] flex-1 items-center justify-center gap-2 whitespace-nowrap rounded-full px-3 text-[15px] font-semibold disabled:opacity-50'
  return (
    <FloatSheet label="Share to Instagram Story" onClose={onClose} testid="story-sheet">
      <div className="flex flex-col items-center gap-3 pb-1">
        <p className="text-base font-semibold text-white">Instagram Story</p>
        <div className="relative aspect-[9/16] w-[40vw] max-w-[190px] shrink-0 overflow-hidden rounded-xl bg-black/40 ring-1 ring-white/15" data-testid="story-preview">
          {state.status === 'ready'
            ? <img src={state.url} alt="Story image preview" className="h-full w-full object-contain" data-testid="story-preview-img" />
            : <span className="absolute inset-0 flex items-center justify-center px-3 text-center text-xs text-white/60">{state.status === 'failed' ? 'Couldn’t make the Story image' : 'Making your Story…'}</span>}
        </div>
        {!state.hasFlyer && state.status === 'ready' && <p className="text-center text-xs text-white/60" data-testid="story-no-flyer">The flyer couldn’t be loaded, so this Story shows the event details on the High Energy background.</p>}
        <div className="flex w-full gap-2.5">
          {canShare && (
            <button type="button" onClick={onShare} disabled={state.status !== 'ready'} data-testid="story-share" className={`${btn} bg-primary text-[#17120a]`}>
              <ShareIcon width="20" height="20" /> Share to Story
            </button>
          )}
          <button type="button" onClick={onDownload} disabled={state.status !== 'ready'} data-testid="story-download"
            className={`${btn} ${canShare ? 'text-primary ring-1 ring-primary/40' : 'bg-primary text-[#17120a]'}`}>
            <DownloadIcon width="20" height="20" /> Download
          </button>
        </div>
        <p className="text-center text-[13px] leading-snug text-white/70" data-testid="story-hint">
          {note || (canShare
            ? <>Tip: in Instagram, add a link sticker pointing to<br /><span className="break-all font-semibold text-primary">{link.replace(/^https:\/\//, '')}</span></>
            : <>On a computer: save the image, then post it to your Instagram Story from your phone. The event link is copied for the link sticker.<br /><span className="break-all font-semibold text-primary">{link.replace(/^https:\/\//, '').split('?')[0]}</span></>)}
        </p>
        <button type="button" onClick={copyLink} className="touch text-[13px] font-semibold text-white/80 underline" data-testid="story-copy-link">Copy event link</button>
      </div>
    </FloatSheet>
  )
}
