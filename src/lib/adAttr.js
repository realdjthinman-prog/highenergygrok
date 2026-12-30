// Ad-measurement attribution the browser attaches to a checkout request as body.attr, for Meta (src/lib/metaPixel.js) and TikTok
// (src/lib/tiktokPixel.js). Each pixel's beginCheckout() fires its own InitiateCheckout and returns its part, or undefined when it is off.
//   Meta on:    { eid, fbp?, fbc? }        TikTok on: { tt: 1, ttclid?, ttp? }        opted out: { off: 1 }
// When TikTok is off the result is exactly what Meta returned before (undefined, { off: 1 } or the Meta fields), so nothing changes for Meta.
import { metaPixel } from './metaPixel.js'
import { tiktokPixel } from './tiktokPixel.js'
import { readAdParams } from './funnelConversion.js'

export function mergeAttr(meta, tt) {
  if (tt === undefined) return meta
  if ((meta && meta.off === 1) || (tt && tt.off === 1)) return { off: 1 }
  const out = { ...(meta && typeof meta === 'object' ? meta : {}), ...(tt && typeof tt === 'object' ? tt : {}) }
  return Object.keys(out).length ? out : meta
}

export function beginCheckout(args) {
  const meta = metaPixel.beginCheckout(args)
  let tt
  try { tt = tiktokPixel.beginCheckout(args) } catch { tt = undefined }
  const base = mergeAttr(meta, tt)
  if (!base || base.off === 1) return base
  const utm = readAdParams()
  const extra = {}
  if (utm.utm_source) extra.utm_source = utm.utm_source
  if (utm.utm_medium) extra.utm_medium = utm.utm_medium
  if (utm.utm_campaign) extra.utm_campaign = utm.utm_campaign
  return Object.keys(extra).length ? { ...base, ...extra } : base
}
