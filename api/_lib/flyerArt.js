// Art mediums (round 9; user: "will they all have this cartoonish look? remember it can almost look like anything"). Every concept
// picks a MEDIUM (photo shoot, cinematic still, 35mm film, painterly, 3D render, collage, risograph, neon, tablescape). The background and
// hero art come from xAI Grok Imagine (textless, prompted from the concept + medium + theme kits + the frame's calm zones); the title and
// every fact stay in our opentype / sharp layer on top, so they are exact and pass proofCheck(). The templates become layout FRAMES over
// that art (flyerTemplates.js ART.*). Without art (no key / failure / art: false) the vector templates of round 8 are the fallback.
// Pure data here (no imports) so flyerTemplates.js and flyerConcept.js can both use it.

/** look = the art direction sent to Grok Imagine; effects = title effects that sit well on it; props = vector props on top
 * ('none' | 'accent' = one die-cut sticker); scrim = how much the frame darkens the art behind type (0..1); duotone = riso ink print. */
export const MEDIUMS = {
  photo: { label: 'Editorial photo shoot', look: 'high-end editorial photo shoot on a real styled set, practical lamps plus one softbox, shallow depth of field, full-frame camera, real fabrics and materials, natural imperfections', effects: ['glitter', 'house', 'satin', 'extrude'], props: 'none', scrim: 0.85 },
  cinematic: { label: 'Cinematic still', look: 'cinematic film still from a stylish party movie, anamorphic lens, moody practical lighting, light haze, warm-and-teal grade, deep shadows', effects: ['extrude', 'glitter', 'house'], props: 'none', scrim: 0.9 },
  film: { label: '35mm flash film', look: 'candid 35mm point-and-shoot flash photograph at a real house party, Portra film grain, slight light leak, direct flash falloff, honest real textures', effects: ['house', 'brush', 'extrude', 'knit'], props: 'accent', scrim: 0.85 },
  painterly: { label: 'Painterly', look: 'loose, confident oil-and-gouache painting on textured canvas, visible brush strokes, rich saturated colour, gallery poster quality, painted by hand', effects: ['brush', 'extrude', 'house'], props: 'none', scrim: 0.8 },
  render3d: { label: '3D render', look: 'tactile 3D render, soft studio lighting, glossy, velvet and knit materials, product-shot quality, seamless backdrop, subtle depth of field', effects: ['extrude', 'glitter', 'tinsel', 'satin'], props: 'none', scrim: 0.8, still: true },
  collage: { label: 'Mixed-media collage', look: 'mixed-media collage of real cut-out photographs, torn paper edges, halftone magazine scraps, fabric swatches and masking tape on a paper board', effects: ['house', 'knit', 'extrude', 'brush'], props: 'accent', scrim: 0.75 },
  riso: { label: 'Risograph print', look: 'high-contrast black-and-white photograph prepared for a risograph print: bold shapes, strong light and shadow, simple background', effects: ['extrude', 'house', 'stamp'], props: 'accent', scrim: 0, duotone: true },
  neon: { label: 'Neon night', look: 'real neon tubes and coloured gels photographed in a dark club, wet floor reflections, haze, long-exposure glow (abstract tube shapes only, no lettering)', effects: ['glitter', 'extrude', 'satin'], props: 'none', scrim: 0.9 },
  tablescape: { label: 'Real-texture tablescape', look: 'overhead flat-lay photograph of a hand-styled party tablescape: real fabrics, props and textures arranged on a table, soft window light, crisp detail', effects: ['glitter', 'knit', 'satin', 'house'], props: 'none', scrim: 0.85, still: true },
}
/** Which mediums suit each frame (first = best) and each kit (scores add up; the 3 pitches always get 3 different mediums). */
export const MEDIUM_FIT = {
  magazine: ['photo', 'cinematic', 'render3d', 'neon'], versus: ['cinematic', 'photo', 'painterly', 'neon'], ballot: ['collage', 'tablescape', 'film'],
  clothesline: ['tablescape', 'photo', 'film', 'collage'], polaroid: ['film', 'photo', 'cinematic'], ticket: ['neon', 'cinematic', 'render3d', 'photo'],
  record: ['painterly', 'riso', 'neon', 'render3d'], riso: ['riso', 'film'], editorial: ['painterly', 'collage', 'render3d', 'photo'],
}
export const KIT_MEDIUMS = { sexy: ['photo', 'cinematic', 'neon'], sweater: ['tablescape', 'collage', 'film', 'render3d'], christmas: ['render3d', 'tablescape', 'film'],
  caribbean: ['film', 'neon', 'painterly'], carnival: ['photo', 'painterly', 'neon'], afro: ['painterly', 'riso', 'film', 'neon'], party: ['film', 'neon', 'cinematic'] }
/** Theme kits as real-world scene notes for the image prompt (dress-up + socialize; tasteful, no nudity, faces never the focus). */
export const KIT_SCENES = {
  sexy: 'the glam side: red satin and black lace, stiletto heels, lipstick-kissed champagne coupes, gold sequins and sparkle (tasteful, no nudity)',
  sweater: 'loud ugly Christmas knit sweaters: chunky red-and-green fair-isle, pompoms, knitted pixel reindeer and snowflakes',
  christmas: 'Christmas touches: glass ornaments, tinsel garland, a few warm string lights, wrapped gifts with blank tags, candy-cane stripes',
  caribbean: 'Caribbean party: a sound-system speaker stack, palm fronds, warm island colours, a glowing grill',
  carnival: 'carnival mas: feather headpieces, sequins and beads, bright costume colours',
  afro: 'amapiano / afro house night: a wooden log drum, piano keys, shakers, warm terracotta and gold light, geometric woven textiles',
  partyStill: 'party props: a disco ball throwing light spots, confetti, champagne coupes, a vinyl record or a microphone',
  party: 'party energy: a disco ball, dance-floor haze and light beams, a DJ booth glow, dressed-up friends dancing and socialising as soft out-of-focus silhouettes (no faces in focus)',
}
/** Calm zones each frame needs in the art (the type sits there). */
export const ART_ZONES = {
  magazine: 'keep the top quarter and the bottom fifth calm and dark; the subject sits in the middle',
  versus: 'split composition: the left half and the right half are two different worlds that clearly contrast; keep the top fifth and the bottom fifth calm and dark',
  ballot: 'keep the top quarter calm and dark; keep the lower half simple (a card covers it), the subject in the upper middle',
  clothesline: 'keep the top quarter calm and dark and the bottom quarter simple; the subject sits across the middle',
  polaroid: 'a centred subject with a simple background (this is printed inside an instant photo frame)',
  ticket: 'keep the top quarter calm and dark; the subject in the upper middle; the bottom third simple (a ticket covers it)',
  record: 'a square, centred, bold composition (it becomes an album sleeve)',
  riso: 'bold simple shapes, strong contrast, a plain background',
  editorial: 'keep the left half calm and dark for a big headline; the subject on the right',
}
/** Default scene per frame / angle (used when the pitch has no art.brief of its own). */
export const ANGLE_SCENES = {
  magazine: 'a cover shoot where the outfit is the star (on a hanger, mannequin or worn with the face out of frame)',
  versus: 'two worlds facing off across the frame',
  ballot: 'the two looks laid out side by side like two choices to vote for',
  clothesline: 'the two outfits hanging on a clothesline with wooden pegs, string lights behind',
  polaroid: 'a candid moment at the party: dressed-up friends laughing and dancing, faces not the focus',
  ticket: 'the party seen from the entrance: lights, haze and the dance floor waiting',
  record: 'an album-cover still life of the theme',
  riso: 'the dance floor under a disco ball',
  editorial: 'a bold still life of the hero outfit and props on the right side',
}
