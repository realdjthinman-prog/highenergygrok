import { useMemo } from 'react'
import { attributedUrl, makeAttribution } from '../lib/shareAttribution'
import { linkOnlyUrl } from '../lib/passes'
import { canOpenSms, facebookShareUrl, openTab, smsHref, xIntentUrl } from '../lib/shareIntents'
import { openWhatsAppText } from '../lib/whatsappShare'
import { noteOutbound } from '../lib/updateGuard'
import { shareLink } from '../lib/share'
import { copyText } from '../lib/clipboard'
import { trackAction } from '../lib/trackAction'
import { showToast } from '../lib/toast'
import { useShareRef } from '../lib/useShareRef'
import { SITE_ORIGIN } from '../lib/eventSeo'
import { FacebookIcon, WhatsAppIcon, XLogoIcon, ChatIcon, LinkIcon, ShareIcon } from './Icons'

// A row of share buttons for any page address (a pass link, a promoter page): WhatsApp, Facebook, X, Text, Copy and the phone's share sheet.
// Every link is tagged (utm_source / utm_medium / utm_campaign + ref) and every tap is counted as a 'share' with its channel.
//   path: "/p/benga"   text: the message   campaign: the event's slug (or a page name)   eventId: the event this link is for (optional)   refCode: the link's own code (default: the signed-in promoter's)
const btn = 'touch flex h-11 w-11 items-center justify-center rounded-full bg-white/[0.07] text-white/85 ring-1 ring-white/10 active:scale-95 transition-transform'
// message (optional): the words sent with the link by WhatsApp, Text, Copy and the phone's share sheet (ticket / pass links:
// "Jordan, claim your free ticket"). Without it those buttons send only the link, as before.
export default function ShareLinkRow({ path, text = '', campaign = 'link', eventId = null, refCode = '', origin, message = '' }) {
  const mine = useShareRef()
  const ref = refCode || mine
  const urlFor = useMemo(() => (ch) => attributedUrl(path, makeAttribution(ch, { slug: campaign }, ref), origin || SITE_ORIGIN), [path, campaign, ref, origin])
  const count = (ch) => trackAction('share', { eventId, channel: ch, ref })
  const open = (ch, href) => { const ok = openTab(href); if (ok) count(ch); else showToast({ text: 'Couldn’t open it. Allow pop-ups and try again', ms: 2600 }) }
  // WhatsApp, Text and the phone's share sheet send only the pass link, without tracking tags (user, 2026-12-18: "link only, short link").
  // Facebook, X and Copy link keep their tagged links.
  const plain = linkOnlyUrl(String(origin || SITE_ORIGIN).replace(/\/+$/, '') + path)
  const withWords = message ? message + '\n' + plain : plain
  const items = [
    { key: 'whatsapp', label: 'WhatsApp', Icon: WhatsAppIcon, run: () => { if (openWhatsAppText(withWords) === 'opened') count('whatsapp'); else showToast({ text: 'Couldn’t open WhatsApp. Allow pop-ups and try again', ms: 2600 }) } },
    { key: 'facebook', label: 'Facebook', Icon: FacebookIcon, run: () => open('facebook', facebookShareUrl(urlFor('facebook'))) },
    { key: 'x', label: 'X', Icon: XLogoIcon, run: () => open('x', xIntentUrl({ text, url: urlFor('x') })) },
    { key: 'sms', label: 'Text', Icon: ChatIcon, run: async () => {
      if (canOpenSms()) { count('sms'); noteOutbound(); window.location.href = smsHref(withWords); return }
      if (await copyText(withWords)) { count('sms'); showToast({ text: 'Message copied. Paste it into a text', ms: 2400 }) }
    } },
    { key: 'copy', label: 'Copy link', Icon: LinkIcon, run: async () => { const ok = await copyText(message ? message + ' ' + urlFor('copy') : urlFor('copy')); if (ok) count('copy'); showToast({ text: ok ? 'Link copied' : 'Couldn’t copy the link', ms: 2000 }) } },
    { key: 'native', label: 'More', Icon: ShareIcon, run: async () => {
      const r = await shareLink(message ? { text: message, url: plain, copyText: withWords } : { url: plain, copyText: urlFor('copy') })
      if (r === 'shared') count('native'); else if (r === 'copied') { count('copy'); showToast({ text: 'Link copied', ms: 2000 }) }
    } },
  ]
  return (
    <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Share this link" data-testid="share-link-row">
      {items.map(it => (
        <button key={it.key} type="button" onClick={it.run} aria-label={it.label} title={it.label} data-testid={'sharerow-' + it.key} className={btn}><it.Icon width="20" height="20" /></button>
      ))}
    </div>
  )
}
