import { useCallback, useMemo } from 'react'
import { buildEventShare } from './eventShare'
import { shareLink } from './share'
import { copyText } from './clipboard'
import { shareOnWhatsApp } from './whatsappShare'
import { trackAction } from './trackAction'
import { makeAttribution } from './shareAttribution'
import { canOpenSms, facebookShareUrl, shareLine, smsHref, xIntentUrl } from './shareIntents'
import { useShareRef } from './useShareRef'
import { SITE_ORIGIN } from './eventSeo'

// The share buttons of an event, one place for the swiper's Share sheet and the desktop event page.
// Every link made here is tagged (utm_source / utm_medium / utm_campaign, plus ref for a signed-in promoter / DJ) and every tap is counted
// as a 'share' with its channel (trackAction). The tap handlers open the other app straight away (pop-up blockers need that).
//   say(text): the toast.   markCueSeen(): optional, the swiper's first-use hint.
export function useShareActions({ say = () => {}, markCueSeen = () => {} } = {}) {
  const ref = useShareRef()
  const att = useCallback((ev, channel) => makeAttribution(channel, ev, ref), [ref])
  const count = useCallback((ev, channel) => trackAction('share', { eventId: ev.id, channel, ref }), [ref])
  // always the public site: the other app fetches the link preview from it
  const urlOf = useCallback((ev, channel) => buildEventShare(ev, new Date(), SITE_ORIGIN, att(ev, channel)), [att])
  const openTab = (href) => { try { return !!window.open(href, '_blank', 'noopener') } catch { return false } }

  return useMemo(() => ({
    ref,
    // the phone's own share sheet (or a copy where there is none)
    async send(ev) {
      markCueSeen()
      const s = urlOf(ev, 'native')
      const r = await shareLink({ ...s, copyText: urlOf(ev, 'copy').copyText })
      if (r === 'shared') count(ev, 'native'); else if (r === 'copied') count(ev, 'copy')
      if (r === 'copied') say('Link copied. Paste it anywhere'); else if (r === 'failed') say('Couldn’t share this event')
      return r
    },
    async copy(ev) {
      const ok = await copyText(urlOf(ev, 'copy').copyText)
      if (ok) count(ev, 'copy')
      say(ok ? 'Copied' : 'Couldn’t copy the link')
    },
    async whatsapp(ev) {
      markCueSeen()
      const r = await shareOnWhatsApp([ev], { src: att(ev, 'whatsapp') })
      if (r === 'opened' || r === 'copied') count(ev, 'whatsapp')
      if (r === 'copied') say('WhatsApp didn’t open. The message is copied; paste it in WhatsApp')
      else if (r === 'blocked' || r === 'empty') say('Couldn’t open WhatsApp. Allow pop-ups and try again')
    },
    facebook(ev) {
      markCueSeen()
      if (openTab(facebookShareUrl(urlOf(ev, 'facebook').url))) count(ev, 'facebook')
      else say('Couldn’t open Facebook. Allow pop-ups and try again')
    },
    x(ev) {
      markCueSeen()
      if (openTab(xIntentUrl({ text: shareLine(ev), url: urlOf(ev, 'x').url }))) count(ev, 'x')
      else say('Couldn’t open X. Allow pop-ups and try again')
    },
    async sms(ev) {
      markCueSeen()
      const s = urlOf(ev, 'sms')
      const body = s.copyText
      if (canOpenSms()) { count(ev, 'sms'); window.location.href = smsHref(body); return }
      const ok = await copyText(body)
      if (ok) { count(ev, 'sms'); say('Message copied. Paste it into a text') } else say('Couldn’t copy the message')
    },
  }), [ref, att, count, urlOf, say, markCueSeen])
}
