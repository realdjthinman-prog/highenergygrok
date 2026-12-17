// "Use AI to help design a flyer": the style presets the creator picks from. Shared by the server prompt builder
// (api/_lib/flyerDesigner.js) and the picker in the browser (src/components/FlyerDesigner.jsx), so the keys always agree.
// Each preset is modular: scene, palette, title lettering, lighting and the details banner style are separate parts the prompt
// builder assembles; a new preset is one more entry here.
export const DESIGN_PRESETS = Object.freeze([
  {
    key: 'club-neon', label: 'Club Neon', blurb: 'Dark club, electric colour, late-night energy',
    swatch: ['#0b0614', '#ff2bd6', '#22e4ff'],
    scene: 'a dark nightclub interior seen from the dance floor: haze, a crowd in silhouette with hands up, a DJ booth glowing in the distance',
    palette: ['#0b0614', '#ff2bd6', '#22e4ff', '#7b2cff'],
    title: 'huge bold condensed sans-serif title built like real glass neon-tube signage (magenta and cyan tubes, visible brackets), crisp edges',
    light: 'deep blacks with magenta and cyan club lighting and a few laser beams; colour lives in the light, the shadows stay black',
    detail: 'banner',
  },
  {
    key: 'luxury-gold', label: 'Luxury Gold', blurb: 'Black and gold, upscale lounge, bottle-service feel',
    swatch: ['#0a0a0a', '#d4af37', '#f5e6b8'],
    scene: 'an upscale lounge: black marble, gold accents, champagne glasses and a velvet booth softly out of focus',
    palette: ['#0a0a0a', '#d4af37', '#f5e6b8', '#3a2f1a'],
    title: 'elegant high-contrast serif title in polished gold foil with a fine bevel, generous letter spacing, art-deco refinement',
    light: 'low warm key light, rich shadows, subtle gold reflections; no glitter clouds',
    detail: 'shadow',
  },
  {
    key: 'dancehall-tropical', label: 'Dancehall Tropical', blurb: 'Island colour, palm leaves, sound-system vibes',
    swatch: ['#0f3d2e', '#ffd400', '#e8112d'],
    scene: 'a tropical outdoor dancehall at dusk: palm leaves framing the edges, a stacked sound system, warm sunset sky',
    palette: ['#0f3d2e', '#ffd400', '#e8112d', '#ff7a00'],
    title: 'chunky hand-painted sign-writer style title, thick outline and hard drop shadow, bold Caribbean energy',
    light: 'golden-hour sun with saturated greens, yellows and reds',
    detail: 'banner',
  },
  {
    key: 'all-white', label: 'All-White Affair', blurb: 'Clean white-on-white, elegant and airy',
    swatch: ['#f7f7f5', '#d9d6cf', '#b89b5e'],
    scene: 'an elegant all-white party: white florals, sheer drapes, white lounge furniture, guests in white seen from behind',
    palette: ['#f7f7f5', '#d9d6cf', '#b89b5e', '#2b2b2b'],
    title: 'refined thin modern serif title in charcoal with a soft champagne-gold accent, lots of breathing room',
    light: 'bright soft daylight, airy and high-key, gentle shadows',
    detail: 'plain',
  },
  {
    key: 'day-party', label: 'Day Party / Brunch', blurb: 'Sunny, playful, mimosas and rooftop vibes',
    swatch: ['#ffb347', '#ff6f91', '#4dd0e1'],
    scene: 'a sunny rooftop day party: blue sky, string lights, mimosas and brunch plates on a table, a crowd dancing in daylight',
    palette: ['#ffb347', '#ff6f91', '#4dd0e1', '#fff4e0'],
    title: 'playful rounded bold title with a retro sticker feel, warm coral and orange with a cream outline',
    light: 'bright midday sun, cheerful saturated colour, clean shadows',
    detail: 'banner',
  },
  {
    key: 'throwback-90s', label: 'Throwback 90s', blurb: 'Retro 90s hip hop and R&B, bold and nostalgic',
    swatch: ['#1b1b3a', '#00e0c6', '#ff4f9a'],
    scene: 'a 90s throwback party: boombox, cassette tapes, graffiti wall, retro geometric shapes, a crowd in 90s streetwear seen from behind',
    palette: ['#1b1b3a', '#00e0c6', '#ff4f9a', '#ffe600'],
    title: 'bold 90s hip hop title: chunky bubble or graffiti lettering with a thick outline and a 3D drop, teal, pink and yellow',
    light: 'flat bright colour with a slight VHS grain, no lens flares',
    detail: 'outline',
  },
])

export const DESIGN_PRESET_KEYS = DESIGN_PRESETS.map(p => p.key)
export const DEFAULT_PRESET = 'club-neon'
export const MAX_NOTE = 200
export const presetByKey = (key) => DESIGN_PRESETS.find(p => p.key === key) || null
