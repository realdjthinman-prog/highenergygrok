// The coloured frame around a live ticket QR, by tier (user 2026-12-16: "keep the colored frames for different tiers").
// A seat only carries its tier's id and name (tkt_mine / tkt_view), so the rule reads the name, plus a package block when one is passed:
//   package tier, or a name with package / birthday / bday / party / bottle / table  -> pink
//   a name with VIP (as a word)                                                     -> gold
//   everything else (GA, free RSVP, comp, a pass, no tier)                           -> silver
// The label is the tier's own name, upper-cased; "GA" reads GENERAL ADMISSION; no name reads ADMIT ONE.
export const FRAMES = {
  gold: { from: '#FBE08A', to: '#DCA61C', ink: '#2a1e00' },
  pink: { from: '#FF8AC6', to: '#E2338A', ink: '#3a0020' },
  silver: { from: '#E9ECF0', to: '#A9AFB8', ink: '#1a1c20' },
}
const PACKAGE_RE = /package|birthday|b-?day|party|bottle|table/i
const VIP_RE = /(^|[^a-z])vip([^a-z]|$)/i

export function tierTone(tier) {
  const name = String(tier?.name || '').trim()
  const pkg = tier && typeof tier.package === 'object' && tier.package !== null
  if (pkg || PACKAGE_RE.test(name)) return 'pink'
  if (VIP_RE.test(name)) return 'gold'
  return 'silver'
}
export function tierLabel(tier) {
  const name = String(tier?.name || '').trim().replace(/\s+/g, ' ')
  if (!name) return 'ADMIT ONE'
  if (/^ga$/i.test(name)) return 'GENERAL ADMISSION'
  return name.toUpperCase()
}
export function tierFrame(tier) {
  const tone = tierTone(tier)
  return { tone, label: tierLabel(tier), ...FRAMES[tone] }
}
