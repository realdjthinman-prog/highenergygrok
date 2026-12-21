
// Locked-camera atmospheric motion prompt (flyer animation upgrade).
import assert from 'node:assert/strict'
import { planMotion, SYSTEM_PROMPT, buildUserPrompt, lockCamera } from './motionPlanner.js'

// Prompt: locked static tripod camera, atmospheric/lighting motion, crisp text & faces.
assert.match(SYSTEM_PROMPT, /LOCKED STATIC TRIPOD SHOT/)
assert.match(SYSTEM_PROMPT, /camera never moves/)
assert.match(SYSTEM_PROMPT, /drifting snow, smoke, mist, fog, embers, glitter, or confetti/)
assert.match(SYSTEM_PROMPT, /neon, ice, or gold light sweeps/)
assert.match(SYSTEM_PROMPT, /twinkling background lights/)
assert.match(SYSTEM_PROMPT, /text, logos, dates, venue names, prices, faces, and hands must stay crisp, sharp, undistorted/)
assert.match(SYSTEM_PROMPT, /ALWAYS use camera\.mode "static"/)
assert.doesNotMatch(SYSTEM_PROMPT, /slow drift or gentle push/)
assert.doesNotMatch(SYSTEM_PROMPT, /design dictate the camera feel/)
// Schema primitives are unchanged, so existing effect types still work.
for (const p of ['bass_pulse', 'title_sheen', 'radial_rays', 'spark_fountain', 'neon_flicker', 'rising_elements', 'falling_elements', 'star_glints', 'color_wash']) {
  assert.ok(SYSTEM_PROMPT.includes(p), p)
}

const up = buildUserPrompt({ title: 'Capricorn Winter Bash', venue: 'Club X', category: 'party' })
assert.match(up, /locked static tripod shot/)
assert.match(up, /crisp, sharp, and undistorted/)
assert.match(up, /Title: Capricorn Winter Bash \| Category: party \| Venue: Club X/)
assert.doesNotMatch(buildUserPrompt(null), /Event context/)

// lockCamera keeps anchors and other fields, forces static / 0.
const locked = lockCamera({ camera: { mode: 'slow_push', intensity: 0.6, anchor_x: 0.3, anchor_y: 0.7 }, effects: [] })
assert.deepEqual(locked.camera, { mode: 'static', intensity: 0, anchor_x: 0.3, anchor_y: 0.7 })
assert.equal(lockCamera(null), null)

// planMotion sends the new prompts and locks whatever camera the model returns.
let sent = null
const modelPlan = {
  creative_rationale: 'Snow and icy glow',
  palette: { primary: '#a0d8ff', secondary: '#ffffff', accent: '#ffd966', glow: '#cfefff' },
  camera: { mode: 'gentle_drift', intensity: 0.3, anchor_x: 0.5, anchor_y: 0.5 },
  effects: [
    { type: 'falling_elements', box: [0, 0, 1, 1], kind: 'snow', color: '#ffffff', count: 40, intensity: 0.5, label: 'snow' },
    { type: 'star_glints', points: [{ x: 0.8, y: 0.2, size: 0.02 }], color: '#ffffff', intensity: 0.6, label: 'ice glints' },
  ],
}
const out = await planMotion(
  { image: 'https://cdn.highenergy.app/a.jpg', event: { title: 'Capricorn Winter Bash' } },
  {
    key: 'test-key',
    fetchImpl: async (_url, init) => {
      sent = JSON.parse(init.body)
      return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(modelPlan) } }] }), { status: 200 })
    },
  },
)
assert.equal(sent.model, 'grok-4.3')
assert.equal(sent.messages[0].content, SYSTEM_PROMPT)
assert.equal(sent.messages[1].content[1].text, buildUserPrompt({ title: 'Capricorn Winter Bash' }))
assert.equal(out.motion_plan.camera.mode, 'static')
assert.equal(out.motion_plan.camera.intensity, 0)
assert.equal(out.motion_plan.effects.length, 2)
assert.equal(out.motion_plan.effects[0].kind, 'snow')
console.log('locked-camera motion prompt tests passed')
