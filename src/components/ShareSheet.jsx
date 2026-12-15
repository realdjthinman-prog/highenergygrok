import FloatSheet from './FloatSheet'
import { InstagramIcon, WhatsAppIcon, QrIcon, FacebookIcon, XLogoIcon, ChatIcon } from './Icons'

const svg = (d) => (p) => (<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" width="26" height="26" aria-hidden="true" {...p}>{d}</svg>)
const SendIcon = svg(<><path d="M21 3 10.5 13.5" /><path d="M21 3l-6.5 18-4-7.5L3 9.5 21 3Z" /></>)
const DownloadIcon = svg(<><path d="M12 4v11M8 11l4 4 4-4" /><path d="M5 19h14" /></>)
// Instagram Story: the camera outline with the dashed story ring around it.
const StoryIcon = svg(<><circle cx="12" cy="12" r="9.2" strokeDasharray="3.2 2.6" /><rect x="8" y="8" width="8" height="8" rx="2.4" /><circle cx="12" cy="12" r="1.8" /></>)
const LinkIcon = svg(<><path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1" /><path d="M14 10a4 4 0 0 0-5.7 0l-3 3A4 4 0 0 0 11 18.7l1-1" /></>)

// The ways to send an event out, in a sheet that floats over the screen: Send (native share), Save to Photos (when there is
// a flyer), Copy link, WhatsApp (name, date, venue and link; the picture card comes from /e/<id>). Icons with one short word.
// Replaces the arc of bubbles that grew out of the Share pill. Each target runs, then the sheet floats away.
// Facebook, X and Text (SMS) sit next to WhatsApp and Story. Each tap is a tagged link (utm + the sharer's ref) and is counted: see lib/useShareActions.js.
export default function ShareSheet({ hasFlyer, onFriend, onSave, onCopy, onStory, onSocial, onWhatsApp, onFacebook, onX, onSms, onQr, onClose, returnFocusRef }) {
  const items = [
    { key: 'friend', label: 'Send', aria: 'Send to a friend', Icon: SendIcon, run: onFriend },
    onWhatsApp && { key: 'whatsapp', label: 'WhatsApp', aria: 'Share on WhatsApp', Icon: (p) => <WhatsAppIcon width="26" height="26" {...p} />, run: onWhatsApp },
    // a 1080x1920 Story picture: the flyer, title, date, venue, brand and short link
    onStory && { key: 'story', label: 'Story', aria: 'Share to Instagram Story', Icon: StoryIcon, run: onStory },
    onFacebook && { key: 'facebook', label: 'Facebook', aria: 'Share on Facebook', Icon: (p) => <FacebookIcon width="26" height="26" {...p} />, run: onFacebook },
    onX && { key: 'x', label: 'X', aria: 'Share on X', Icon: (p) => <XLogoIcon width="26" height="26" {...p} />, run: onX },
    onSms && { key: 'sms', label: 'Text', aria: 'Send in a text message', Icon: (p) => <ChatIcon width="26" height="26" {...p} />, run: onSms },
    { key: 'copy', label: 'Copy', aria: 'Copy link', Icon: LinkIcon, run: onCopy },
    hasFlyer && { key: 'save', label: 'Save', aria: 'Save to Photos', Icon: DownloadIcon, run: onSave },
    // owners / admins with sharing switched on: post this event to their own Instagram / Facebook (opens the Share-out sheet)
    onSocial && { key: 'social', label: 'Post', aria: 'Post to Instagram and Facebook', Icon: (p) => <InstagramIcon width="26" height="26" {...p} />, run: onSocial },
    // owners / admins / promoters: a branded QR code for flyers and posters
    onQr && { key: 'qr', label: 'QR code', aria: 'QR code for flyers', Icon: (p) => <QrIcon width="26" height="26" {...p} />, run: onQr },
  ].filter(Boolean)
  return (
    <FloatSheet label="Share" onClose={onClose} testid="share-sheet" dimTestid="share-dim" returnFocusRef={returnFocusRef} scroll={false}>
      {(close) => (
        <div id="share-float" role="group" aria-label="Share options" data-testid="share-float" className={`grid ${items.length > 6 ? 'grid-cols-4' : items.length === 6 ? 'grid-cols-3' : 'grid-cols-5'} justify-items-center gap-x-1 gap-y-3 pb-1 pt-1.5`}>
          {items.map((it, i) => (
            <button key={it.key} type="button" aria-label={it.aria} title={it.aria} data-testid={`float-${it.key}`} style={{ '--i': i }}
              onClick={() => { it.run(); close() }}
              className="share-item no-press flex w-[62px] flex-col items-center gap-1.5 text-[11px] font-semibold tracking-wide text-white/80">
              <span className="share-arc-btn flex items-center justify-center rounded-full text-primary"><it.Icon /></span>
              {it.label}
            </button>
          ))}
        </div>
      )}
    </FloatSheet>
  )
}
