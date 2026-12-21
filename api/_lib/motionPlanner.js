// Per-flyer vision-directed motion planner using xAI Grok Vision (grok-4.3).
// Synced with flyer-reader's motion_schema.json and plan_motion.mjs so on-site Canvas animations
// and offline MP4 renders share the exact same compact JSON schema.
import { validateMotionPlan } from '../../src/lib/motionPlan.js'

const XAI_URL = 'https://api.x.ai/v1/chat/completions'
const DEFAULT_MODEL = 'grok-4.3'
const TIMEOUT_MS = 45000
const MAX_DATA_URL_LEN = 12 * 1024 * 1024

export const MOTION_SCHEMA = {
  "type": "object",
  "additionalProperties": false,
  "required": [
    "creative_rationale",
    "palette",
    "camera",
    "effects"
  ],
  "properties": {
    "creative_rationale": {
      "type": "string"
    },
    "palette": {
      "type": "object",
      "additionalProperties": false,
      "required": [
        "primary",
        "secondary",
        "accent",
        "glow"
      ],
      "properties": {
        "primary": {
          "type": "string",
          "pattern": "^#[0-9a-fA-F]{6}$"
        },
        "secondary": {
          "type": "string",
          "pattern": "^#[0-9a-fA-F]{6}$"
        },
        "accent": {
          "type": "string",
          "pattern": "^#[0-9a-fA-F]{6}$"
        },
        "glow": {
          "type": "string",
          "pattern": "^#[0-9a-fA-F]{6}$"
        }
      }
    },
    "camera": {
      "type": "object",
      "additionalProperties": false,
      "required": [
        "mode",
        "intensity",
        "anchor_x",
        "anchor_y"
      ],
      "properties": {
        "mode": {
          "type": "string",
          "enum": [
            "bass_breathe",
            "slow_drift",
            "gentle_sway",
            "steady",
            "static",
            "gentle_drift",
            "slow_push",
            "club_pulse"
          ]
        },
        "intensity": {
          "type": "number",
          "minimum": 0,
          "maximum": 1
        },
        "anchor_x": {
          "type": "number",
          "minimum": 0,
          "maximum": 1
        },
        "anchor_y": {
          "type": "number",
          "minimum": 0,
          "maximum": 1
        }
      }
    },
    "effects": {
      "type": "array",
      "minItems": 2,
      "maxItems": 6,
      "items": {
        "anyOf": [
          {
            "type": "object",
            "additionalProperties": false,
            "required": [
              "type",
              "x",
              "y",
              "radius",
              "color",
              "beats_per_loop",
              "intensity",
              "label"
            ],
            "properties": {
              "type": {
                "type": "string",
                "enum": [
                  "bass_pulse"
                ]
              },
              "x": {
                "type": "number",
                "minimum": 0,
                "maximum": 1
              },
              "y": {
                "type": "number",
                "minimum": 0,
                "maximum": 1
              },
              "radius": {
                "type": "number",
                "minimum": 0.012,
                "maximum": 0.45
              },
              "color": {
                "type": "string",
                "pattern": "^#[0-9a-fA-F]{6}$"
              },
              "beats_per_loop": {
                "type": "integer",
                "minimum": 1,
                "maximum": 8
              },
              "intensity": {
                "type": "number",
                "minimum": 0,
                "maximum": 1
              },
              "label": {
                "type": "string"
              },
              "cones": {
                "type": "array",
                "minItems": 1,
                "maxItems": 8,
                "items": {
                  "type": "object",
                  "additionalProperties": false,
                  "required": [
                    "x",
                    "y",
                    "radius"
                  ],
                  "properties": {
                    "x": {
                      "type": "number",
                      "minimum": 0,
                      "maximum": 1
                    },
                    "y": {
                      "type": "number",
                      "minimum": 0,
                      "maximum": 1
                    },
                    "radius": {
                      "type": "number",
                      "minimum": 0.012,
                      "maximum": 0.45
                    }
                  }
                }
              }
            }
          },
          {
            "type": "object",
            "additionalProperties": false,
            "required": [
              "type",
              "box",
              "angle_deg",
              "color",
              "passes",
              "intensity",
              "label"
            ],
            "properties": {
              "type": {
                "type": "string",
                "enum": [
                  "title_sheen"
                ]
              },
              "box": {
                "type": "array",
                "items": {
                  "type": "number",
                  "minimum": 0,
                  "maximum": 1
                },
                "minItems": 4,
                "maxItems": 4
              },
              "angle_deg": {
                "type": "number",
                "minimum": -85,
                "maximum": 85
              },
              "color": {
                "type": "string",
                "pattern": "^#[0-9a-fA-F]{6}$"
              },
              "passes": {
                "type": "integer",
                "minimum": 1,
                "maximum": 4
              },
              "intensity": {
                "type": "number",
                "minimum": 0,
                "maximum": 1
              },
              "label": {
                "type": "string"
              }
            }
          },
          {
            "type": "object",
            "additionalProperties": false,
            "required": [
              "type",
              "x",
              "y",
              "radius",
              "color",
              "rays",
              "speed",
              "intensity",
              "label"
            ],
            "properties": {
              "type": {
                "type": "string",
                "enum": [
                  "radial_rays"
                ]
              },
              "x": {
                "type": "number",
                "minimum": 0,
                "maximum": 1
              },
              "y": {
                "type": "number",
                "minimum": 0,
                "maximum": 1
              },
              "radius": {
                "type": "number",
                "minimum": 0.08,
                "maximum": 0.85
              },
              "color": {
                "type": "string",
                "pattern": "^#[0-9a-fA-F]{6}$"
              },
              "rays": {
                "type": "integer",
                "minimum": 4,
                "maximum": 20
              },
              "speed": {
                "type": "integer",
                "minimum": 1,
                "maximum": 4
              },
              "intensity": {
                "type": "number",
                "minimum": 0,
                "maximum": 1
              },
              "label": {
                "type": "string"
              }
            }
          },
          {
            "type": "object",
            "additionalProperties": false,
            "required": [
              "type",
              "x",
              "y",
              "angle_deg",
              "spread_deg",
              "color",
              "count",
              "intensity",
              "label"
            ],
            "properties": {
              "type": {
                "type": "string",
                "enum": [
                  "spark_fountain"
                ]
              },
              "x": {
                "type": "number",
                "minimum": 0,
                "maximum": 1
              },
              "y": {
                "type": "number",
                "minimum": 0,
                "maximum": 1
              },
              "angle_deg": {
                "type": "number",
                "minimum": -180,
                "maximum": 180
              },
              "spread_deg": {
                "type": "number",
                "minimum": 10,
                "maximum": 160
              },
              "color": {
                "type": "string",
                "pattern": "^#[0-9a-fA-F]{6}$"
              },
              "count": {
                "type": "integer",
                "minimum": 10,
                "maximum": 80
              },
              "intensity": {
                "type": "number",
                "minimum": 0,
                "maximum": 1
              },
              "label": {
                "type": "string"
              }
            }
          },
          {
            "type": "object",
            "additionalProperties": false,
            "required": [
              "type",
              "box",
              "color",
              "frequency",
              "intensity",
              "label"
            ],
            "properties": {
              "type": {
                "type": "string",
                "enum": [
                  "neon_flicker"
                ]
              },
              "box": {
                "type": "array",
                "items": {
                  "type": "number",
                  "minimum": 0,
                  "maximum": 1
                },
                "minItems": 4,
                "maxItems": 4
              },
              "color": {
                "type": "string",
                "pattern": "^#[0-9a-fA-F]{6}$"
              },
              "frequency": {
                "type": "integer",
                "minimum": 1,
                "maximum": 8
              },
              "intensity": {
                "type": "number",
                "minimum": 0,
                "maximum": 1
              },
              "label": {
                "type": "string"
              }
            }
          },
          {
            "type": "object",
            "additionalProperties": false,
            "required": [
              "type",
              "box",
              "kind",
              "color",
              "count",
              "intensity",
              "label"
            ],
            "properties": {
              "type": {
                "type": "string",
                "enum": [
                  "rising_elements"
                ]
              },
              "box": {
                "type": "array",
                "items": {
                  "type": "number",
                  "minimum": 0,
                  "maximum": 1
                },
                "minItems": 4,
                "maxItems": 4
              },
              "kind": {
                "type": "string",
                "enum": [
                  "bubbles",
                  "embers",
                  "smoke",
                  "bokeh"
                ]
              },
              "color": {
                "type": "string",
                "pattern": "^#[0-9a-fA-F]{6}$"
              },
              "count": {
                "type": "integer",
                "minimum": 6,
                "maximum": 60
              },
              "intensity": {
                "type": "number",
                "minimum": 0,
                "maximum": 1
              },
              "label": {
                "type": "string"
              }
            }
          },
          {
            "type": "object",
            "additionalProperties": false,
            "required": [
              "type",
              "box",
              "kind",
              "color",
              "count",
              "intensity",
              "label"
            ],
            "properties": {
              "type": {
                "type": "string",
                "enum": [
                  "falling_elements"
                ]
              },
              "box": {
                "type": "array",
                "items": {
                  "type": "number",
                  "minimum": 0,
                  "maximum": 1
                },
                "minItems": 4,
                "maxItems": 4
              },
              "kind": {
                "type": "string",
                "enum": [
                  "confetti",
                  "petals",
                  "snow",
                  "glitter"
                ]
              },
              "color": {
                "type": "string",
                "pattern": "^#[0-9a-fA-F]{6}$"
              },
              "count": {
                "type": "integer",
                "minimum": 8,
                "maximum": 70
              },
              "intensity": {
                "type": "number",
                "minimum": 0,
                "maximum": 1
              },
              "label": {
                "type": "string"
              }
            }
          },
          {
            "type": "object",
            "additionalProperties": false,
            "required": [
              "type",
              "points",
              "color",
              "intensity",
              "label"
            ],
            "properties": {
              "type": {
                "type": "string",
                "enum": [
                  "star_glints"
                ]
              },
              "points": {
                "type": "array",
                "minItems": 1,
                "maxItems": 12,
                "items": {
                  "type": "object",
                  "additionalProperties": false,
                  "required": [
                    "x",
                    "y",
                    "size"
                  ],
                  "properties": {
                    "x": {
                      "type": "number",
                      "minimum": 0,
                      "maximum": 1
                    },
                    "y": {
                      "type": "number",
                      "minimum": 0,
                      "maximum": 1
                    },
                    "size": {
                      "type": "number",
                      "minimum": 0.25,
                      "maximum": 1.8
                    }
                  }
                }
              },
              "color": {
                "type": "string",
                "pattern": "^#[0-9a-fA-F]{6}$"
              },
              "intensity": {
                "type": "number",
                "minimum": 0,
                "maximum": 1
              },
              "label": {
                "type": "string"
              }
            }
          },
          {
            "type": "object",
            "additionalProperties": false,
            "required": [
              "type",
              "x",
              "y",
              "radius",
              "color",
              "beats_per_loop",
              "intensity",
              "label"
            ],
            "properties": {
              "type": {
                "type": "string",
                "enum": [
                  "color_wash"
                ]
              },
              "x": {
                "type": "number",
                "minimum": 0,
                "maximum": 1
              },
              "y": {
                "type": "number",
                "minimum": 0,
                "maximum": 1
              },
              "radius": {
                "type": "number",
                "minimum": 0.1,
                "maximum": 0.75
              },
              "color": {
                "type": "string",
                "pattern": "^#[0-9a-fA-F]{6}$"
              },
              "beats_per_loop": {
                "type": "integer",
                "minimum": 1,
                "maximum": 6
              },
              "intensity": {
                "type": "number",
                "minimum": 0,
                "maximum": 1
              },
              "label": {
                "type": "string"
              }
            }
          }
        ]
      }
    }
  }
}

export const SYSTEM_PROMPT = `You are an expert motion designer directing a custom 6-second seamless promo animation for ONE specific event flyer.
The animation is a LOCKED STATIC TRIPOD SHOT: the camera never moves. The flyer artwork itself stays perfectly still, and life comes only from cinematic atmospheric and lighting motion layered over it, matched to THIS flyer's visual elements.

Universal animation principle:
- Animate each visual element the way it would actually behave in real life, confined strictly to that element itself. Examples: speaker cones pump in and out; flames and smoke rise; disco balls twinkle and throw light; neon hums; glossy titles catch a moving highlight; sparklers throw sparks from their tip.
- Prefer cinematic atmospheric and lighting motion that fits the artwork: drifting snow, smoke, mist, fog, embers, glitter, or confetti where the theme supports it; soft pulsing neon, ice, or gold light sweeps; twinkling background lights and star glints; a gentle glow from real light sources.
- Keep every motion subtle and elegant. Never shake, pulse, beat, zoom, pan, sway, or distort the whole flyer.

Your job is to inspect THIS flyer's actual visual artwork and choose 2 to 6 targeted motion effects anchored to REAL elements visible in the image — never a generic one-size-fits-all template.

Coordinate system:
- All coordinates are normalized 0.0 to 1.0 in the flyer image itself: (0, 0) is top-left, (1, 1) is bottom-right.
- A box is [x, y, w, h] where (x, y) is the top-left corner and (w, h) are width and height (keep x+w <= 1, y+h <= 1).

Available motion primitives (use ONLY primitives that match actual elements or the mood of THIS flyer):
1. bass_pulse: REAL speaker-cone pumping. Place (x, y) on ONE speaker cone center and set radius to cover that cone up to its surround. If several speaker cones are visible, list EACH cone in the optional cones array [{x, y, radius}, ...].
2. title_sheen: glossy diagonal highlight sweep clipped strictly to the flyer's main title, logo, or date badge box [x, y, w, h]. Use a low-to-medium intensity so the lettering stays crisp and fully readable.
3. radial_rays: slowly rotating volumetric light beams anchored to an actual disco ball, sun, spotlight, moon, or stage fixture at (x, y).
4. spark_fountain: directional sparks spraying from an actual sparkler, champagne bottle, torch, lightning bolt, or flame tip at (x, y). angle_deg uses screen coordinates (-90 = straight up, 0 = right, 90 = down, 180 = left).
5. neon_flicker: electric neon hum & pulse tightly around glowing neon text, neon signs, glowing eyes, or glowing borders in box [x, y, w, h].
6. rising_elements: rising "bubbles", "embers", "smoke", or "bokeh" in a matching artwork or open background zone [x, y, w, h].
7. falling_elements: falling "confetti", "petals", "snow", or "glitter" in an appropriate open/festive zone [x, y, w, h].
8. star_glints: 4-point diamond glints placed at exact shiny highlights (glasses frames, jewelry, metallic lettering, logos, glowing eyes, disco facets, background lights).
9. color_wash: soft, slow ambient glow breathing from a real light source or colorful background zone at (x, y).

Design rules:
- Camera: ALWAYS use camera.mode "static" with camera.intensity 0. Never choose slow_drift, gentle_drift, slow_push, gentle_sway, bass_breathe, or club_pulse.
- Be specific and accurate with coordinates! Look carefully at where each element sits in the image.
- All flyer text, logos, dates, venue names, prices, faces, and hands must stay crisp, sharp, undistorted, and fully legible. Never place heavy particles, smoke, or glow over people's faces, hands, or title/date/venue/price text; keep atmospheric effects in open background or decorative zones, or at low intensity.
- Include at least one atmospheric or lighting effect (rising_elements, falling_elements, star_glints, color_wash, radial_rays, or neon_flicker) when the artwork has any background, light, or weather mood.
- Sample palette hex colors directly from the flyer's real dominant, secondary, accent, and glow colors.
- Choose 3 to 5 complementary effects that make THIS flyer feel alive and unique to its artwork.`

/** Locked static tripod camera: newly planned flyers never drift, push, sway, or pulse as a whole. */
export const LOCKED_CAMERA_MODE = 'static'
export function lockCamera(plan) {
  if (!plan || typeof plan !== 'object') return plan
  return { ...plan, camera: { ...(plan.camera || {}), mode: LOCKED_CAMERA_MODE, intensity: 0 } }
}

// Per-user rate limit: 10 plans / 10 minutes, 40 / day (in-memory per serverless instance).
const RECENT = new Map()
const SHORT_WIN = 10 * 60 * 1000
const SHORT_MAX = 10
const DAY_WIN = 24 * 60 * 60 * 1000
const DAY_MAX = 40

export function checkMotionLimit(userId, now = Date.now()) {
  const key = String(userId || '')
  const prev = (RECENT.get(key) || []).filter(t => now - t < DAY_WIN)
  const shortN = prev.filter(t => now - t < SHORT_WIN).length
  if (shortN >= SHORT_MAX) return { ok: false, message: 'Too many animation requests. Wait a few minutes and try again.' }
  if (prev.length >= DAY_MAX) return { ok: false, message: 'Daily animation limit reached. Try again tomorrow.' }
  prev.push(now)
  RECENT.set(key, prev)
  return { ok: true }
}

export function validateMotionInput(body) {
  if (!body || typeof body !== 'object') return { ok: false, error: 'JSON body required' }
  const dataUrl = typeof body.image_data_url === 'string' ? body.image_data_url.trim() : ''
  const imageUrl = typeof body.image_url === 'string' ? body.image_url.trim() : ''
  if (!dataUrl && !imageUrl) return { ok: false, error: 'image_data_url or image_url is required' }
  if (dataUrl) {
    if (!/^data:image\/(jpeg|jpg|png|webp|gif);base64,/i.test(dataUrl)) return { ok: false, error: 'image_data_url must be a base64 image data URL' }
    if (dataUrl.length > MAX_DATA_URL_LEN) return { ok: false, error: 'Image is too large' }
  }
  if (imageUrl && !/^https:\/\//i.test(imageUrl)) return { ok: false, error: 'image_url must be https' }
  const ev = body.event && typeof body.event === 'object' ? {
    title: typeof body.event.title === 'string' ? body.event.title.slice(0, 120) : '',
    venue: typeof body.event.venue === 'string' ? body.event.venue.slice(0, 120) : '',
    category: typeof body.event.category === 'string' ? body.event.category.slice(0, 60) : '',
  } : null
  return { ok: true, image: dataUrl || imageUrl, event: ev }
}

export function buildUserPrompt(eventContext) {
  let text = 'Inspect this event flyer carefully and design a custom, artwork-specific 6-second seamless motion plan JSON for a locked static tripod shot: keep the camera and the flyer itself still, and bring it to life with subtle cinematic atmospheric and lighting motion that fits the artwork, while all text, logos, dates, venue names, prices, faces, and hands stay crisp, sharp, and undistorted. Set camera.mode to static. Anchor your chosen effects accurately to their normalized (0..1) coordinates.'
  if (eventContext) {
    const bits = []
    if (eventContext.title) bits.push('Title: ' + eventContext.title)
    if (eventContext.category) bits.push('Category: ' + eventContext.category)
    if (eventContext.venue) bits.push('Venue: ' + eventContext.venue)
    if (bits.length) text += '\n\nEvent context: ' + bits.join(' | ')
  }
  return text
}

export async function planMotion({ image, event = null }, { key, model = DEFAULT_MODEL, fetchImpl = fetch } = {}) {
  if (!key) throw new Error('XAI_API_KEY not configured')
  const payload = {
    model: model || DEFAULT_MODEL,
    temperature: 0,
    response_format: {
      type: 'json_schema',
      json_schema: { name: 'flyer_motion_plan', strict: true, schema: MOTION_SCHEMA },
    },
    messages: [
      { role: 'system', content: SYSTEM_PROMPT },
      {
        role: 'user',
        content: [
          { type: 'image_url', image_url: { url: image, detail: 'high' } },
          { type: 'text', text: buildUserPrompt(event) },
        ],
      },
    ],
  }
  const res = await fetchImpl(XAI_URL, {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'content-type': 'application/json' },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  })
  const text = await res.text()
  if (!res.ok) throw new Error(`Grok vision failed (${res.status})`)
  let parsed
  try {
    const outer = JSON.parse(text)
    const content = outer?.choices?.[0]?.message?.content
    parsed = typeof content === 'string' ? JSON.parse(content) : content
  } catch {
    throw new Error('Could not parse motion plan JSON')
  }
  const v = validateMotionPlan(parsed)
  if (!v.ok) throw new Error(`Invalid motion plan: ${v.error}`)
  return { motion_plan: lockCamera(v.plan), model: model || DEFAULT_MODEL }
}
