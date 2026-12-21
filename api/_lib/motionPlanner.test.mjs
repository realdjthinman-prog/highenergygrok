import assert from 'node:assert/strict'
import { validateMotionInput, checkMotionLimit, planMotion } from './motionPlanner.js'

assert.equal(validateMotionInput(null).ok, false)
assert.equal(validateMotionInput({ image_url: 'http://insecure.test/a.jpg' }).ok, false)
assert.equal(validateMotionInput({ image_url: 'https://cdn.highenergy.app/a.jpg', event: { title: 'GVO' } }).ok, true)
assert.equal(validateMotionInput({ image_data_url: 'data:image/jpeg;base64,/9j/4AAQ' }).ok, true)
assert.equal(validateMotionInput({ image_data_url: 'data:text/plain;base64,abc' }).ok, false)

const now = Date.now()
for (let i = 0; i < 10; i++) assert.equal(checkMotionLimit('u-motion-test', now + i).ok, true)
assert.equal(checkMotionLimit('u-motion-test', now + 11).ok, false)

const fakePlan = {
  creative_rationale: 'Golden title sweep and light flares',
  palette: { primary: '#f5b82e', secondary: '#ff6a00', accent: '#ffffff', glow: '#ffd966' },
  camera: { mode: 'gentle_drift', intensity: 0.2, anchor_x: 0.5, anchor_y: 0.5 },
  effects: [
    { type: 'title_sheen', box: [0.1, 0.3, 0.8, 0.2], angle_deg: 22, color: '#ffd966', passes: 2, intensity: 0.7, label: 'title' },
    { type: 'star_glints', points: [[0.8, 0.2]], color: '#ffffff', intensity: 0.8, label: 'flares' },
  ],
}
const out = await planMotion(
  { image: 'https://cdn.highenergy.app/a.jpg', event: { title: 'GVO' } },
  {
    key: 'test-key',
    fetchImpl: async () => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(fakePlan) } }] }), { status: 200 }),
  },
)
assert.equal(out.motion_plan.effects.length, 2)
assert.equal(out.motion_plan.camera.mode, 'static')
assert.equal(out.motion_plan.camera.intensity, 0)
console.log('motionPlanner tests passed')
