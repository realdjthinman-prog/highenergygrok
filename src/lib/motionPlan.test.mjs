import assert from 'node:assert/strict'
import { validateMotionPlan, motionPlanOf, isMotionEnabled, withMotionPlan } from './motionPlan.js'

const samplePlan = {
  creative_rationale: 'Golden title sweep + sparkling bokeh over club lights',
  palette: { primary: '#f5b82e', secondary: '#ff6a00', accent: '#ffffff', glow: '#ffd966' },
  camera: { mode: 'slow_drift', intensity: 0.25, anchor_x: 0.5, anchor_y: 0.45 },
  effects: [
    { type: 'title_sheen', box: [0.15, 0.3, 0.85, 0.52], angle_deg: 25, color: '#ffd966', passes: 2, intensity: 0.7, label: 'GVO title' },
    { type: 'star_glints', points: [[0.8, 0.2], [0.25, 0.38]], color: '#ffffff', intensity: 0.8, label: 'light flares' },
  ],
}

const v = validateMotionPlan(samplePlan)
assert.equal(v.ok, true)
assert.equal(v.plan.effects.length, 2)

assert.equal(validateMotionPlan(null).ok, false)
assert.equal(validateMotionPlan({ ...samplePlan, effects: [] }).ok, false)
assert.equal(validateMotionPlan({ ...samplePlan, palette: { primary: 'gold', secondary: '#000000', accent: '#ffffff', glow: '#ffffff' } }).ok, false)

const ext = withMotionPlan({ title: 'GVO' }, samplePlan)
assert.ok(ext.motion_plan)
assert.equal(isMotionEnabled({ primary_extracted: ext }), true)
assert.equal(motionPlanOf({ primary_extracted: ext }).camera.mode, 'slow_drift')
assert.equal(isMotionEnabled({ primary_extracted: ext, primary_media_applied: true }), false)

const cleared = withMotionPlan(ext, null)
assert.equal('motion_plan' in cleared, false)
assert.equal(isMotionEnabled({ primary_extracted: cleared }), false)

console.log('motionPlan tests passed')
