#!/usr/bin/env python3
"""
Stage 1 — AI Video Generation (grok-imagine-video) + Automatic Quality Gate.

Replicates Connector's first step:
  1. Ask grok-4.3 Vision to write a flyer-specific physical motion prompt that
     animates the artwork's natural elements while keeping all printed text,
     dates, logos, and venue info 100% locked and sharp.
  2. Call xAI Video Generation REST API (POST /v1/videos/generations, polling
     GET /v1/videos/{request_id}) to generate a 6-second image-to-video clip.
  3. Download and normalize to clean H.264 yuv420p +faststart (silent, matched
     even dimensions).
  4. Run verify_ai_video():
     - Freeze check via frame-to-frame pixel delta sampling.
     - Text & visual integrity check via grok-4.3 Vision comparing the original
       clean flyer against a 2x2 contact sheet of 4 video frames.
"""

from __future__ import annotations

import json
import os
import re
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any, Callable

import numpy as np

from prompt import target_dimensions

XAI_VIDEOS_URL = "https://api.x.ai/v1/videos/generations"
XAI_VIDEO_POLL_URL = "https://api.x.ai/v1/videos/{request_id}"
DEFAULT_VIDEO_MODEL = "grok-imagine-video"
DEFAULT_VISION_MODEL = "grok-4.3"

# Published fallback USD per second rates if API response omits cost_in_usd_ticks
VIDEO_PRICE_PER_SEC: dict[tuple[str, str], float] = {
    ("grok-imagine-video", "480p"): 0.05,
    ("grok-imagine-video", "720p"): 0.07,
    ("grok-imagine-video-1.5-lite", "480p"): 0.022,
    ("grok-imagine-video-1.5-lite", "720p"): 0.032,
    ("grok-imagine-video-1.5-lite", "1080p"): 0.142,
    ("grok-imagine-video-1.5", "480p"): 0.082,
    ("grok-imagine-video-1.5", "720p"): 0.125,
    ("grok-imagine-video-1.5", "1080p"): 0.252,
}

FREEZE_MEAN_DELTA_MIN = 1.2
FREEZE_MAX_DELTA_MIN = 2.5

# 1-tap animation tier configuration.
# Keep all three tiers in config; hide the first two from the default user-facing
# 1-tap flow until paying users need lower-cost options.
DEFAULT_ONE_TAP_TIER = "pro_ai"
ANIMATION_TIERS: dict[str, dict[str, Any]] = {
    "effects_only": {
        "id": "effects_only",
        "label": "Effects Only",
        "mode": "agent-only",
        "video_model": None,
        "resolution": "720p",
        "duration": 6,
        "user_visible": False,
        "enabled_for_default": False,
    },
    "standard_ai": {
        "id": "standard_ai",
        "label": "Standard AI",
        "mode": "auto",
        "video_model": "grok-imagine-video-1.5-lite",
        "resolution": "720p",
        "duration": 6,
        "user_visible": False,
        "enabled_for_default": False,
    },
    "pro_ai": {
        "id": "pro_ai",
        "label": "Pro AI",
        "mode": "auto",
        "video_model": "grok-imagine-video",
        "resolution": "720p",
        "duration": 6,
        "user_visible": True,
        "enabled_for_default": True,
    },
}


def resolve_animation_tier(tier: str | None = None) -> dict[str, Any]:
    """Return a copy of the configured animation tier (defaults to 1-tap pro_ai 6s 720p)."""
    key = (tier or DEFAULT_ONE_TAP_TIER).strip().lower()
    if key not in ANIMATION_TIERS:
        raise ValueError(f"Unknown animation tier {tier!r}; expected one of {sorted(ANIMATION_TIERS)}")
    return dict(ANIMATION_TIERS[key])


def estimate_video_cost_usd(
    model: str,
    resolution: str,
    duration: int | float,
    poll_data: dict[str, Any] | None = None,
) -> tuple[float, int | None]:
    """Return (usd, ticks_or_none) for a video generation call."""
    if poll_data:
        usage = poll_data.get("usage") or {}
        ticks = usage.get("cost_in_usd_ticks")
        if ticks is None:
            ticks = poll_data.get("cost_in_usd_ticks")
        if isinstance(ticks, (int, float)) and ticks >= 0:
            return float(ticks) / 1e10, int(ticks)
    rate = VIDEO_PRICE_PER_SEC.get((model, resolution), 0.07)
    return round(rate * float(duration), 6), None


def generate_motion_prompt(
    src_path: Path,
    *,
    event_json: dict[str, Any] | None = None,
    motion_hooks: list[str] | None = None,
    vision_model: str = DEFAULT_VISION_MODEL,
    chat_fn: Callable[..., dict[str, Any]] | None = None,
) -> tuple[str, dict[str, Any]]:
    """Use grok-4.3 Vision to craft a tailored, physically-grounded image-to-video prompt."""
    import generate_and_render as gar

    fn = chat_fn or gar.call_xai_chat
    data_uri, w, h = gar._image_to_data_uri(src_path)

    system_msg = (
        "You are a motion director writing a concise, PG, editorial image-to-video prompt (2-4 sentences) "
        "for an event flyer promo animation. Ground every motion in how THIS specific flyer's "
        "visual elements would actually move in real life (e.g., natural subtle head bob or "
        "breathing on a portrait, speaker cones subtly pumping, smoke/fire drifting upward, "
        "glowing eyes/lights pulsing, specular highlights shimmering). NEVER shake, warp, or "
        "beat the whole flyer to the bass. Explicitly command that ALL printed text, dates, "
        "times, tags, DJ names, logos, and venue addresses remain 100% locked, sharp, stationary, "
        "and spelled identically with zero morphing. Return ONLY the prompt text, no quotes or markdown."
    )
    user_text = f"Write a tailored 6-second image-to-video motion prompt for this {w}x{h} event flyer."
    if event_json:
        user_text += f"\nEvent context: {json.dumps(event_json)[:800]}"
    if motion_hooks:
        hooks_clean = [str(h).strip() for h in motion_hooks if str(h).strip()]
        if hooks_clean:
            user_text += (
                "\nArt-director motion hooks to prioritize (keep each motion confined strictly "
                "to its element with realistic physics): "
                + "; ".join(hooks_clean)
            )

    messages = [
        {"role": "system", "content": system_msg},
        {
            "role": "user",
            "content": [
                {"type": "image_url", "image_url": {"url": data_uri, "detail": "high"}},
                {"type": "text", "text": user_text},
            ],
        },
    ]
    resp = fn(messages, model=vision_model)
    usage = resp.get("usage") or {}
    prompt_text = (resp["choices"][0]["message"]["content"] or "").strip()
    if not prompt_text:
        prompt_text = (
            "Subtle cinematic motion bringing the flyer's visual elements to life naturally: "
            "gentle breathing/head movement on the main subject, soft drifting smoke and ambient "
            "lighting pulses, while keeping every printed word, date, logo, and venue line 100% "
            "locked, sharp, stationary, and completely legible."
        )
    return prompt_text, usage


def submit_video_generation(
    image_data_uri: str,
    prompt: str,
    *,
    model: str = DEFAULT_VIDEO_MODEL,
    duration: int = 6,
    resolution: str = "720p",
    api_key: str | None = None,
    timeout: int = 60,
) -> str:
    """Submit an image-to-video job to xAI REST API and return request_id."""
    key = api_key or os.environ.get("XAI_API_KEY", "")
    if not key:
        raise RuntimeError("XAI_API_KEY environment variable is not set")

    payload = {
        "model": model,
        "prompt": prompt,
        "image": {"url": image_data_uri},
        "duration": int(duration),
        "resolution": resolution,
    }
    data = json.dumps(payload).encode("utf-8")
    req = urllib.request.Request(
        XAI_VIDEOS_URL,
        data=data,
        method="POST",
        headers={
            "Content-Type": "application/json",
            "Authorization": f"Bearer {key}",
            "User-Agent": "HEE-Flyer-Animator/2.0",
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            body = json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        err_body = exc.read().decode("utf-8", errors="replace")[:500]
        raise RuntimeError(f"xAI Video API HTTP {exc.code}: {err_body}") from None

    req_id = body.get("request_id") or body.get("id")
    if not req_id:
        raise RuntimeError(f"xAI Video API did not return request_id: {str(body)[:300]}")
    return str(req_id)


def poll_video_generation(
    request_id: str,
    *,
    api_key: str | None = None,
    poll_interval: float = 5.0,
    max_wait_s: float = 300.0,
) -> dict[str, Any]:
    """Poll GET /v1/videos/{request_id} until status is 'done' or failure."""
    key = api_key or os.environ.get("XAI_API_KEY", "")
    if not key:
        raise RuntimeError("XAI_API_KEY environment variable is not set")

    url = XAI_VIDEO_POLL_URL.format(request_id=request_id)
    deadline = time.monotonic() + max_wait_s
    while time.monotonic() < deadline:
        req = urllib.request.Request(
            url,
            method="GET",
            headers={
                "Authorization": f"Bearer {key}",
                "User-Agent": "HEE-Flyer-Animator/2.0",
            },
        )
        try:
            with urllib.request.urlopen(req, timeout=30) as resp:
                data = json.loads(resp.read().decode("utf-8"))
        except urllib.error.HTTPError as exc:
            err_body = exc.read().decode("utf-8", errors="replace")[:500]
            raise RuntimeError(f"xAI Video Poll HTTP {exc.code}: {err_body}") from None

        status = str(data.get("status", "")).lower()
        if status in {"done", "completed", "succeeded"}:
            return data
        if status in {"failed", "expired", "cancelled", "error"}:
            raise RuntimeError(f"xAI Video job {request_id} {status}: {str(data)[:400]}")
        time.sleep(poll_interval)

    raise TimeoutError(f"xAI Video job {request_id} timed out after {max_wait_s}s")


def download_video_file(video_url: str, dest_path: Path, timeout: int = 120) -> Path:
    """Download a generated video URL to dest_path."""
    req = urllib.request.Request(video_url, headers={"User-Agent": "HEE-Flyer-Animator/2.0"})
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        dest_path.write_bytes(resp.read())
    return dest_path


def normalize_ai_video(
    raw_mp4: Path,
    out_mp4: Path,
    *,
    target_w: int = 1080,
    target_h: int = 1350,
) -> None:
    """Strip audio, scale/cover-crop to clean even target_w x target_h H.264 yuv420p +faststart."""
    vf = (
        f"scale={target_w}:{target_h}:force_original_aspect_ratio=increase,"
        f"crop={target_w}:{target_h},setsar=1"
    )
    cmd = [
        "ffmpeg",
        "-y",
        "-v", "error",
        "-i", str(raw_mp4),
        "-an",
        "-vf", vf,
        "-c:v", "libx264",
        "-pix_fmt", "yuv420p",
        "-crf", "20",
        "-preset", "medium",
        "-movflags", "+faststart",
        str(out_mp4),
    ]
    res = subprocess.run(cmd, capture_output=True, text=True, timeout=90)
    if res.returncode != 0:
        raise RuntimeError(f"ffmpeg normalize failed: {res.stderr.strip()[:500]}")


def _extract_json_object(text: str) -> dict[str, Any]:
    """Parse a JSON object from model output (raw or fenced)."""
    cleaned = text.strip()
    fence = chr(96) * 3
    m = re.search(fence + r"(?:json)?\s*\n(.*?)" + fence, cleaned, flags=re.DOTALL | re.IGNORECASE)
    if m:
        cleaned = m.group(1).strip()
    start = cleaned.find("{")
    end = cleaned.rfind("}")
    if start != -1 and end != -1 and end > start:
        cleaned = cleaned[start : end + 1]
    return json.loads(cleaned)


def verify_ai_video(
    src_path: Path,
    mp4_path: Path,
    *,
    vision_model: str = DEFAULT_VISION_MODEL,
    chat_fn: Callable[..., dict[str, Any]] | None = None,
) -> dict[str, Any]:
    """
    Automatic Stage 1 quality gate:
      1. Freeze check via frame-to-frame pixel delta sampling.
      2. Text & visual integrity check via grok-4.3 Vision on a 2x2 contact sheet.
    """
    import generate_and_render as gar

    probe = subprocess.run(
        ["ffprobe", "-v", "error", "-show_streams", "-show_format", "-of", "json", str(mp4_path)],
        capture_output=True,
        text=True,
        timeout=20,
    )
    if probe.returncode != 0:
        return {
            "pass": False,
            "reason": "ffprobe_failed",
            "text_intact": False,
            "motion_good": False,
            "issues": [probe.stderr.strip()[:300]],
            "mean_frame_delta": 0.0,
            "max_frame_delta": 0.0,
            "verify_usage": {},
        }

    info = json.loads(probe.stdout)
    v_streams = [s for s in info.get("streams", []) if s.get("codec_type") == "video"]
    if not v_streams:
        return {
            "pass": False,
            "reason": "no_video_stream",
            "text_intact": False,
            "motion_good": False,
            "issues": ["No video stream found"],
            "mean_frame_delta": 0.0,
            "max_frame_delta": 0.0,
            "verify_usage": {},
        }

    vs = v_streams[0]
    w = int(vs.get("width", 1080))
    h = int(vs.get("height", 1350))
    dur = float(info.get("format", {}).get("duration") or vs.get("duration") or 6.0)

    # 1. Freeze check
    sample_ts = [min(dur - 0.1, ts) for ts in (0.2, 1.2, 2.4, 3.6, 4.8, 5.6) if ts < dur]
    if len(sample_ts) < 4:
        sample_ts = [dur * f for f in (0.05, 0.25, 0.50, 0.75, 0.92)]
    frames = gar.sample_mp4_frames(mp4_path, sample_ts, w, h)
    if len(frames) < 3:
        return {
            "pass": False,
            "reason": "decode_failed",
            "text_intact": False,
            "motion_good": False,
            "issues": ["Could not decode frames from AI video"],
            "mean_frame_delta": 0.0,
            "max_frame_delta": 0.0,
            "verify_usage": {},
        }

    deltas = [
        float(np.mean(np.abs(frames[i + 1].astype(np.float32) - frames[i].astype(np.float32))))
        for i in range(len(frames) - 1)
    ]
    mean_delta = float(np.mean(deltas))
    max_delta = float(np.max(deltas))

    if mean_delta < FREEZE_MEAN_DELTA_MIN or max_delta < FREEZE_MAX_DELTA_MIN:
        return {
            "pass": False,
            "reason": "frozen",
            "text_intact": True,
            "motion_good": False,
            "issues": [
                f"AI video appears frozen/static (mean_delta={mean_delta:.2f} < {FREEZE_MEAN_DELTA_MIN}, "
                f"max_delta={max_delta:.2f} < {FREEZE_MAX_DELTA_MIN})"
            ],
            "mean_frame_delta": round(mean_delta, 3),
            "max_frame_delta": round(max_delta, 3),
            "verify_usage": {},
        }

    # 2. Extract 4 frames for 2x2 contact sheet & send to grok-4.3 Vision
    with tempfile.TemporaryDirectory(prefix="ai_verify_") as tmp:
        tmp_dir = Path(tmp)
        check_ts = [min(max(0.1, dur - 0.15), ts) for ts in (0.5, 2.0, 4.0, 5.5)]
        labels = [f"t = {ts:.1f}s" for ts in check_ts]
        frame_paths: list[Path] = []
        for idx, ts in enumerate(check_ts):
            fp = tmp_dir / f"vframe_{idx}.jpg"
            subprocess.run(
                ["ffmpeg", "-y", "-v", "error", "-ss", f"{ts:.3f}", "-i", str(mp4_path), "-frames:v", "1", str(fp)],
                capture_output=True,
                timeout=20,
            )
            if fp.is_file():
                frame_paths.append(fp)

        if len(frame_paths) < 4:
            return {
                "pass": False,
                "reason": "frame_extract_failed",
                "text_intact": False,
                "motion_good": False,
                "issues": [f"Only extracted {len(frame_paths)}/4 verification frames"],
                "mean_frame_delta": round(mean_delta, 3),
                "max_frame_delta": round(max_delta, 3),
                "verify_usage": {},
            }

        contact_bytes = gar.build_contact_sheet(frame_paths, labels=labels, quad_w=w // 2, quad_h=h // 2)
        contact_uri = gar._bytes_to_data_uri(contact_bytes, "image/jpeg")

    clean_uri, _, _ = gar._image_to_data_uri(src_path)
    fn = chat_fn or gar.call_xai_chat

    rubric = (
        "You are a calibrated QA art director verifying an AI-generated animated event flyer video.\n"
        "Image 1 is the ORIGINAL clean event flyer.\n"
        "Image 2 is a 2x2 contact sheet of 4 frames sampled across the 6-second AI video "
        "(t=0.5s, 2.0s, 4.0s, 5.5s).\n\n"
        "Inspect BOTH images carefully and fail ONLY on genuine defects:\n"
        "1. text_intact (bool): Is EVERY printed word, date, time, price/RSVP tag, DJ name, "
        "logo, and venue address still legible, spelled identically to Image 1, and free of "
        "warping, melting, or garbled letters across ALL 4 frames? (Any garbled letter, "
        "misspelled venue/DJ name, or melting text = false. Minor lighting shimmer over intact "
        "letters is fine.)\n"
        "2. motion_good (bool): Is the animation free of SEVERE visual distortion (melting or "
        "mutating faces, extra limbs, broken anatomy, random hallucinated objects, or "
        "disorienting whole-flyer warping/shaking)?\n"
        "   IMPORTANT: Ordinary billowing smoke/mist/haze, ambient lighting/glow shifts, "
        "specular shimmer, subtle camera breathing or slight angle shift, and natural subject "
        "movement (head tilt, breathing, hair/fur/fabric motion, glass reflections) are GOOD "
        "and expected — DO NOT fail motion_good for those!\n"
        "3. pass (bool): true if BOTH text_intact AND motion_good are true.\n"
        "4. issues (list of short strings): list only real defects found (empty list if pass=true).\n\n"
        'Return ONLY valid JSON: {"pass": bool, "text_intact": bool, "motion_good": bool, "issues": [...]}.'
    )
    messages = [
        {"role": "system", "content": "Return strict JSON only."},
        {
            "role": "user",
            "content": [
                {"type": "image_url", "image_url": {"url": clean_uri, "detail": "high"}},
                {"type": "image_url", "image_url": {"url": contact_uri, "detail": "high"}},
                {"type": "text", "text": rubric},
            ],
        },
    ]
    resp = fn(messages, model=vision_model)
    verify_usage = resp.get("usage") or {}
    raw_content = resp["choices"][0]["message"]["content"] or ""
    try:
        verdict = _extract_json_object(raw_content)
    except Exception as exc:
        verdict = {
            "pass": False,
            "text_intact": False,
            "motion_good": False,
            "issues": [f"Could not parse QA JSON: {exc}"],
        }

    text_intact = bool(verdict.get("text_intact", False))
    motion_good = bool(verdict.get("motion_good", False))
    passed = bool(verdict.get("pass", False)) and text_intact and motion_good
    issues = verdict.get("issues") or []
    if not isinstance(issues, list):
        issues = [str(issues)]

    reason = "ok"
    if not passed:
        if not text_intact:
            reason = "text_warped"
        elif not motion_good:
            reason = "motion_artifacts"
        else:
            reason = "qa_rejected"

    return {
        "pass": passed,
        "reason": reason,
        "text_intact": text_intact,
        "motion_good": motion_good,
        "issues": [str(i) for i in issues],
        "mean_frame_delta": round(mean_delta, 3),
        "max_frame_delta": round(max_delta, 3),
        "duration": round(dur, 3),
        "width": w,
        "height": h,
        "verify_usage": verify_usage,
    }


def run_stage1_ai_video(
    src_path: Path,
    out_mp4: Path,
    *,
    event_json: dict[str, Any] | None = None,
    motion_hooks: list[str] | None = None,
    video_model: str = DEFAULT_VIDEO_MODEL,
    duration: int = 6,
    resolution: str = "720p",
    vision_model: str = DEFAULT_VISION_MODEL,
    chat_fn: Callable[..., dict[str, Any]] | None = None,
    submit_fn: Callable[..., str] = submit_video_generation,
    poll_fn: Callable[..., dict[str, Any]] = poll_video_generation,
    download_fn: Callable[..., Path] = download_video_file,
) -> dict[str, Any]:
    """Run Stage 1 end-to-end: motion prompt -> grok-imagine-video -> normalize -> verify_ai_video."""
    import generate_and_render as gar

    t0 = time.monotonic()
    vision_acc = gar._UsageAccumulator()
    data_uri, src_w, src_h = gar._image_to_data_uri(src_path)
    target_w, target_h = target_dimensions(src_w, src_h)

    print(f"[stage1] Generating tailored motion prompt with {vision_model}...", file=sys.stderr, flush=True)
    motion_prompt, prompt_usage = generate_motion_prompt(
        src_path,
        event_json=event_json,
        motion_hooks=motion_hooks,
        vision_model=vision_model,
        chat_fn=chat_fn,
    )
    vision_acc.add(prompt_usage)

    print(f"[stage1] Submitting {video_model} ({duration}s, {resolution})...", file=sys.stderr, flush=True)
    request_id = submit_fn(
        data_uri,
        motion_prompt,
        model=video_model,
        duration=duration,
        resolution=resolution,
    )
    print(f"[stage1] Polling video request {request_id}...", file=sys.stderr, flush=True)
    poll_data = poll_fn(request_id)

    video_info = poll_data.get("video") or {}
    video_url = video_info.get("url") or poll_data.get("url")
    if not video_url:
        raise RuntimeError(f"Completed video response missing video.url: {str(poll_data)[:300]}")

    out_mp4.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="stage1_dl_") as dl_tmp:
        raw_path = Path(dl_tmp) / "raw_ai.mp4"
        print("[stage1] Downloading & normalizing AI video...", file=sys.stderr, flush=True)
        download_fn(video_url, raw_path)
        normalize_ai_video(raw_path, out_mp4, target_w=target_w, target_h=target_h)

    video_cost_usd, video_cost_ticks = estimate_video_cost_usd(
        video_model,
        resolution,
        video_info.get("duration") or duration,
        poll_data=poll_data,
    )

    print("[stage1] Running automatic freeze & text-integrity gate...", file=sys.stderr, flush=True)
    verification = verify_ai_video(
        src_path,
        out_mp4,
        vision_model=vision_model,
        chat_fn=chat_fn,
    )
    verify_usage = verification.pop("verify_usage", {})
    if verify_usage:
        vision_acc.add(verify_usage)

    elapsed = round(time.monotonic() - t0, 2)
    size_bytes = out_mp4.stat().st_size if out_mp4.is_file() else 0
    total_cost_usd = round(video_cost_usd + vision_acc.cost_usd, 6)

    print(
        f"[stage1] Done in {elapsed}s | pass={verification['pass']} reason={verification['reason']} "
        f"mean_delta={verification['mean_frame_delta']} cost_usd={total_cost_usd:.4f}",
        file=sys.stderr,
        flush=True,
    )

    return {
        "stage": "ai_video",
        "pass": bool(verification["pass"]),
        "reason": verification["reason"],
        "out_path": str(out_mp4),
        "video_model": video_model,
        "resolution": resolution,
        "duration": verification.get("duration", duration),
        "request_id": request_id,
        "motion_prompt": motion_prompt,
        "verification": verification,
        "size_bytes": size_bytes,
        "size_mb": round(size_bytes / (1024 * 1024), 3),
        "elapsed_seconds": elapsed,
        "video_cost_usd": round(video_cost_usd, 6),
        "video_cost_in_usd_ticks": video_cost_ticks,
        "vision_cost_usd": round(vision_acc.cost_usd, 6),
        "vision_cost_in_usd_ticks": vision_acc.cost_ticks,
        "vision_tokens": vision_acc.to_dict()["tokens"],
        "cost_usd": total_cost_usd,
    }
