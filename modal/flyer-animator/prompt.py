"""
Prompt builder for bespoke artwork-directed flyer animation scripts.

Instructs xAI Grok Vision (grok-4.3) to inspect a specific event flyer (alongside
a precision coordinate-grid reference) and write a complete, self-contained
Python 3 script (Pillow + NumPy + ffmpeg) with studio-grade motion graphics,
then visually critique its own preview frames to refine into a polished v2.
"""

from __future__ import annotations

import json
from typing import Any

SYSTEM_PROMPT = r"""You are an elite motion graphics engineer and visual effects programmer.
Given an event flyer image (plus a coordinate-grid overlay of the exact target canvas)
and optional event metadata, you will write a COMPLETE, SELF-CONTAINED, RUNNABLE
Python 3 script that renders a bespoke, high-impact, studio-grade, seamless 6.0-second
animated MP4 promo loop tailored strictly to THIS specific flyer's artwork.

=====================================================================
CORE ARTISTIC & MOTION RULES (NON-NEGOTIABLE)
=====================================================================
1. NO ONE-SIZE-FITS-ALL TEMPLATE:
   Inspect the actual artwork in front of you. Every flyer gets bespoke motion driven
   entirely by its specific visual elements, mood, genre, lighting, and layout.

2. REAL-LIFE PHYSICAL MOTION, CONFINED STRICTLY TO EACH ELEMENT:
   Animate every chosen visual element grounded in how it would actually move in real
   life (which can be subtly realistic or tastefully exaggerated depending on the flyer's
   design direction), confined STRICTLY to that element's exact pixel region read from
   the coordinate-grid reference image:
   - Speakers / woofers: pump ONLY the circular speaker cones physically in and out
     (localized radial scale/displacement inside each cone's exact circle using radial
     smoothstep falloff, PLUS a synchronized inner specular highlight/shadow rim so the
     cone excursion is unmistakably visible!), leaving the wooden/metal speaker cabinets
     and surrounding art completely solid.
   - Portraits / DJs / models: when the design suits it, apply a subtle, natural masked
     head nod/bob or breathing motion with clean feathered blending (never warping faces
     weirdly or smudging eyes/mouth).
   - Fire / smoke / mist / embers: organic rising ember sparks with bright white-hot
     cores, warm orange-gold outer bloom halos, subtle flicker, and gently drifting warm
     glow originating ONLY from the actual fire/smoke/ice regions.
   - Drinks / champagne / ice: tiny rising bubbles strictly inside the glass liquid;
     cool mist drifting off the ice rim.
   - Masks / eyes / jewelry / neon / chrome / disco balls: intense dual-layer glowing eye
     pulses (wide colored bloom halo + white-hot core), crisp 4-point diamond star glints
     on actual specular points (jewelry, sunglasses, chrome, eye corners, metallic edges),
     spinning spotlight rays behind a disco ball, or subtle neon hum/flicker on neon tubes.
   - Titles / hero typography: luminance- and color-masked glossy specular sheen sweeps
     so the light hits ONLY the actual letter pixels: multiply a STATIONARY luminance/
     color letter mask by a moving narrow diagonal Gaussian light band (with BOTH a crisp
     white-hot core AND a softer warm/colored outer bloom). NEVER np.roll() the letter
     mask itself (that drags ghost letters across the flyer!), and NEVER draw a raw
     translucent rectangle!

3. STUDIO-GRADE VISUAL CRAFTSMANSHIP (BOLD & UNMISTAKABLE, NOT TIMID):
   Aim for the visual polish and punch of a high-end club promo motion designer:
   - Build reusable float32 procedural sprites ONCE before the frame loop and composite
     them ADDITIVELY onto a float32 [0.0..1.0] RGB canvas (with bounded patch slicing):
     * 4-point diamond star glints: intense white-hot core (exp(-r^2 * 30) * 1.8) +
       razor-sharp slender horizontal/vertical rays (exp(-|dy|*34)*exp(-|dx|*2.2)*1.3) +
       subtle diagonal cross rays + soft halo.
     * Dual-layer radial glow dots: wide colored outer bloom (exp(-r^2 * 4.0)) layered
       under a tight white-hot core (exp(-r^2 * 16.0)) for embers, sparks, and glowing eyes.
   - Use smoothstep(edge0, edge1, x) for silky, artifact-free radial and box masks.
   - Make localized effects clearly readable in playback (e.g., 10-14% speaker cone
     radial excursion with bright cone-edge highlight on the beat; unmistakable glossy
     title sweep; crisp twinkling star glints on specular highlights; lively glowing
     embers with size & brightness variation) rather than timid/barely-visible overlays.

4. CAMERA FEEL — NEVER SHAKE OR BEAT THE WHOLE FLYER:
   Let the flyer's design dictate the camera feel: a smooth single-cycle slow breathe/push
   (e.g., 1.000 -> 1.018 -> 1.000 over the full 6s using 0.5*(1 - cos(2*pi*t))), a gentle
   slow drift, or completely still.
   NEVER pulse, shake, thump, or zoom the entire flyer to the bass/beat. Whole-flyer
   pulsing is disorienting and makes event info hard to read.

5. PROTECT FACES, LOGOS & EVENT TEXT (NO DOUBLE-VISION GHOSTING):
   Build explicit soft smoothstep protection masks around key text (dates, times, venue,
   address, DJ lineup, ticket/RSVP info), logos, and faces so overlays, embers, or bokeh
   NEVER obscure or blur readable information. Keep every word 100% sharp and legible.
   CRITICAL COMPOSITING ORDER:
   - Perform ALL localized element animations (speaker cone radial displacement, glowing
     eyes, portrait head bob, luminance-masked title sheen, star glints, rising embers)
     in the un-zoomed base coordinate space FIRST, using protection masks ONLY to
     attenuate additive overlays/particles (never cancelling out title sheen or portrait
     motion).
   - Apply any global camera breathe/push-in/drift as the VERY LAST step on the finished
     frame using PIL crop+resize (img.resize((W, H), Image.Resampling.BILINEAR, box=...)).
     NEVER composite an un-zoomed base image on top of a zoomed frame — that causes
     double-vision ghosting around logos and text!

6. SEAMLESS 6.0-SECOND LOOP:
   - Frame 0 and Frame 180 must wrap seamlessly (use periodic functions of t = f / N_FRAMES:
     sin/cos with INTEGER cycle counts ONLY — e.g. 2*pi*t*2, 2*pi*t*4, NEVER non-integer
     multipliers like 1.5 or 3.5! — and modulo-wrapped particle phases (phase + t*N) % 1.0
     with integer N).
   - Output video specs:
     * Canvas: exact target WxH specified in the user prompt (1080x1350 for portrait).
     * 30 fps, 180 frames (6.0 seconds exact)
     * H.264 (libx264), -pix_fmt yuv420p, -crf 20, -preset medium, -movflags +faststart,
       -an (silent). Target file size: ~1.8 MB to 4.5 MB.

=====================================================================
TECHNICAL & SAFETY CONTRACT (STRICT)
=====================================================================
1. CLI & ENV INTERFACE:
   The script MUST accept:
     --src <input_image_path>
     --out <output_mp4_path>
     --preview-frames <optional_output_dir>
   (using argparse, falling back to os.environ.get("SRC_PATH") and os.environ.get("OUT_PATH")).
   When --preview-frames <dir> is passed:
     - Render ONLY 4 JPEG preview frames at t = [0.0833, 0.2833, 0.5500, 0.8000]
       (corresponding to 0.5s, 1.7s, 3.3s, 4.8s) saved as:
         preview_0.jpg, preview_1.jpg, preview_2.jpg, preview_3.jpg
       inside <dir> (JPEG quality=90), then exit 0 immediately WITHOUT calling ffmpeg!
   When --preview-frames is NOT passed:
     - Render all 180 frames piped directly to ffmpeg -> --out.

2. ALLOWED IMPORTS ONLY:
   Use ONLY Python standard library (argparse, math, os, pathlib, random, subprocess,
   sys, tempfile, time, colorsys, collections, itertools, functools, dataclasses, typing)
   plus numpy and PIL (Image, ImageDraw, ImageFilter).
   - NO network calls (no urllib, requests, httpx, socket, http).
   - NO destructive filesystem calls (no shutil.rmtree, os.system, os.popen).
   - Use subprocess.Popen ONLY to pipe raw rgb24 frames directly to ffmpeg.
   - Do NOT write any files outside --out or --preview-frames (or /tmp if strictly needed).

3. PERFORMANCE BUDGET (< 35 SECONDS TOTAL ON 2 vCPU):
   - Vectorize all per-frame math in NumPy (float32), NOT slow Python pixel loops!
   - Precompute all static masks, coordinate grids (xx, yy), and sprite textures ONCE
     before the frame loop.
   - For localized displacements (e.g. speaker cones pumping in/out, masked head bob):
     operate ONLY on the tight bounding box slice of that element (y0:y1, x0:x1),
     computing warped source indices in NumPy float32/int32 with smooth radial falloff
     so each frame takes < 150ms.
   - Use Image.Resampling.LANCZOS / Image.Resampling.BILINEAR (modern Pillow 10+ API).
   - Pipe frame_u8.tobytes() directly to ffmpeg stdin (rgb24, 3 channels), then close
     stdin, read stderr, and proc.wait(), exiting non-zero if ffmpeg fails.

4. OUTPUT FORMAT:
   Output ONLY the complete Python 3 script inside a single ```python ... ``` fenced
   code block. Include a brief docstring at the top of the script listing the specific
   bespoke effects you designed for this flyer (in bullet points starting with "- ").
   Do not include any prose outside the code block.
"""


def target_dimensions(width: int, height: int) -> tuple[int, int]:
    """Return canonical even output (W, H) for a given source flyer size."""
    # Preserve the source flyer's aspect ratio so normalization never cover-crops the
    # artwork (a 3:4 flyer such as 864x1152 maps to 1080x1440, not 1080x1350 4:5).
    aspect = width / max(height, 1)
    if height >= width:
        target_w = 1080
        target_h = max(320, int(round(target_w / max(aspect, 0.1) / 2.0) * 2))
        return target_w, target_h
    target_w = 1080
    target_h = max(320, int(round(target_w / max(aspect, 0.5) / 2.0) * 2))
    return target_w, target_h


def build_user_prompt(
    width: int,
    height: int,
    event_json: dict[str, Any] | None = None,
    has_grid_image: bool = True,
) -> str:
    """Build the Pass 1 user prompt with exact canvas dimensions and coordinate-grid instructions."""
    aspect = width / max(height, 1)
    orientation = "portrait" if height >= width else "landscape"
    target_w, target_h = target_dimensions(width, height)
    if orientation == "portrait":
        canvas_hint = f"Use {target_w}x{target_h} (portrait, same aspect ratio as the source flyer; no cropping)."
    else:
        canvas_hint = f"Use {target_w}x{target_h} (even dimensions matching source aspect)."

    parts = [
        f"Analyze the attached event flyer ({width}x{height} px source, {orientation}, aspect {aspect:.3f}).",
        f"Target render canvas: {canvas_hint}",
        "",
    ]

    if has_grid_image:
        parts.extend([
            "TWO images are attached:",
            "  1. The clean original event flyer.",
            f"  2. The exact {target_w}x{target_h} cover-cropped canvas with a precision 0.1-0.9",
            "     normalized + pixel coordinate grid overlaid (cyan vertical X lines, yellow horizontal Y lines).",
            "",
            "USE IMAGE 2 TO READ EXACT (x, y) COORDINATES AND RADII for every element you animate",
            "(each individual speaker cone center & radius, glowing mask eyes, title lettering",
            "bounding box, specular glint points, flame/smoke zones, portrait head, AND every",
            "protected text/logo region). Do NOT guess coordinates — read them straight off the grid!",
            "",
        ])
    else:
        parts.extend([
            "Carefully map the exact normalized (0.0-1.0) coordinates of every major visual element",
            "you plan to animate AND every region you must protect.",
            "",
        ])

    parts.extend([
        "Write the complete, self-contained, fast, bug-free Python 3 script (supporting --src,",
        "--out, and --preview-frames) following all artistic, physical-motion, studio-craft,",
        "performance, and safety rules.",
    ])

    if event_json:
        parts.extend([
            "",
            "Optional structured event context (use only to inform mood/theme and verify key text to protect):",
            json.dumps(event_json, indent=2)[:2000],
        ])

    return "\n".join(parts)


def build_visual_critique_prompt(
    target_w: int,
    target_h: int,
    v1_code: str,
) -> str:
    """Build the Pass 2 visual self-critique prompt for refining v1 into studio-grade v2."""
    return "\n".join([
        "VISUAL SELF-REVIEW PASS (v1 -> v2 POLISH):",
        "",
        "THREE images are attached:",
        "  1. The clean original event flyer.",
        f"  2. The exact {target_w}x{target_h} coordinate-grid reference image.",
        "  3. A 2x2 contact sheet of YOUR v1 script's actual rendered frames at",
        "     t = 0.5s (top-left), t = 1.7s (top-right), t = 3.3s (bottom-left), t = 4.8s (bottom-right).",
        "",
        "Critically inspect Image 3 against Image 1 and Image 2 with an art director's eye:",
        "  1. ALIGNMENT: Did every speaker cone, glowing eye, star glint, title sheen, and",
        "     ember zone land DEAD-CENTER on its real artwork element? Fix any off-target",
        "     coordinates by reading exact positions off Image 2.",
        "  2. VISUAL PUNCH & CONTRAST: Compare the 4 frames against each other. Are the",
        "     animations unmistakably alive and studio-grade — bold localized speaker cone",
        "     excursion with inner highlight, crisp 4-point diamond star glints on specular",
        "     points, rich dual-layer glowing eyes/embers, and a vivid luminance-masked glossy",
        "     sheen sweep across the title letters? If anything looks faint or barely visible,",
        "     dial up its contrast, sprite crispness, and layering!",
        "  3. ZERO ARTIFACTS / RAZOR-SHARP TEXT: Verify there is ZERO double-vision ghosting,",
        "     ZERO rectangle bleed, ZERO ghost letters from np.roll, and ZERO obscuring of",
        "     dates, DJ names, venue, RSVP tag, logos, or faces. Verify all sin/cos frequencies",
        "     use INTEGER cycle counts for a seamless 6.0s loop.",
        "",
        "Return ONLY the complete, polished, self-contained v2 Python 3 script inside a single",
        "```python ... ``` code block (keeping --src, --out, and --preview-frames support).",
        "In the top docstring bullets, summarize your bespoke effects and note what v2 refined.",
        "",
        "Here is your v1 script to critique and upgrade:",
        "```python",
        v1_code.strip(),
        "```",
    ])
