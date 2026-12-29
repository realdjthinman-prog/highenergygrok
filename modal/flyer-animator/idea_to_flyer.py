#!/usr/bin/env python3
"""
Idea -> Art Direction -> Integrated Flyer -> Word-by-Word & Taste QA -> 1-Tap Animate.

Pipeline:
  1. Art Director pass (grok-4.3): invents a fresh, eccentric, one-off visual concept
     driven by genre, season, venue, and audience in a distinct visual medium, with
     natively integrated typography and 2-3 physically grounded motion hooks.
  2. Full integrated flyer generation (grok-imagine-image-2.0): generates a complete
     portrait flyer with all supplied event text lettered natively as part of the design.
  3. Word-by-word & taste QA (grok-4.3 Vision): transcribes every visible word against
     supplied event facts, rejects misspellings, invented details/prices, or AI-generic
     looks, and retries up to max_image_attempts (default 3), keeping the best candidate.
  4. 1-Tap Animate: animates the static flyer as a 6-second 720p Pro AI clip
     (grok-imagine-video via Stage 1 + calibrated gate, falling back to Stage 2 Python
     agent only if Stage 1 fails), feeding the art director's motion hooks into the prompt.
"""

from __future__ import annotations

import argparse
import base64
import json
import os
import subprocess
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any, Callable

import ai_video
import generate_and_render as gar

XAI_IMAGES_URL = "https://api.x.ai/v1/images/generations"
DEFAULT_IMAGE_MODEL = "grok-imagine-image-2.0"
DEFAULT_VISION_MODEL = "grok-4.3"
DEFAULT_ASPECT_RATIO = "3:4"
DEFAULT_IMAGE_RESOLUTION = "1k"
DEFAULT_IMAGE_QUALITY = "medium"

# Published fallback USD per image if API omits usage.cost_in_usd_ticks
IMAGE_PRICE_USD: dict[tuple[str, str, str], float] = {
    ("grok-imagine-image-2.0", "1k", "low"): 0.04,
    ("grok-imagine-image-2.0", "1.5k", "low"): 0.05,
    ("grok-imagine-image-2.0", "2k", "low"): 0.06,
    ("grok-imagine-image-2.0", "1k", "medium"): 0.06,
    ("grok-imagine-image-2.0", "1.5k", "medium"): 0.07,
    ("grok-imagine-image-2.0", "2k", "medium"): 0.08,
    ("grok-imagine-image", "1k", "low"): 0.02,
    ("grok-imagine-image", "1k", "medium"): 0.02,
    ("grok-imagine-image", "2k", "medium"): 0.04,
}


def estimate_image_cost_usd(
    model: str,
    resolution: str,
    quality: str,
    resp_data: dict[str, Any] | None = None,
) -> tuple[float, int | None]:
    """Return (usd, ticks_or_none) for an xAI image generation call."""
    if resp_data:
        usage = resp_data.get("usage") or {}
        ticks = usage.get("cost_in_usd_ticks")
        if ticks is None:
            ticks = resp_data.get("cost_in_usd_ticks")
        if isinstance(ticks, (int, float)) and ticks >= 0:
            return float(ticks) / 1e10, int(ticks)
    rate = IMAGE_PRICE_USD.get((model, resolution.lower(), quality.lower()), 0.06)
    return round(rate, 6), None


def build_supplied_facts_lines(event_details: dict[str, Any]) -> list[str]:
    """Extract the exact list of supplied text facts allowed to be printed on the flyer."""
    facts: list[str] = []
    if event_details.get("title"):
        facts.append(f"Title: {event_details['title']}")
    if event_details.get("date"):
        facts.append(f"Date: {event_details['date']}")
    if event_details.get("time"):
        facts.append(f"Time: {event_details['time']}")
    if event_details.get("venue"):
        facts.append(f"Venue: {event_details['venue']}")
    if event_details.get("address"):
        facts.append(f"Address: {event_details['address']}")
    lineup = event_details.get("lineup")
    if isinstance(lineup, list) and lineup:
        facts.append("Lineup: " + ", ".join(str(x).strip() for x in lineup if str(x).strip()))
    elif isinstance(lineup, str) and lineup.strip():
        facts.append(f"Lineup: {lineup.strip()}")
    if event_details.get("admission"):
        facts.append(f"Admission/Offer: {event_details['admission']}")
    if event_details.get("price"):
        facts.append(f"Price: {event_details['price']}")
    return facts


ART_DIRECTOR_SYSTEM_PROMPT = """You are an award-winning nightlife creative director and graphic designer
creating a one-off, promoter-grade event flyer concept from scratch.

NON-NEGOTIABLE DESIGN RULES:
1. GENRE IS THE ENGINE OF THE DESIGN: The event's music genres must visibly drive the color
   palette, imagery, energy, graphics, and lettering. A viewer should be able to FEEL what music
   plays that night before reading anything.
   - Afrobeats: warm sun-drenched saturated color (sunset orange, hot gold, magenta, emerald,
     teal, palm green), Lagos / Accra / pan-African nightlife energy, ankara, kente and adire
     wax-print patterns, beads, cowries, gold jewelry, afros and braids, vibrant dressed-up
     dancers mid-groove, sound-system and speaker culture, palm fronds, bold graphic shapes.
   - Dancehall: Jamaican dancehall party energy — bold green / gold / black / red accents,
     speaker stacks and bass bins, dance-floor heat, flags and color blocking, graffiti,
     spray-paint, halftone and screen-print street-poster craft, chrome and glossy highlights,
     confident stylish party people.
   - Combine the event's genres into ONE cohesive, high-energy party world. Use genre cues as
     visual inspiration; do NOT print genre names as text unless they are literally in the title.
   - Season, venue, and audience refine the styling (e.g., a January night can add glamorous
     winter-luxe fashion) but must NEVER pull the design away from the genre.
2. CUSTOM STYLIZED TITLE TREATMENT (MANDATORY): The event title is the hero graphic. Design it as
   custom display lettering that belongs to the concept: expressive or modified letterforms,
   layered fills (patterns, prints, gradients, textures inside the letters), thick contrasting
   outlines, dimensional extrusion / drop shadow / bevel, mixed scales or stacked words, tilted
   or arched baselines, glows or highlights. The lettering style must come from the genres.
   NEVER use plain, unstyled type (plain serif, plain sans, plain gold text) for the title.
   Keep every letter clearly legible and spelled exactly.
3. CLUB / PARTY FLYER ENERGY: The result must belong with current nightlife, club, and party
   flyers in energy and graphic design — bold hierarchy, punchy saturated color, layered
   graphics, confident composition — while remaining an original design, not a copy of any
   existing flyer.
4. FORBIDDEN LOOKS: No western, cowboy, saloon, or vintage frontier styling; no sepia or
   washed-out brown movie-poster grading; no brass/metal plaques with rivets, engraved signs,
   carved wooden signs, parchment, or rubber-stamp "wanted poster" devices. No quiet editorial
   portrait or film-poster mood that drains the party energy.
5. ORIGINAL & ECCENTRIC EVERY TIME: Invent a bold, memorable, one-off concept. NEVER fall back to
   generic stock nightlife tropes, glossy glitter 3D club templates, or one cartoonish default.
6. DISTINCT VISUAL MEDIUM: Commit to one specific visual medium that suits party-flyer graphics
   (for example: high-energy studio photography composited with bold graphic type and patterns,
   screen-print / risograph poster collage, glossy 3D-rendered lettering with photographed
   subjects, vibrant painterly illustration, retro print halftone graphics). Avoid an
   AI-generated plastic look.
7. DRESS UP & SOCIALIZE: Real expressive, fashion-forward people, faces and eye contact welcome
   (NEVER ban faces or default to silhouettes). Show the dressed-up, social, dancing energy of
   the crowd.
8. THEME NOT LABELS: Use genres, season, venue, and audience to drive theme and color — NEVER
   print genres, season, or audience as text unless literally part of the event title.
9. NATIVELY INTEGRATED TYPOGRAPHY: Design ALL event text (date, time, lineup, venue, address,
   admission) as styled graphic elements that match the title treatment (outlined, layered,
   colored, shaped badges, banners, ribbons, tags) — never plain plaques or engraved signs.
   NEVER darken the bottom 30% to paste a plain footer bar. Keep safe margins so no text touches
   or gets cut at the edges.
10. STRICT FACT LOCK: Print ONLY the event details explicitly supplied. NEVER invent ticket prices,
    cover charges, drink specials, URLs, hashtags, sponsors, or the word "Free" unless the supplied
    details explicitly say so.
11. BORN READY TO ANIMATE: Include 2-3 specific, physically-grounded motion hooks for elements that
    would actually move in real life (e.g., speaker cones pumping, dancers swaying, smoke or haze
    drifting, light beams sweeping, fabric and jewelry moving) — confined strictly to those
    elements, with zero whole-flyer shaking or warping.

Return ONLY valid JSON with these exact keys:
{
  "concept_title": "Short evocative name for this one-off direction",
  "visual_medium": "Specific photographic/print/art medium",
  "concept_summary": "2-4 plain-English sentences describing the subject, styling, setting, and vibe",
  "color_palette": ["3-5 specific colors/tones"],
  "wardrobe_and_social_hook": "How the visual encourages people to dress up and socialize",
  "genre_influence": "Specifically how the event's genres shape the palette, imagery, energy, graphics, and lettering",
  "title_treatment": "Exact custom stylized title lettering: letterform style, fills/patterns/textures, outlines, depth/shadow, colors, stacking/angle",
  "typography_layout": "How title, date, time, lineup, venue, address, and admission (if any) are natively integrated into the composition as styled graphic elements",
  "motion_hooks": ["Hook 1 grounded in real physics", "Hook 2", "Hook 3"],
  "image_prompt": "A complete, richly art-directed prompt for portrait 3:4 flyer generation. Must specify the exact custom stylized title treatment in detail, the genre-driven palette and imagery, the exact verbatim text strings to render on the flyer (in quotes), their exact typographic placement and material finish, the camera/lens/print texture, wardrobe, lighting, and an explicit instruction to avoid generic AI gloss and avoid inventing any unrequested text."
}"""


def generate_art_direction(
    event_details: dict[str, Any],
    *,
    vision_model: str = DEFAULT_VISION_MODEL,
    chat_fn: Callable[..., dict[str, Any]] | None = None,
) -> tuple[dict[str, Any], dict[str, Any]]:
    """Run Step 1: Art Director pass with grok-4.3 to invent a one-off flyer concept."""
    fn = chat_fn or gar.call_xai_chat
    facts_lines = build_supplied_facts_lines(event_details)

    context_bits: list[str] = []
    for k in ("idea", "genres", "season", "audience", "vibe", "avoid_notes"):
        val = event_details.get(k)
        if val:
            context_bits.append(f"{k}: {val}")

    user_msg = (
        "Design a completely original, eccentric, promoter-grade portrait event flyer concept.\n\n"
        "EXACT SUPPLIED EVENT TEXT (every one of these must appear verbatim on the flyer, "
        "and NOTHING else may be invented):\n"
        + "\n".join(f"- {line}" for line in facts_lines)
        + "\n\nCREATIVE CONTEXT (use to drive mood, styling, color palette, and medium — "
        "do NOT print these as text labels on the flyer):\n"
        + ("\n".join(f"- {c}" for c in context_bits) if context_bits else "- Nightlife / upscale social crowd")
        + "\n\nRemember: the genres above must visibly shape the palette, imagery, energy and "
        "lettering. The title MUST be custom stylized display lettering (never plain type). "
        "This must look like a bold, high-energy club/party flyer for these genres — NOT a western, "
        "saloon, sepia movie poster, and NO plaques, rivets, engraved or wooden signs. "
        "NO darkened bottom 30% footer bar, NO generic glitter 3D club template, "
        "NO silhouette-only ban, NO invented prices or 'Free' unless listed above. "
        "Return strict JSON only."
    )

    messages = [
        {"role": "system", "content": ART_DIRECTOR_SYSTEM_PROMPT},
        {"role": "user", "content": user_msg},
    ]
    resp = fn(messages, model=vision_model)
    usage = resp.get("usage") or {}
    raw_content = resp["choices"][0]["message"]["content"] or ""
    art_dir = ai_video._extract_json_object(raw_content)

    # Normalize motion_hooks to a clean list of strings
    hooks = art_dir.get("motion_hooks") or []
    if isinstance(hooks, str):
        hooks = [hooks]
    art_dir["motion_hooks"] = [str(h).strip() for h in hooks if str(h).strip()]
    if not art_dir.get("image_prompt"):
        raise ValueError("Art director response missing required 'image_prompt' field")

    # Make sure the custom title treatment and genre influence reach the image model even if the
    # art director left them out of image_prompt.
    extra: list[str] = []
    tt = str(art_dir.get("title_treatment") or "").strip()
    gi = str(art_dir.get("genre_influence") or "").strip()
    if tt and tt.lower()[:40] not in str(art_dir["image_prompt"]).lower():
        extra.append(f"CUSTOM STYLIZED TITLE TREATMENT: {tt}")
    if gi:
        extra.append(f"GENRE INFLUENCE: {gi}")
    extra.append(
        "The title must be custom stylized display lettering (patterned/textured fills, bold "
        "outlines, dimensional depth), never plain type. High-energy club/party flyer look for the "
        "event's genres. No western/saloon/sepia movie-poster look; no plaques, rivets or engraved signs."
    )
    art_dir["image_prompt"] = str(art_dir["image_prompt"]).rstrip() + "\n" + "\n".join(extra)

    return art_dir, usage


def call_xai_image_generation(
    prompt: str,
    *,
    model: str = DEFAULT_IMAGE_MODEL,
    aspect_ratio: str = DEFAULT_ASPECT_RATIO,
    resolution: str = DEFAULT_IMAGE_RESOLUTION,
    quality: str = DEFAULT_IMAGE_QUALITY,
    api_key: str | None = None,
    timeout: int = 120,
) -> dict[str, Any]:
    """Call POST /v1/images/generations on xAI (never logs api_key)."""
    key = api_key or os.environ.get("XAI_API_KEY", "")
    if not key:
        raise RuntimeError("XAI_API_KEY environment variable is not set")

    payload: dict[str, Any] = {
        "model": model,
        "prompt": prompt,
        "aspect_ratio": aspect_ratio,
        "resolution": resolution,
        "response_format": "b64_json",
    }
    if model == "grok-imagine-image-2.0" and quality:
        payload["quality"] = quality

    data = json.dumps(payload).encode("utf-8")
    req = urllib.request.Request(
        XAI_IMAGES_URL,
        data=data,
        method="POST",
        headers={
            "Content-Type": "application/json",
            "Authorization": f"Bearer {key}",
            "User-Agent": "HEE-Flyer-Designer/1.0",
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        err_body = exc.read().decode("utf-8", errors="replace")[:500]
        raise RuntimeError(f"xAI Image API HTTP {exc.code}: {err_body}") from None


def save_generated_image(resp_data: dict[str, Any], dest_path: Path) -> Path:
    """Decode b64_json or download url from xAI image response and save to dest_path."""
    items = resp_data.get("data") or []
    if not items:
        raise RuntimeError(f"xAI Image API returned no image data: {str(resp_data)[:300]}")
    item = items[0]
    dest_path.parent.mkdir(parents=True, exist_ok=True)
    b64 = item.get("b64_json")
    if b64:
        dest_path.write_bytes(base64.b64decode(b64))
        return dest_path
    url = item.get("url")
    if url:
        req = urllib.request.Request(url, headers={"User-Agent": "HEE-Flyer-Designer/1.0"})
        with urllib.request.urlopen(req, timeout=60) as r:
            dest_path.write_bytes(r.read())
        return dest_path
    raise RuntimeError("xAI Image API item contained neither b64_json nor url")


def qa_flyer_image(
    image_path: Path,
    event_details: dict[str, Any],
    art_direction: dict[str, Any],
    *,
    vision_model: str = DEFAULT_VISION_MODEL,
    chat_fn: Callable[..., dict[str, Any]] | None = None,
) -> tuple[dict[str, Any], dict[str, Any]]:
    """Run Step 3: Word-by-word spelling, fact-lock, and promoter-grade taste QA with grok-4.3."""
    fn = chat_fn or gar.call_xai_chat
    data_uri, w, h = gar._image_to_data_uri(image_path)
    facts_lines = build_supplied_facts_lines(event_details)

    has_admission = bool(event_details.get("admission") or event_details.get("price"))
    free_rule = (
        "Admission/offer was explicitly supplied above — verify it is spelled accurately."
        if has_admission
        else "NO admission/price was supplied — flag ANY price, cover charge, or the word 'FREE' as an invented detail!"
    )

    rubric = (
        "You are an uncompromising executive art director and proofreader performing QA on a "
        f"generated event flyer ({w}x{h}).\n\n"
        "SUPPLIED EVENT DETAILS (source of truth):\n"
        + "\n".join(f"- {line}" for line in facts_lines)
        + f"\n\nADMISSION RULE: {free_rule}\n"
        f"INTENDED MEDIUM: {art_direction.get('visual_medium', 'editorial')}\n"
        f"EVENT GENRES (should visibly drive the design, but must not be printed as extra text): "
        f"{event_details.get('genres') or 'not supplied'}\n"
        f"INTENDED TITLE TREATMENT: {art_direction.get('title_treatment', 'custom stylized display lettering')}\n\n"
        "Inspect the flyer image carefully, letter by letter, and return ONLY valid JSON:\n"
        "{\n"
        '  "extracted_text": ["every visible line/block of text printed on the flyer verbatim"],\n'
        '  "spelling_pass": bool,\n'
        '  "missing_details": ["any supplied detail missing from the flyer"],\n'
        '  "misspellings": ["exact typo found -> expected spelling"],\n'
        '  "facts_only_pass": bool,\n'
        '  "invented_details": ["any unrequested text, invented price, unrequested Free, or gibberish found"],\n'
        '  "taste_pass": bool,\n'
        '  "title_stylized": bool,\n'
        '  "title_treatment_seen": "describe the title lettering actually seen (letterforms, fills, outlines, depth, colors)",\n'
        '  "genre_fit": bool,\n'
        '  "genre_cues_seen": ["visual genre cues actually seen, e.g. colors, patterns, speakers, styling"],\n'
        '  "unrelated_style": "none, or name the unrelated look seen (e.g. western movie poster, saloon, plaques)",\n'
        '  "ai_look_detected": bool,\n'
        '  "taste_notes": "honest 1-2 sentence critique of visual craft, typography integration, and dress-up/social appeal",\n'
        '  "score": int,\n'
        '  "pass": bool,\n'
        '  "retry_guidance": "if pass=false, concrete targeted instructions to fix every defect; empty string if pass=true"\n'
        "}\n\n"
        "Rules for booleans:\n"
        "- spelling_pass: true ONLY if every supplied detail appears and is spelled accurately (minor date/time punctuation stylization like JAN 7 or 9PM-2AM is fine, but any misspelled name/venue/address or garbled letter = false).\n"
        "- facts_only_pass: true ONLY if NO invented prices, NO unrequested 'Free', NO invented URLs/sponsors/gibberish, and NO unrequested printed genre/season labels.\n"
        "- taste_pass: true ONLY if it looks like an authentic, bold, high-energy club/party flyer with cohesive integrated typography (NOT generic plastic AI gloss, NOT a stock photo with a darkened bottom footer bar, NO deformed faces/hands).\n"
        "- title_stylized: true ONLY if the event title is custom stylized display lettering that is part of the design (expressive letterforms, patterned/textured/gradient fills, bold outlines, dimensional depth/shadow, layered colors). Plain serif, plain sans, or plain single-color gold text = false.\n"
        "- genre_fit: true ONLY if the palette, imagery, energy, graphics and lettering clearly draw from the event's genres and feel like a party for that music. A design that could be for any unrelated event or genre = false.\n"
        "- unrelated_style: 'none' unless the flyer looks like an unrelated genre/format, e.g. a western or sepia movie poster, saloon, brass/riveted plaques, engraved or wooden signs, parchment.\n"
        "- score: 1 to 10 overall quality score.\n"
        "- pass: true ONLY if spelling_pass AND facts_only_pass AND taste_pass AND title_stylized AND genre_fit are all true AND unrelated_style is 'none'."
    )

    messages = [
        {"role": "system", "content": "Return strict JSON only."},
        {
            "role": "user",
            "content": [
                {"type": "image_url", "image_url": {"url": data_uri, "detail": "high"}},
                {"type": "text", "text": rubric},
            ],
        },
    ]
    resp = fn(messages, model=vision_model)
    usage = resp.get("usage") or {}
    raw_content = resp["choices"][0]["message"]["content"] or ""
    qa = ai_video._extract_json_object(raw_content)

    spelling_pass = bool(qa.get("spelling_pass", False))
    facts_only_pass = bool(qa.get("facts_only_pass", False))
    taste_pass = bool(qa.get("taste_pass", False))
    title_stylized = bool(qa.get("title_stylized", False))
    genre_fit = bool(qa.get("genre_fit", False))
    unrelated = str(qa.get("unrelated_style") or "none").strip()
    unrelated_ok = unrelated.lower() in {"", "none", "no", "n/a", "false"}
    passed = (
        bool(qa.get("pass", False))
        and spelling_pass
        and facts_only_pass
        and taste_pass
        and title_stylized
        and genre_fit
        and unrelated_ok
    )

    qa["spelling_pass"] = spelling_pass
    qa["facts_only_pass"] = facts_only_pass
    qa["taste_pass"] = taste_pass
    qa["title_stylized"] = title_stylized
    qa["genre_fit"] = genre_fit
    qa["unrelated_style"] = unrelated or "none"
    qa["pass"] = passed
    if not passed and not str(qa.get("retry_guidance") or "").strip():
        auto: list[str] = []
        if not title_stylized:
            auto.append("Redesign the title as custom stylized display lettering with patterned/textured fills, bold contrasting outlines and dimensional depth tied to the genres.")
        if not genre_fit:
            auto.append("Make the genres visibly drive the palette, imagery, energy and lettering so it reads as a party flyer for that music.")
        if not unrelated_ok:
            auto.append(f"Remove the unrelated {unrelated} look; use bold saturated party-flyer graphics with no plaques, rivets or engraved signs.")
        qa["retry_guidance"] = " ".join(auto)
    qa["score"] = int(qa.get("score") or 0)
    qa.setdefault("extracted_text", [])
    qa.setdefault("missing_details", [])
    qa.setdefault("misspellings", [])
    qa.setdefault("invented_details", [])
    qa.setdefault("retry_guidance", "")
    return qa, usage


def build_retry_image_prompt(
    base_prompt: str,
    qa_result: dict[str, Any],
    event_details: dict[str, Any],
) -> str:
    """Append targeted QA defect fixes to the image prompt for the next attempt."""
    fixes: list[str] = []
    if qa_result.get("misspellings"):
        fixes.append("Fix these exact misspellings: " + "; ".join(str(x) for x in qa_result["misspellings"]))
    if qa_result.get("missing_details"):
        fixes.append("Include these missing required details clearly: " + "; ".join(str(x) for x in qa_result["missing_details"]))
    if qa_result.get("invented_details"):
        fixes.append("Remove all invented/unrequested text: " + "; ".join(str(x) for x in qa_result["invented_details"]))
    if qa_result.get("title_stylized") is False:
        fixes.append("The title was plain/unstyled. Render the event title as custom stylized display lettering: expressive letterforms, patterned or textured fills, thick contrasting outlines, dimensional extrusion/shadow, layered genre colors.")
    if qa_result.get("genre_fit") is False:
        g = event_details.get("genres")
        fixes.append(f"The design did not borrow from the genres{f' ({g})' if g else ''}. Let the genres drive a bold saturated palette, party imagery, energy and lettering.")
    if str(qa_result.get("unrelated_style") or "none").strip().lower() not in {"", "none", "no", "n/a", "false"}:
        fixes.append(f"Remove the unrelated '{qa_result.get('unrelated_style')}' look entirely: no western/saloon/sepia styling, no plaques, rivets, engraved or wooden signs.")
    if qa_result.get("ai_look_detected"):
        fixes.append("Eliminate any synthetic AI plastic sheen; use authentic tactile film grain, real editorial photography/print craft, and natural skin/hands.")
    if qa_result.get("retry_guidance"):
        fixes.append(str(qa_result["retry_guidance"]).strip())

    facts_lines = build_supplied_facts_lines(event_details)
    correction_block = (
        "\n\nCRITICAL CORRECTIONS FOR THIS REGENERATION:\n"
        + "\n".join(f"- {f}" for f in fixes)
        + "\nVerify every single letter of these exact supplied strings is spelled 100% accurately:\n"
        + "\n".join(f"- {line}" for line in facts_lines)
    )
    return base_prompt.strip() + correction_block


def extract_video_frames(
    mp4_path: Path,
    frames_dir: Path,
    timestamps: tuple[float, ...] = (0.5, 2.0, 4.0, 5.5),
) -> list[str]:
    """Extract evenly spaced JPEG frames from mp4_path into frames_dir."""
    frames_dir.mkdir(parents=True, exist_ok=True)
    saved: list[str] = []
    for ts in timestamps:
        label = f"{ts:.1f}".replace(".", "_")
        out_img = frames_dir / f"frame_{label}s.jpg"
        res = subprocess.run(
            [
                "ffmpeg", "-y", "-v", "error",
                "-ss", f"{ts:.3f}",
                "-i", str(mp4_path),
                "-frames:v", "1",
                "-q:v", "2",
                str(out_img),
            ],
            capture_output=True,
            text=True,
            timeout=20,
        )
        if res.returncode == 0 and out_img.is_file():
            saved.append(str(out_img))
    return saved


def run_idea_to_flyer_pipeline(
    event_details: dict[str, Any],
    out_dir: str | Path,
    *,
    max_image_attempts: int = 3,
    image_model: str = DEFAULT_IMAGE_MODEL,
    aspect_ratio: str = DEFAULT_ASPECT_RATIO,
    image_resolution: str = DEFAULT_IMAGE_RESOLUTION,
    image_quality: str = DEFAULT_IMAGE_QUALITY,
    vision_model: str = DEFAULT_VISION_MODEL,
    animate_tier: str = ai_video.DEFAULT_ONE_TAP_TIER,
    animate: bool = True,
    chat_fn: Callable[..., dict[str, Any]] | None = None,
    image_fn: Callable[..., dict[str, Any]] | None = None,
    animate_fn: Callable[..., dict[str, Any]] | None = None,
) -> dict[str, Any]:
    """
    Full Idea -> Art Direction -> Static Flyer (+ QA retries) -> 1-Tap Animate pipeline.
    Saves all artifacts cleanly into out_dir and returns a complete summary with exact USD costs.
    """
    t0 = time.monotonic()
    out_path = Path(out_dir).resolve()
    out_path.mkdir(parents=True, exist_ok=True)

    art_dir_path = out_path / "art_direction.json"
    static_flyer_path = out_path / "flyer_static.jpg"
    qa_result_path = out_path / "qa_result.json"
    animated_mp4_path = out_path / "flyer_animated.mp4"
    frames_dir = out_path / "frames"
    summary_path = out_path / "pipeline_summary.json"

    img_caller = image_fn or call_xai_image_generation
    anim_caller = animate_fn or gar.animate_flyer

    # Step 1: Art Direction
    print("[idea-to-flyer] Step 1: Art Direction pass with grok-4.3...", file=sys.stderr, flush=True)
    art_acc = gar._UsageAccumulator()
    art_direction, art_usage = generate_art_direction(
        event_details,
        vision_model=vision_model,
        chat_fn=chat_fn,
    )
    art_acc.add(art_usage)
    art_dir_path.write_text(json.dumps(art_direction, indent=2), encoding="utf-8")

    # Step 2 + 3: Integrated Flyer Generation + Word-by-Word & Taste QA (up to max_image_attempts)
    qa_acc = gar._UsageAccumulator()
    image_gen_cost_usd = 0.0
    attempts_log: list[dict[str, Any]] = []
    best_candidate: dict[str, Any] | None = None
    current_prompt = str(art_direction["image_prompt"])

    for attempt in range(1, max_image_attempts + 1):
        print(
            f"[idea-to-flyer] Step 2/3 (attempt {attempt}/{max_image_attempts}): "
            f"Generating flyer with {image_model}...",
            file=sys.stderr,
            flush=True,
        )
        attempt_img = out_path / f"candidate_attempt_{attempt}.jpg"
        img_resp = img_caller(
            current_prompt,
            model=image_model,
            aspect_ratio=aspect_ratio,
            resolution=image_resolution,
            quality=image_quality,
        )
        save_generated_image(img_resp, attempt_img)
        img_cost, img_ticks = estimate_image_cost_usd(
            image_model, image_resolution, image_quality, resp_data=img_resp
        )
        image_gen_cost_usd += img_cost

        print(
            f"[idea-to-flyer] Step 3 (attempt {attempt}/{max_image_attempts}): "
            f"Running word-by-word & taste QA with {vision_model}...",
            file=sys.stderr,
            flush=True,
        )
        qa_res, qa_usage = qa_flyer_image(
            attempt_img,
            event_details,
            art_direction,
            vision_model=vision_model,
            chat_fn=chat_fn,
        )
        qa_acc.add(qa_usage)

        rec = {
            "attempt": attempt,
            "image_path": str(attempt_img),
            "image_cost_usd": round(img_cost, 6),
            "image_cost_in_usd_ticks": img_ticks,
            "qa": qa_res,
        }
        attempts_log.append(rec)

        print(
            f"[idea-to-flyer] Attempt {attempt} QA: pass={qa_res['pass']} "
            f"score={qa_res['score']} spelling={qa_res['spelling_pass']} "
            f"facts={qa_res['facts_only_pass']} taste={qa_res['taste_pass']}",
            file=sys.stderr,
            flush=True,
        )

        # Track best candidate: passing always beats failing; otherwise higher score wins
        if best_candidate is None:
            best_candidate = rec
        else:
            prev_qa = best_candidate["qa"]
            if qa_res["pass"] and not prev_qa["pass"]:
                best_candidate = rec
            elif qa_res["pass"] == prev_qa["pass"] and qa_res["score"] > prev_qa["score"]:
                best_candidate = rec

        if qa_res["pass"]:
            break

        if attempt < max_image_attempts:
            current_prompt = build_retry_image_prompt(
                str(art_direction["image_prompt"]), qa_res, event_details
            )

    assert best_candidate is not None
    selected_img_path = Path(best_candidate["image_path"])
    static_flyer_path.write_bytes(selected_img_path.read_bytes())

    qa_report = {
        "selected_attempt": best_candidate["attempt"],
        "total_attempts": len(attempts_log),
        "qa_passed": bool(best_candidate["qa"]["pass"]),
        "selected_qa": best_candidate["qa"],
        "attempts": attempts_log,
    }
    qa_result_path.write_text(json.dumps(qa_report, indent=2), encoding="utf-8")

    anim_result: dict[str, Any] = {}
    extracted_frames: list[str] = []
    tier_cfg = ai_video.resolve_animation_tier(animate_tier)
    if animate:
        # Step 4: 1-Tap Animate (Pro AI 6s 720p default, Stage 2 fallback only if Stage 1 fails)
        tier_cfg = ai_video.resolve_animation_tier(animate_tier)
        print(
            f"[idea-to-flyer] Step 4: 1-Tap Animate (tier={tier_cfg['id']}, "
            f"model={tier_cfg['video_model']}, {tier_cfg['duration']}s {tier_cfg['resolution']})...",
            file=sys.stderr,
            flush=True,
        )
        anim_result = anim_caller(
            src=str(static_flyer_path),
            out=str(animated_mp4_path),
            tier=tier_cfg["id"],
            event_json=event_details,
            motion_hooks=art_direction.get("motion_hooks") or [],
            model=vision_model,
        )

        extracted_frames: list[str] = []
        if animated_mp4_path.is_file():
            extracted_frames = extract_video_frames(animated_mp4_path, frames_dir)

    anim_cost_usd = float(anim_result.get("cost_usd") or 0.0)
    total_cost_usd = round(art_acc.cost_usd + image_gen_cost_usd + qa_acc.cost_usd + anim_cost_usd, 6)
    elapsed = round(time.monotonic() - t0, 2)

    summary = {
        "ok": bool(anim_result.get("ok")) if animate else True,
        "animated": bool(animate),
        "elapsed_seconds": elapsed,
        "outputs": {
            "art_direction_json": str(art_dir_path),
            "static_flyer": str(static_flyer_path),
            "qa_result_json": str(qa_result_path),
            "animated_mp4": str(animated_mp4_path),
            "extracted_frames": extracted_frames,
            "summary_json": str(summary_path),
        },
        "art_direction": {
            "concept_title": art_direction.get("concept_title"),
            "visual_medium": art_direction.get("visual_medium"),
            "concept_summary": art_direction.get("concept_summary"),
            "motion_hooks": art_direction.get("motion_hooks"),
        },
        "qa": {
            "passed": bool(best_candidate["qa"]["pass"]),
            "selected_attempt": best_candidate["attempt"],
            "total_attempts": len(attempts_log),
            "score": best_candidate["qa"].get("score"),
            "extracted_text": best_candidate["qa"].get("extracted_text"),
            "missing_details": best_candidate["qa"].get("missing_details"),
            "misspellings": best_candidate["qa"].get("misspellings"),
            "invented_details": best_candidate["qa"].get("invented_details"),
            "taste_notes": best_candidate["qa"].get("taste_notes"),
        },
        "animation": {
            "stage_used": anim_result.get("stage_used"),
            "fallback_triggered": anim_result.get("fallback_triggered"),
            "duration": tier_cfg["duration"],
            "resolution": tier_cfg["resolution"],
            "video_model": tier_cfg["video_model"],
            "stage1": anim_result.get("stage1"),
            "stage2": anim_result.get("stage2"),
        },
        "costs_usd": {
            "art_direction": round(art_acc.cost_usd, 6),
            "image_generation": round(image_gen_cost_usd, 6),
            "qa_vision": round(qa_acc.cost_usd, 6),
            "animation": round(anim_cost_usd, 6),
            "total": total_cost_usd,
        },
    }
    summary_path.write_text(json.dumps(summary, indent=2), encoding="utf-8")
    return summary


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Idea -> Flyer -> 1-Tap Animate prototype pipeline")
    parser.add_argument("--event-json", required=True, help="Path to JSON file with event details")
    parser.add_argument("--out-dir", required=True, help="Output directory for artifacts")
    parser.add_argument("--max-image-attempts", type=int, default=3, help="Max image+QA attempts (default: 3)")
    parser.add_argument("--image-model", default=DEFAULT_IMAGE_MODEL, help=f"xAI image model (default: {DEFAULT_IMAGE_MODEL})")
    parser.add_argument("--vision-model", default=DEFAULT_VISION_MODEL, help=f"xAI vision model (default: {DEFAULT_VISION_MODEL})")
    parser.add_argument("--static-only", action="store_true", help="Generate + QA the static flyer only; skip the video animation")
    args = parser.parse_args(argv)

    details = json.loads(Path(args.event_json).read_text(encoding="utf-8"))
    summary = run_idea_to_flyer_pipeline(
        details,
        args.out_dir,
        max_image_attempts=args.max_image_attempts,
        image_model=args.image_model,
        vision_model=args.vision_model,
        animate=not args.static_only,
    )
    print(json.dumps(summary, indent=2))
    return 0 if summary.get("ok") else 1


if __name__ == "__main__":
    raise SystemExit(main())
