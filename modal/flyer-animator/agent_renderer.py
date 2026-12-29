#!/usr/bin/env python3
"""
Stage 2 — Connector-Style Multi-Turn Python + Visual-Inspection Agent Loop.

Literally replicates Connector's interactive workflow (like /workspace/nye-ball-promo/render_promo.py):
  - Gives grok-4.3 three sandboxed tools inside an isolated temp workdir:
      1. run_python(code, filename, args=[], timeout_s=120) — AST safety-checked,
         scrubbed subprocess env (zero API keys/secrets).
      2. inspect_image(path) — injects the actual rendered debug overlay or
         preview contact sheet as a vision image so grok-4.3 sees its own pixels.
      3. finish_render(mp4_path, summary) — validates MP4 with validate_mp4() and
         copies the finished clip to out_path.
  - Enforces Connector's 4-step discipline:
      Step 1: Measure actual flyer pixels/luminance/color in Python -> debug_overlay.jpg
      Step 2: Visually inspect debug_overlay.jpg & fix any off-target crosshairs/circles
      Step 3: Write a full Connector-grade multi-layer render.py -> contact_sheet.jpg
      Step 4: Visually inspect contact_sheet.jpg, polish if needed, render 180-frame MP4 & finish
"""

from __future__ import annotations

import io
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any, Callable

from PIL import Image

from prompt import target_dimensions

XAI_API_URL = "https://api.x.ai/v1/chat/completions"
DEFAULT_MODEL = "grok-4.3"
DEFAULT_MAX_TURNS = 10

AGENT_TOOLS: list[dict[str, Any]] = [
    {
        "type": "function",
        "function": {
            "name": "run_python",
            "description": (
                "Write a Python 3 script inside the isolated workdir, pass AST static safety "
                "checks (only stdlib + numpy + PIL + ffmpeg subprocess), execute it in a "
                "secret-free subprocess, and return stdout, stderr, exit_code, and created files."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "code": {"type": "string", "description": "Complete Python 3 source code to write and run."},
                    "filename": {"type": "string", "description": "Relative .py filename in workdir (e.g. 'inspect_flyer.py' or 'render.py')."},
                    "args": {
                        "type": "array",
                        "items": {"type": "string"},
                        "description": "Optional CLI arguments to pass to the script.",
                    },
                    "timeout_s": {
                        "type": "integer",
                        "description": "Subprocess timeout in seconds (max 150, default 120).",
                    },
                },
                "required": ["code", "filename"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "inspect_image",
            "description": (
                "Visually inspect an image file inside the workdir (such as debug_overlay.jpg "
                "or contact_sheet.jpg). The image will be shown to you directly so you can "
                "verify exact pixel alignment, masks, brightness, and text crispness."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "path": {"type": "string", "description": "Relative path of the image inside workdir."},
                },
                "required": ["path"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "finish_render",
            "description": (
                "Validate the final 6.0-second 30fps H.264 +faststart MP4 inside workdir "
                "and finish the job. If validation fails, returns the exact error so you can fix it."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "mp4_path": {"type": "string", "description": "Relative path to the final MP4 in workdir (e.g. 'output.mp4')."},
                    "summary": {"type": "string", "description": "Concise bullet summary of the bespoke effects and pixel-verified coordinates."},
                },
                "required": ["mp4_path", "summary"],
            },
        },
    },
]

STAGE2_SYSTEM_PROMPT = r"""You are Connector's elite motion-graphics coding agent.
You have Python (NumPy + Pillow + ffmpeg) and visual inspection tools inside an isolated workspace
containing 'source_flyer.jpg'. Your mission is to produce a studio-grade, seamless 6.0-second
(180 frames @ 30fps) H.264 yuv420p +faststart animated promo MP4 tailored exclusively to this flyer.

FOLLOW THIS EXACT 4-STEP DISCIPLINE (NEVER SKIP STEP 1 OR STEP 2):

STEP 1 — MEASURE ACTUAL PIXELS FIRST ('inspect_flyer.py' -> 'debug_overlay.jpg'):
- NEVER guess coordinates by eye!
- Write and run 'inspect_flyer.py' using run_python:
  1. Load 'source_flyer.jpg' and cover-crop/resize cleanly to the exact target canvas (W x H).
  2. Use NumPy RGB + luminance analysis to locate the EXACT pixel centers and bounding boxes of
     every visual element you plan to animate (for example: find glowing eyes by locating local
     high-luminance warm-orange pixel centroids in the mask's ROI; find circular speaker cones
     by analyzing local contrast/dark-circle centers in the speaker stack ROI; build exact
     luminance+color masks for hero title lettering; locate flame/smoke/ice/specular regions;
     and map exact protection boxes around dates, DJ lineup, venue, RSVP tag, logos, and faces).
  3. Print the measured pixel coordinates to stdout AND save 'debug_overlay.jpg' with bright,
     clearly labeled crosshairs, circles, and boxes drawn over the cover-cropped flyer.
     REQUIRED ON debug_overlay.jpg: You MUST explicitly mark EVERY animated target element
     (e.g., glowing eyes, spotlights, glassware, smoke/flame emitters, jewelry/specular points,
     speaker cones, hero lettering) with labeled crosshairs/circles — NOT just text protection boxes!

STEP 2 — VISUALLY VERIFY 'debug_overlay.jpg' (inspect_image('debug_overlay.jpg')):
- Call inspect_image('debug_overlay.jpg') and LOOK closely at every crosshair, circle, and box.
- If ANY crosshair or circle is off its visual target (even by 15-20px!), refine the pixel
  measurement script and re-verify 'debug_overlay.jpg' BEFORE writing 'render.py'!

STEP 3 — WRITE A FULL STUDIO-GRADE MULTI-LAYER 'render.py':
- Match the visual craft of a 400-750 line bespoke motion-graphics script:
  * Precompute pixel-derived soft smoothstep masks (lettering mask, flame/smoke mask, text/logo/
    face protection masks) and reusable float32 procedural sprites BEFORE the frame loop:
    - Crisp 4-point diamond star glints: white-hot core (exp(-r^2*30)*1.85) + razor-sharp slender
      H/V rays (exp(-|dy|*34)*exp(-|dx|*2.1)*1.35) + diagonal secondary rays + soft halo.
    - Dual-layer radial glow dots: wide colored outer bloom + tight white-hot core.
  * STRICT COMPOSITING & RENDERING RULES (ZERO DEFECTS):
    - NEVER use PIL Image.paste() with opaque or black-background glow/sparkle squares! That
      leaves ugly dark rectangular boxes over the artwork. ALWAYS composite glows, blooms, star
      glints, smoke, and light rays using float32 additive blending (frame_f32 += sprite_f32 * alpha,
      clipped to [0, 255]) or premultiplied smooth-falloff alpha in NumPy.
    - NEVER draw raw geometric circle outlines (ImageDraw.ellipse(..., outline=...), ImageDraw.arc)
      or raw straight bars/lines/rectangles over the artwork as visual effects in render.py! Every
      rendered effect must use soft procedural float32 radial/Gaussian falloff, particles, or
      pixel-derived smoothstep masks.
  * Ground EVERY element's motion in real-life physics (subtly realistic or tastefully exaggerated
    depending on the flyer's design), confined STRICTLY to that element's verified pixels:
    - Speaker cones: unmistakable localized radial cone pumping (in/out) + synchronized inner
      rim highlight strictly inside each verified cone circle; cabinets stay rock-solid.
    - Glowing eyes / neon / jewelry / specular points: intense dual-layer glow pulse + crisp
      4-point diamond star glints locked onto exact measured pixel centers.
    - Hero title lettering: stationary luminance/color letter mask multiplied by a moving narrow
      diagonal Gaussian specular light band (white-hot core + warm bloom). NEVER np.roll() the
      letter mask (that drags ghost letters across the flyer!) and NEVER draw a translucent box.
    - Fire / smoke / embers / bubbles / bokeh: lively multi-particle physics with color gradients,
      size/depth variation, twinkle, and soft protection masks so text/faces stay 100% crisp.
    - Portrait head/body: if fitting, subtle feathered breathing or head-nod (never weird warping).
  * Camera feel depends on the flyer (e.g. smooth single-cycle 6s breathe 1.000 -> 1.016 -> 1.000
    applied LAST via PIL crop+resize, or gentle drift, or still). NEVER shake, pulse, or beat
    the whole flyer to the bass! NEVER composite an un-zoomed base frame over a zoomed frame!
  * Seamless loop: ALL sin/cos frequencies MUST be INTEGER multiples of 2*pi*t (e.g. 1, 2, 3, 4),
    and all particle phases MUST wrap via (phase + t * N) % 1.0 with integer N.
  * Support '--preview' mode in 'render.py' that renders 4 frames (t = 0.083, 0.283, 0.550, 0.800)
    and stitches them into a labeled 2x2 'contact_sheet.jpg' in ~1-2 seconds!

STEP 4 — VISUALLY INSPECT 'contact_sheet.jpg', POLISH, RENDER & FINISH:
- Run 'render.py' with ['--preview'], then call inspect_image('contact_sheet.jpg').
- Verify alignment, contrast/punch, and 100% sharp un-ghosted text across all 4 quadrants.
- If anything looks faint, slightly misaligned, or has any artifact, polish 'render.py'!
- Finally run 'render.py' (no '--preview') to pipe 180 rgb24 frames to ffmpeg -> 'output.mp4'
  (libx264, yuv420p, -crf 19, -preset medium, -movflags +faststart, -an; target < 40s render),
  and call finish_render('output.mp4', summary).

SAFETY RULES FOR run_python:
- Allowed imports ONLY: stdlib (argparse, math, os, pathlib, random, subprocess, sys, tempfile,
  time, colorsys, collections, itertools, functools, dataclasses, typing, json, struct) + numpy + PIL.
- NO network imports, NO os.system/shutil.rmtree/eval/exec, NO subprocess other than ffmpeg/ffprobe.
"""


def call_xai_chat_tools(
    messages: list[dict[str, Any]],
    *,
    tools: list[dict[str, Any]] = AGENT_TOOLS,
    model: str = DEFAULT_MODEL,
    api_key: str | None = None,
    timeout: int = 180,
) -> dict[str, Any]:
    """Call xAI Chat Completions API with tool calling enabled (never logs api_key)."""
    key = api_key or os.environ.get("XAI_API_KEY", "")
    if not key:
        raise RuntimeError("XAI_API_KEY environment variable is not set")

    payload: dict[str, Any] = {
        "model": model,
        "messages": messages,
        "tools": tools,
        "tool_choice": "auto",
        "temperature": 0.3,
    }
    data = json.dumps(payload).encode("utf-8")
    req = urllib.request.Request(
        XAI_API_URL,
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
            return json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        err_body = exc.read().decode("utf-8", errors="replace")[:500]
        raise RuntimeError(f"xAI API HTTP {exc.code}: {err_body}") from None


def _safe_workdir_path(workdir: Path, rel_path: str) -> Path:
    """Resolve rel_path strictly inside workdir, preventing path traversal."""
    candidate = (workdir / rel_path).resolve()
    root = workdir.resolve()
    if candidate != root and root not in candidate.parents:
        raise ValueError(f"Path escapes workdir: {rel_path}")
    return candidate


def _encode_image_for_vision(img_path: Path, max_dim: int = 1080) -> str:
    """Load an image, downscale cleanly if larger than max_dim, and return JPEG data URI."""
    import generate_and_render as gar

    with Image.open(img_path) as im:
        rgb = im.convert("RGB")
        w, h = rgb.size
        scale = min(1.0, max_dim / max(w, h, 1))
        if scale < 1.0:
            rgb = rgb.resize((max(2, int(round(w * scale))), max(2, int(round(h * scale)))), Image.Resampling.LANCZOS)
        buf = io.BytesIO()
        rgb.save(buf, format="JPEG", quality=88)
        return gar._bytes_to_data_uri(buf.getvalue(), "image/jpeg")


def run_stage2_agent_renderer(
    src_path: Path,
    out_mp4: Path,
    *,
    event_json: dict[str, Any] | None = None,
    motion_hooks: list[str] | None = None,
    max_turns: int = DEFAULT_MAX_TURNS,
    model: str = DEFAULT_MODEL,
    save_script: str | None = None,
    save_debug_overlay: str | None = None,
    save_contact_sheet: str | None = None,
    chat_fn: Callable[..., dict[str, Any]] = call_xai_chat_tools,
) -> dict[str, Any]:
    """
    Run Connector's multi-turn Python + visual-inspection agent loop in an isolated
    temp workdir until finish_render() validates output.mp4 or max_turns is reached.
    """
    import generate_and_render as gar

    t0 = time.monotonic()
    usage_acc = gar._UsageAccumulator()
    out_mp4 = out_mp4.resolve()
    out_mp4.parent.mkdir(parents=True, exist_ok=True)

    clean_uri, src_w, src_h = gar._image_to_data_uri(src_path)
    target_w, target_h = target_dimensions(src_w, src_h)

    with tempfile.TemporaryDirectory(prefix="hee_agent_") as tmp:
        workdir = Path(tmp)
        local_src = workdir / "source_flyer.jpg"
        shutil.copy2(src_path, local_src)

        user_intro = (
            f"Animate 'source_flyer.jpg' ({src_w}x{src_h} source -> {target_w}x{target_h} target canvas, "
            f"6.0s @ 30fps = 180 frames, H.264 yuv420p +faststart -> 'output.mp4').\n"
            "Start with Step 1: write and run 'inspect_flyer.py' to measure actual element pixels "
            "and generate 'debug_overlay.jpg', then call inspect_image('debug_overlay.jpg')."
        )
        if event_json:
            user_intro += f"\nEvent context: {json.dumps(event_json)[:1200]}"
        if motion_hooks:
            hooks_clean = [str(h).strip() for h in motion_hooks if str(h).strip()]
            if hooks_clean:
                user_intro += "\nArt-director motion hooks to animate (confined strictly to each element): " + "; ".join(hooks_clean)

        messages: list[dict[str, Any]] = [
            {"role": "system", "content": STAGE2_SYSTEM_PROMPT},
            {
                "role": "user",
                "content": [
                    {"type": "image_url", "image_url": {"url": clean_uri, "detail": "high"}},
                    {"type": "text", "text": user_intro},
                ],
            },
        ]

        finished = False
        final_validation: dict[str, Any] = {}
        final_summary = ""
        last_render_seconds = 0.0
        tool_calls_log: list[dict[str, Any]] = []
        turns_used = 0
        last_render_script = ""

        for turn in range(1, max_turns + 1):
            turns_used = turn
            print(f"[stage2 turn {turn}/{max_turns}] Calling {model}...", file=sys.stderr, flush=True)
            t_api = time.monotonic()
            resp = chat_fn(messages, tools=AGENT_TOOLS, model=model)
            print(f"[stage2 turn {turn}/{max_turns}] Responded in {time.monotonic() - t_api:.1f}s", file=sys.stderr, flush=True)
            usage_acc.add(resp.get("usage") or {})

            msg = resp["choices"][0]["message"]
            tool_calls = msg.get("tool_calls") or []
            assistant_entry: dict[str, Any] = {
                "role": "assistant",
                "content": msg.get("content") or "",
            }
            if tool_calls:
                assistant_entry["tool_calls"] = tool_calls
            messages.append(assistant_entry)

            if not tool_calls:
                messages.append({
                    "role": "user",
                    "content": (
                        "Use your tools (run_python, inspect_image, finish_render) to complete "
                        "the workflow and validate 'output.mp4'."
                    ),
                })
                continue

            pending_vision_images: list[tuple[str, str]] = []

            for tc in tool_calls:
                tc_id = tc.get("id") or f"call_{turn}"
                fn_info = tc.get("function") or {}
                fn_name = fn_info.get("name", "")
                raw_args = fn_info.get("arguments") or "{}"
                try:
                    args = json.loads(raw_args) if isinstance(raw_args, str) else dict(raw_args)
                except Exception as exc:
                    tool_result = {"ok": False, "error": f"Invalid JSON arguments: {exc}"}
                    messages.append({"role": "tool", "tool_call_id": tc_id, "content": json.dumps(tool_result)})
                    continue

                if fn_name == "run_python":
                    filename = str(args.get("filename") or "script.py")
                    code = str(args.get("code") or "")
                    cli_args = [str(a) for a in (args.get("args") or [])]
                    timeout_s = min(150, max(10, int(args.get("timeout_s") or 120)))

                    try:
                        script_path = _safe_workdir_path(workdir, filename)
                    except ValueError as exc:
                        tool_result = {"ok": False, "error": str(exc)}
                        messages.append({"role": "tool", "tool_call_id": tc_id, "content": json.dumps(tool_result)})
                        continue

                    violations = gar.check_script_safety(code)
                    if violations:
                        tool_result = {
                            "ok": False,
                            "error": "Static safety check failed",
                            "violations": violations,
                        }
                        tool_calls_log.append({"turn": turn, "tool": "run_python", "filename": filename, "ok": False, "reason": "safety"})
                        messages.append({"role": "tool", "tool_call_id": tc_id, "content": json.dumps(tool_result)})
                        continue

                    script_path.parent.mkdir(parents=True, exist_ok=True)
                    script_path.write_text(code, encoding="utf-8")
                    if "render" in filename.lower():
                        last_render_script = code

                    env = gar.build_scrubbed_env(str(local_src), str(workdir / "output.mp4"))
                    cmd = [sys.executable, str(script_path), *cli_args]
                    t_run = time.monotonic()
                    try:
                        proc = subprocess.run(
                            cmd,
                            env=env,
                            capture_output=True,
                            text=True,
                            timeout=timeout_s,
                            cwd=str(workdir),
                        )
                        elapsed = round(time.monotonic() - t_run, 2)
                        ok = proc.returncode == 0
                        stdout_tail = (proc.stdout or "")[-2500:]
                        stderr_tail = (proc.stderr or "")[-2000:]
                        exit_code = proc.returncode
                    except subprocess.TimeoutExpired:
                        elapsed = round(time.monotonic() - t_run, 2)
                        ok = False
                        stdout_tail = ""
                        stderr_tail = f"Timed out after {timeout_s}s. Vectorize NumPy loops so rendering completes in < 40s."
                        exit_code = -1

                    if "render" in filename.lower() and "--preview" not in cli_args and ok:
                        last_render_seconds = elapsed

                    created = sorted(
                        str(p.relative_to(workdir))
                        for p in workdir.iterdir()
                        if p.is_file() and p.name != "source_flyer.jpg"
                    )
                    print(
                        f"[stage2 turn {turn}] run_python({filename}, args={cli_args}) -> ok={ok} ({elapsed}s)",
                        file=sys.stderr,
                        flush=True,
                    )
                    tool_result = {
                        "ok": ok,
                        "exit_code": exit_code,
                        "elapsed_s": elapsed,
                        "stdout": stdout_tail,
                        "stderr": stderr_tail,
                        "files_in_workdir": created,
                    }
                    tool_calls_log.append({
                        "turn": turn,
                        "tool": "run_python",
                        "filename": filename,
                        "args": cli_args,
                        "ok": ok,
                        "elapsed_s": elapsed,
                    })
                    messages.append({"role": "tool", "tool_call_id": tc_id, "content": json.dumps(tool_result)})

                elif fn_name == "inspect_image":
                    rel = str(args.get("path") or "")
                    try:
                        img_path = _safe_workdir_path(workdir, rel)
                        if not img_path.is_file():
                            raise FileNotFoundError(f"Image not found in workdir: {rel}")
                        uri = _encode_image_for_vision(img_path)
                        pending_vision_images.append((rel, uri))
                        tool_result = {
                            "ok": True,
                            "path": rel,
                            "note": "Image attached in the immediately following user message for visual inspection.",
                        }
                        tool_calls_log.append({"turn": turn, "tool": "inspect_image", "path": rel, "ok": True})
                        print(f"[stage2 turn {turn}] inspect_image({rel}) -> attached", file=sys.stderr, flush=True)
                    except Exception as exc:
                        tool_result = {"ok": False, "error": str(exc)}
                        tool_calls_log.append({"turn": turn, "tool": "inspect_image", "path": rel, "ok": False})
                    messages.append({"role": "tool", "tool_call_id": tc_id, "content": json.dumps(tool_result)})

                elif fn_name == "finish_render":
                    rel_mp4 = str(args.get("mp4_path") or "output.mp4")
                    summary = str(args.get("summary") or "")
                    try:
                        cand_mp4 = _safe_workdir_path(workdir, rel_mp4)
                        val = gar.validate_mp4(cand_mp4)
                        shutil.copy2(cand_mp4, out_mp4)
                        final_validation = val
                        final_summary = summary
                        finished = True
                        tool_result = {"ok": True, "validation": val}
                        tool_calls_log.append({"turn": turn, "tool": "finish_render", "mp4_path": rel_mp4, "ok": True})
                        print(f"[stage2 turn {turn}] finish_render({rel_mp4}) -> VALID ({val['size_mb']} MB)", file=sys.stderr, flush=True)
                    except Exception as exc:
                        tool_result = {"ok": False, "error": f"MP4 validation failed: {exc}"}
                        tool_calls_log.append({"turn": turn, "tool": "finish_render", "mp4_path": rel_mp4, "ok": False, "error": str(exc)})
                        print(f"[stage2 turn {turn}] finish_render({rel_mp4}) -> FAILED: {exc}", file=sys.stderr, flush=True)
                    messages.append({"role": "tool", "tool_call_id": tc_id, "content": json.dumps(tool_result)})

                else:
                    tool_result = {"ok": False, "error": f"Unknown tool: {fn_name}"}
                    messages.append({"role": "tool", "tool_call_id": tc_id, "content": json.dumps(tool_result)})

            if finished:
                if save_script:
                    script_src = last_render_script
                    if not script_src:
                        for name in ("render.py", "render_promo.py"):
                            p = workdir / name
                            if p.is_file():
                                script_src = p.read_text(encoding="utf-8")
                                break
                    if script_src:
                        sp = Path(save_script)
                        sp.parent.mkdir(parents=True, exist_ok=True)
                        sp.write_text(script_src, encoding="utf-8")
                if save_debug_overlay:
                    ov = workdir / "debug_overlay.jpg"
                    if not ov.is_file():
                        for p in sorted(workdir.glob("*overlay*")):
                            if p.suffix.lower() in {".jpg", ".jpeg", ".png"}:
                                ov = p
                                break
                    if ov.is_file():
                        dp = Path(save_debug_overlay)
                        dp.parent.mkdir(parents=True, exist_ok=True)
                        shutil.copy2(ov, dp)
                if save_contact_sheet:
                    cs = workdir / "contact_sheet.jpg"
                    if not cs.is_file():
                        for p in sorted(workdir.glob("*contact*")):
                            if p.suffix.lower() in {".jpg", ".jpeg", ".png"}:
                                cs = p
                                break
                    if cs.is_file():
                        cp = Path(save_contact_sheet)
                        cp.parent.mkdir(parents=True, exist_ok=True)
                        shutil.copy2(cs, cp)
                break

            if pending_vision_images:
                content_parts: list[dict[str, Any]] = []
                names = []
                for rel, uri in pending_vision_images:
                    names.append(rel)
                    content_parts.append({"type": "image_url", "image_url": {"url": uri, "detail": "high"}})
                content_parts.append({
                    "type": "text",
                    "text": (
                        f"Attached visual inspection image(s): {', '.join(names)}. "
                        "Inspect every crosshair, circle, mask, highlight, and text block carefully. "
                        "Fix any misalignment or faintness before finalizing!"
                    ),
                })
                messages.append({"role": "user", "content": content_parts})

        if not finished:
            raise RuntimeError(f"Stage 2 agent did not complete a valid render within {max_turns} turns.")

    total_elapsed = round(time.monotonic() - t0, 2)
    usage_dict = usage_acc.to_dict()
    return {
        "stage": "python_agent",
        "ok": True,
        "out_path": str(out_mp4),
        "model": model,
        "turns": turns_used,
        "render_seconds": last_render_seconds,
        "elapsed_seconds": total_elapsed,
        "tokens": usage_dict["tokens"],
        "cost_in_usd_ticks": usage_dict["cost_in_usd_ticks"],
        "cost_usd": usage_dict["cost_usd"],
        "validation": final_validation,
        "summary": final_summary,
        "effects_summary": gar.extract_effects_summary(last_render_script) if last_render_script else [],
        "tool_calls": tool_calls_log,
    }
