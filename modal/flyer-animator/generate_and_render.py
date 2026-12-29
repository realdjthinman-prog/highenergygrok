#!/usr/bin/env python3
"""
Standalone bespoke flyer animation generator & sandboxed renderer.

Pipeline:
  1. Generate a cover-cropped target-canvas coordinate-grid reference image.
  2. Pass 1: Call xAI Grok Vision (grok-4.3) with the clean flyer + coordinate grid
     to write a bespoke Python/Pillow/NumPy/ffmpeg animation script (v1).
  3. Static safety check + fast 4-frame preview render -> 2x2 contact sheet.
  4. Pass 2 (Visual Self-Review, enabled by default): Send the original flyer,
     coordinate grid, v1 2x2 contact sheet, and v1 code back to grok-4.3 Vision to
     critique alignment, contrast/punch, and text crispness, producing a polished v2.
  5. Execute v2 in a scrubbed, timeout-bounded subprocess (zero API keys exposed),
     validate the 180-frame H.264 +faststart MP4 (with clean fallback to v1 if needed),
     and optionally upload to Cloudflare R2.
"""

from __future__ import annotations

import argparse
import ast
import base64
import io
import json
import mimetypes
import os
import re
import struct
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any, Callable

import numpy as np
from PIL import Image, ImageDraw, ImageFont

from prompt import (
    SYSTEM_PROMPT,
    build_user_prompt,
    build_visual_critique_prompt,
    target_dimensions,
)
from r2_upload import upload_mp4

XAI_API_URL = "https://api.x.ai/v1/chat/completions"
DEFAULT_MODEL = "grok-4.3"
CHILD_TIMEOUT_SECONDS = 90
PREVIEW_TIMEOUT_SECONDS = 45
PREVIEW_LABELS = ["t = 0.5s", "t = 1.7s", "t = 3.3s", "t = 4.8s"]
PREVIEW_TIMESTAMPS = [0.5, 1.7, 3.3, 4.8]

# Published grok-4.3 fallback pricing (USD per 1M tokens) if cost_in_usd_ticks is absent
FALLBACK_PRICE_INPUT = 1.25 / 1_000_000
FALLBACK_PRICE_CACHED = 0.20 / 1_000_000
FALLBACK_PRICE_OUTPUT = 2.50 / 1_000_000

# Explicit allowlist of top-level modules permitted inside Grok-generated scripts
ALLOWED_IMPORTS = frozenset({
    "argparse",
    "collections",
    "colorsys",
    "dataclasses",
    "functools",
    "itertools",
    "json",
    "math",
    "numpy",
    "os",
    "pathlib",
    "PIL",
    "random",
    "struct",
    "subprocess",
    "sys",
    "tempfile",
    "time",
    "typing",
})

FORBIDDEN_IMPORTS = frozenset({
    "urllib",
    "requests",
    "httpx",
    "http",
    "socket",
    "ssl",
    "ftplib",
    "smtplib",
    "ctypes",
    "shutil",
    "webbrowser",
    "boto3",
    "botocore",
    "paramiko",
    "multiprocessing",
    "asyncio",
    "aiohttp",
    "importlib",
    "pickle",
    "marshal",
    "pty",
    "signal",
})

FORBIDDEN_CALL_NAMES = frozenset({
    "eval",
    "exec",
    "compile",
    "__import__",
})

FORBIDDEN_ATTR_CALLS = {
    ("os", "system"),
    ("os", "popen"),
    ("os", "execl"),
    ("os", "execle"),
    ("os", "execlp"),
    ("os", "execlpe"),
    ("os", "execv"),
    ("os", "execve"),
    ("os", "execvp"),
    ("os", "execvpe"),
    ("os", "spawnl"),
    ("os", "spawnv"),
    ("os", "remove"),
    ("os", "unlink"),
    ("os", "rmdir"),
    ("os", "removedirs"),
    ("shutil", "rmtree"),
    ("pathlib", "unlink"),
}

SAFE_ENV_KEYS = (
    "PATH",
    "HOME",
    "TMPDIR",
    "TEMP",
    "TMP",
    "LANG",
    "LC_ALL",
    "OMP_NUM_THREADS",
    "OPENBLAS_NUM_THREADS",
    "MKL_NUM_THREADS",
    "PYTHONUTF8",
)


def _load_font(size: int = 18) -> ImageFont.ImageFont | ImageFont.FreeTypeFont:
    """Load a crisp sans-serif font if available, else Pillow's sized default."""
    for candidate in (
        "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
        "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf",
    ):
        if os.path.isfile(candidate):
            try:
                return ImageFont.truetype(candidate, size=size)
            except OSError:
                pass
    try:
        return ImageFont.load_default(size=size)
    except TypeError:
        return ImageFont.load_default()


def cover_crop_image(img: Image.Image, target_w: int, target_h: int) -> Image.Image:
    """Cover-crop an image cleanly to exact (target_w, target_h) without distortion."""
    rgb = img.convert("RGB")
    src_w, src_h = rgb.size
    scale = max(target_w / max(src_w, 1), target_h / max(src_h, 1))
    new_w = max(target_w, int(round(src_w * scale)))
    new_h = max(target_h, int(round(src_h * scale)))
    resized = rgb.resize((new_w, new_h), Image.Resampling.LANCZOS)
    left = (new_w - target_w) // 2
    top = (new_h - target_h) // 2
    return resized.crop((left, top, left + target_w, top + target_h))


def make_coordinate_grid_image(
    src_path: str | Path,
    target_w: int = 1080,
    target_h: int = 1350,
) -> bytes:
    """
    Create a cover-cropped target-canvas copy of the flyer with a crisp 0.1-0.9
    normalized + pixel coordinate grid overlaid (cyan X lines, yellow Y lines).
    Returns JPEG bytes.
    """
    with Image.open(src_path) as raw:
        base = cover_crop_image(raw, target_w, target_h).convert("RGBA")

    overlay = Image.new("RGBA", (target_w, target_h), (0, 0, 0, 0))
    draw = ImageDraw.Draw(overlay)
    font = _load_font(16)

    # Minor 0.05 subdivisions
    for step in range(1, 20):
        if step % 2 == 0:
            continue
        frac = step * 0.05
        x = int(round(frac * target_w))
        y = int(round(frac * target_h))
        draw.line([(x, 0), (x, target_h)], fill=(0, 255, 255, 55), width=1)
        draw.line([(0, y), (target_w, y)], fill=(255, 235, 0, 55), width=1)

    # Major 0.1..0.9 lines + edge coordinate pills
    for i in range(1, 10):
        frac = i / 10.0
        x = int(round(frac * target_w))
        y = int(round(frac * target_h))

        # Vertical X line (cyan)
        draw.line([(x, 0), (x, target_h)], fill=(0, 245, 255, 165), width=2)
        x_label = f"{frac:.1f} ({x})"
        bbox = draw.textbbox((0, 0), x_label, font=font)
        tw, th = bbox[2] - bbox[0], bbox[3] - bbox[1]
        px = max(2, min(target_w - tw - 10, x - tw // 2 - 4))
        for py in (4, target_h - th - 12):
            draw.rounded_rectangle([px, py, px + tw + 8, py + th + 6], radius=4, fill=(0, 0, 0, 195))
            draw.text((px + 4, py + 2), x_label, fill=(0, 255, 255, 255), font=font)

        # Horizontal Y line (yellow)
        draw.line([(0, y), (target_w, y)], fill=(255, 235, 0, 165), width=2)
        y_label = f"{frac:.1f} ({y})"
        bbox = draw.textbbox((0, 0), y_label, font=font)
        tw, th = bbox[2] - bbox[0], bbox[3] - bbox[1]
        py = max(2, min(target_h - th - 10, y - th // 2 - 3))
        for px in (4, target_w - tw - 12):
            draw.rounded_rectangle([px, py, px + tw + 8, py + th + 6], radius=4, fill=(0, 0, 0, 195))
            draw.text((px + 4, py + 2), y_label, fill=(255, 240, 0, 255), font=font)

    combined = Image.alpha_composite(base, overlay).convert("RGB")
    buf = io.BytesIO()
    combined.save(buf, format="JPEG", quality=88)
    return buf.getvalue()


def build_contact_sheet(
    frame_paths: list[Path],
    labels: list[str] | None = None,
    quad_w: int = 540,
    quad_h: int = 675,
) -> bytes:
    """
    Stitch 4 preview frame images into a crisp labeled 2x2 JPEG contact sheet
    for Grok Vision self-critique.
    """
    if len(frame_paths) < 4:
        raise ValueError(f"Expected 4 preview frames for 2x2 contact sheet, got {len(frame_paths)}")

    lbls = labels or PREVIEW_LABELS
    gap = 6
    sheet_w = quad_w * 2 + gap
    sheet_h = quad_h * 2 + gap
    sheet = Image.new("RGB", (sheet_w, sheet_h), (24, 24, 28))
    draw = ImageDraw.Draw(sheet)
    font = _load_font(22)

    positions = [
        (0, 0),
        (quad_w + gap, 0),
        (0, quad_h + gap),
        (quad_w + gap, quad_h + gap),
    ]

    for idx, (ox, oy) in enumerate(positions):
        with Image.open(frame_paths[idx]) as im:
            tile = cover_crop_image(im, quad_w, quad_h)
        sheet.paste(tile, (ox, oy))
        text = lbls[idx] if idx < len(lbls) else f"frame {idx}"
        bbox = draw.textbbox((0, 0), text, font=font)
        tw, th = bbox[2] - bbox[0], bbox[3] - bbox[1]
        draw.rounded_rectangle(
            [ox + 10, oy + 10, ox + 10 + tw + 16, oy + 10 + th + 12],
            radius=6,
            fill=(0, 0, 0),
            outline=(255, 220, 0),
            width=2,
        )
        draw.text((ox + 18, oy + 14), text, fill=(255, 245, 160), font=font)

    buf = io.BytesIO()
    sheet.save(buf, format="JPEG", quality=88)
    return buf.getvalue()


def _bytes_to_data_uri(data: bytes, mime: str = "image/jpeg") -> str:
    return f"data:{mime};base64,{base64.b64encode(data).decode('ascii')}"


def extract_python_code(text: str) -> str:
    """Extract Python source code from a model response (fenced or raw)."""
    if not text or not text.strip():
        raise ValueError("Model returned empty response")

    fence = chr(96) * 3
    py_blocks = re.findall(fence + r"python\s*\n(.*?)" + fence, text, flags=re.DOTALL | re.IGNORECASE)
    if py_blocks:
        return max(py_blocks, key=len).strip() + "\n"

    any_blocks = re.findall(fence + r"[a-zA-Z0-9_-]*\s*\n(.*?)" + fence, text, flags=re.DOTALL)
    if any_blocks:
        return max(any_blocks, key=len).strip() + "\n"

    stripped = text.strip()
    if any(tok in stripped for tok in ("import ", "def ", "ffmpeg")):
        return stripped + "\n"

    raise ValueError("Could not find Python code in model response")


def extract_effects_summary(code: str) -> list[str]:
    """Extract bulleted effect descriptions from the script's top docstring."""
    try:
        tree = ast.parse(code)
        doc = ast.get_docstring(tree) or ""
    except SyntaxError:
        doc = ""
    bullets = []
    for line in doc.splitlines():
        s = line.strip()
        if s.startswith(("- ", "* ")):
            bullets.append(s[2:].strip())
    return bullets


def check_script_safety(code: str) -> list[str]:
    """
    Perform AST-based static safety checks on a generated Python script.
    Returns a list of violation messages (empty list == safe).
    """
    violations: list[str] = []
    try:
        tree = ast.parse(code)
    except SyntaxError as exc:
        return [f"SyntaxError at line {exc.lineno}: {exc.msg}"]

    aliases: dict[str, str] = {}

    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            for alias in node.names:
                top = alias.name.split(".")[0]
                local_name = alias.asname or top
                aliases[local_name] = top
                if top in FORBIDDEN_IMPORTS or top not in ALLOWED_IMPORTS:
                    violations.append(f"Forbidden import: {alias.name}")

        elif isinstance(node, ast.ImportFrom):
            mod = (node.module or "").split(".")[0]
            if not mod or mod in FORBIDDEN_IMPORTS or mod not in ALLOWED_IMPORTS:
                violations.append(f"Forbidden import-from: {node.module}")
            for alias in node.names:
                local_name = alias.asname or alias.name
                if (mod, alias.name) in FORBIDDEN_ATTR_CALLS:
                    violations.append(f"Forbidden imported symbol: {mod}.{alias.name}")
                aliases[local_name] = f"{mod}.{alias.name}"

        elif isinstance(node, ast.Call):
            func = node.func
            if isinstance(func, ast.Name):
                if func.id in FORBIDDEN_CALL_NAMES:
                    violations.append(f"Forbidden builtin call: {func.id}()")
                resolved = aliases.get(func.id, "")
                if resolved in {
                    "subprocess.Popen",
                    "subprocess.run",
                    "subprocess.call",
                    "subprocess.check_call",
                    "subprocess.check_output",
                }:
                    _check_subprocess_call(node, violations)

            elif isinstance(func, ast.Attribute) and isinstance(func.value, ast.Name):
                owner = aliases.get(func.value.id, func.value.id)
                if (owner, func.attr) in FORBIDDEN_ATTR_CALLS:
                    violations.append(f"Forbidden call: {owner}.{func.attr}()")
                if owner == "subprocess" and func.attr in {
                    "Popen",
                    "run",
                    "call",
                    "check_call",
                    "check_output",
                }:
                    _check_subprocess_call(node, violations)
                if func.attr == "rmtree":
                    violations.append("Forbidden call: *.rmtree()")

    return violations


def _check_subprocess_call(node: ast.Call, violations: list[str]) -> None:
    """Ensure subprocess calls do not use shell=True and target ffmpeg/ffprobe."""
    for kw in node.keywords:
        if kw.arg == "shell" and isinstance(kw.value, ast.Constant) and kw.value.value is True:
            violations.append("Forbidden subprocess call with shell=True")

    if node.args:
        first = node.args[0]
        if isinstance(first, (ast.List, ast.Tuple)) and first.elts:
            exe = first.elts[0]
            if isinstance(exe, ast.Constant) and isinstance(exe.value, str):
                base = Path(exe.value).name
                if base not in {"ffmpeg", "ffprobe"}:
                    violations.append(f"Subprocess executable must be ffmpeg/ffprobe, got: {exe.value}")
        elif isinstance(first, ast.Constant) and isinstance(first.value, str):
            violations.append("Subprocess command must be an arg list targeting ffmpeg, not a raw string")


def build_scrubbed_env(src_path: str, out_path: str, base_env: dict[str, str] | None = None) -> dict[str, str]:
    """
    Build a minimal, secret-free environment for the child render subprocess.
    Explicitly strips XAI_API_KEY, R2_*, AWS_*, ANIMATOR_*, and all other secrets.
    """
    source = base_env if base_env is not None else dict(os.environ)
    clean: dict[str, str] = {}
    for key in SAFE_ENV_KEYS:
        if key in source:
            clean[key] = source[key]
    clean.setdefault("PATH", "/usr/local/bin:/usr/bin:/bin")
    clean.setdefault("OMP_NUM_THREADS", "2")
    clean.setdefault("OPENBLAS_NUM_THREADS", "2")
    clean["SRC_PATH"] = str(src_path)
    clean["OUT_PATH"] = str(out_path)
    return clean


def check_mp4_faststart(mp4_path: str | Path) -> bool:
    """Return True if the MP4 top-level 'moov' atom appears before 'mdat' (+faststart)."""
    moov_pos: int | None = None
    mdat_pos: int | None = None
    with open(mp4_path, "rb") as f:
        pos = 0
        while True:
            header = f.read(8)
            if len(header) < 8:
                break
            size, atom_type = struct.unpack(">I4s", header)
            if size == 1:
                ext = f.read(8)
                if len(ext) < 8:
                    break
                size = struct.unpack(">Q", ext)[0]
            elif size == 0:
                size = os.path.getsize(mp4_path) - pos
            if atom_type == b"moov" and moov_pos is None:
                moov_pos = pos
            elif atom_type == b"mdat" and mdat_pos is None:
                mdat_pos = pos
            if moov_pos is not None and mdat_pos is not None:
                break
            if size < 8:
                break
            pos += size
            f.seek(pos)
    return moov_pos is not None and mdat_pos is not None and moov_pos < mdat_pos


def sample_mp4_frames(mp4_path: str | Path, timestamps: list[float], width: int, height: int) -> list[np.ndarray]:
    """Decode specific timestamps from an MP4 into RGB uint8 NumPy arrays."""
    frames: list[np.ndarray] = []
    sw = min(width, 270)
    sh = max(2, int(round(sw * height / max(width, 1) / 2.0) * 2))
    for ts in timestamps:
        cmd = [
            "ffmpeg",
            "-v", "error",
            "-ss", f"{ts:.3f}",
            "-i", str(mp4_path),
            "-frames:v", "1",
            "-vf", f"scale={sw}:{sh}",
            "-f", "rawvideo",
            "-pix_fmt", "rgb24",
            "-",
        ]
        res = subprocess.run(cmd, capture_output=True, timeout=15)
        expected = sw * sh * 3
        if res.returncode == 0 and len(res.stdout) == expected:
            frames.append(np.frombuffer(res.stdout, dtype=np.uint8).reshape((sh, sw, 3)))
    return frames


def validate_mp4(mp4_path: str | Path, *, min_size_bytes: int = 50_000) -> dict[str, Any]:
    """
    Validate rendered MP4 via ffprobe, faststart atom order, and frame motion sampling.
    Raises ValueError if any critical check fails.
    """
    path = Path(mp4_path)
    if not path.is_file():
        raise ValueError(f"Output MP4 does not exist: {path}")

    size_bytes = path.stat().st_size
    if size_bytes < min_size_bytes:
        raise ValueError(f"Output MP4 is suspiciously small ({size_bytes} bytes)")

    probe_cmd = [
        "ffprobe",
        "-v", "error",
        "-show_streams",
        "-show_format",
        "-of", "json",
        str(path),
    ]
    probe = subprocess.run(probe_cmd, capture_output=True, text=True, timeout=20)
    if probe.returncode != 0:
        raise ValueError(f"ffprobe failed: {probe.stderr.strip()}")

    info = json.loads(probe.stdout)
    v_streams = [s for s in info.get("streams", []) if s.get("codec_type") == "video"]
    if not v_streams:
        raise ValueError("No video stream found in MP4")

    vs = v_streams[0]
    codec = vs.get("codec_name")
    pix_fmt = vs.get("pix_fmt")
    width = int(vs.get("width", 0))
    height = int(vs.get("height", 0))
    duration = float(info.get("format", {}).get("duration") or vs.get("duration") or 0.0)

    if codec != "h264":
        raise ValueError(f"Expected h264 video codec, got {codec!r}")
    if pix_fmt != "yuv420p":
        raise ValueError(f"Expected yuv420p pixel format, got {pix_fmt!r}")
    if not (5.5 <= duration <= 6.5):
        raise ValueError(f"Expected ~6.0s duration, got {duration:.3f}s")
    if width < 320 or height < 320:
        raise ValueError(f"Unexpectedly small video dimensions: {width}x{height}")

    faststart = check_mp4_faststart(path)
    if not faststart:
        raise ValueError("MP4 is missing +faststart (moov atom must precede mdat)")

    timestamps = [0.0, 0.35, 1.5, 3.0, 4.5, max(0.0, duration - 0.05)]
    frames = sample_mp4_frames(path, timestamps, width, height)
    if len(frames) < 4:
        raise ValueError(f"Could not decode enough frames for motion check (got {len(frames)})")

    deltas = [
        float(np.mean(np.abs(frames[i + 1].astype(np.float32) - frames[i].astype(np.float32))))
        for i in range(len(frames) - 2)
    ]
    interior_deltas = deltas[1:] if len(deltas) > 1 else deltas
    mean_motion = float(np.mean(deltas)) if deltas else 0.0
    max_motion = float(np.max(deltas)) if deltas else 0.0
    interior_max = float(np.max(interior_deltas)) if interior_deltas else 0.0
    wrap_delta = float(np.mean(np.abs(frames[-1].astype(np.float32) - frames[0].astype(np.float32))))

    if interior_max < 0.15 or mean_motion < 0.20:
        raise ValueError(
            f"Video appears static (interior_max={interior_max:.4f}, mean={mean_motion:.4f})"
        )
    if wrap_delta > 18.0:
        raise ValueError(
            f"Loop wrap jump is too large (frame_end vs frame_0 delta={wrap_delta:.2f} > 18.0)"
        )

    return {
        "codec": codec,
        "pix_fmt": pix_fmt,
        "width": width,
        "height": height,
        "duration": round(duration, 3),
        "faststart": faststart,
        "size_bytes": size_bytes,
        "size_mb": round(size_bytes / (1024 * 1024), 3),
        "mean_frame_delta": round(mean_motion, 3),
        "max_frame_delta": round(max_motion, 3),
        "wrap_delta": round(wrap_delta, 3),
    }


def _image_to_data_uri(image_path: Path) -> tuple[str, int, int]:
    """Read image dimensions and return a base64 data URI."""
    with Image.open(image_path) as im:
        width, height = im.size
    mime, _ = mimetypes.guess_type(str(image_path))
    if not mime or not mime.startswith("image/"):
        mime = "image/jpeg"
    b64 = base64.b64encode(image_path.read_bytes()).decode("ascii")
    return f"data:{mime};base64,{b64}", width, height


def _resolve_source_image(src: str, tmp_dir: Path) -> Path:
    """Resolve local file path or download an http(s) URL to tmp_dir."""
    if src.startswith(("http://", "https://")):
        req = urllib.request.Request(src, headers={"User-Agent": "HEE-Flyer-Animator/1.1"})
        with urllib.request.urlopen(req, timeout=30) as resp:
            ctype = resp.headers.get("Content-Type", "image/jpeg").split(";")[0].strip()
            ext = mimetypes.guess_extension(ctype) or ".jpg"
            dest = tmp_dir / f"source_flyer{ext}"
            dest.write_bytes(resp.read())
            return dest
    path = Path(src)
    if not path.is_file():
        raise FileNotFoundError(f"Source flyer not found: {path}")
    return path


def _compute_usage_cost(usage: dict[str, Any]) -> tuple[float, int | None]:
    """
    Compute USD cost from xAI usage payload.
    Prefers exact usage['cost_in_usd_ticks'] (1 USD = 1e10 ticks) when present.
    """
    ticks = usage.get("cost_in_usd_ticks")
    if isinstance(ticks, (int, float)) and ticks >= 0:
        return float(ticks) / 1e10, int(ticks)

    prompt_tokens = int(usage.get("prompt_tokens", 0) or 0)
    cached_tokens = int(
        (usage.get("prompt_tokens_details") or {}).get("cached_tokens", 0) or 0
    )
    uncached_prompt = max(0, prompt_tokens - cached_tokens)
    completion_tokens = int(usage.get("completion_tokens", 0) or 0)
    reasoning_tokens = int(
        (usage.get("completion_tokens_details") or {}).get("reasoning_tokens", 0) or 0
    )
    billed_out = max(completion_tokens, reasoning_tokens)
    usd = (
        uncached_prompt * FALLBACK_PRICE_INPUT
        + cached_tokens * FALLBACK_PRICE_CACHED
        + billed_out * FALLBACK_PRICE_OUTPUT
    )
    return usd, None


class _UsageAccumulator:
    """Tracks token counts, exact ticks, USD cost, and attempts for a pass."""

    def __init__(self) -> None:
        self.prompt_tokens = 0
        self.cached_tokens = 0
        self.completion_tokens = 0
        self.reasoning_tokens = 0
        self.cost_usd = 0.0
        self.cost_ticks: int | None = 0
        self.attempts = 0

    def add(self, usage: dict[str, Any]) -> None:
        self.attempts += 1
        self.prompt_tokens += int(usage.get("prompt_tokens", 0) or 0)
        self.cached_tokens += int(
            (usage.get("prompt_tokens_details") or {}).get("cached_tokens", 0) or 0
        )
        self.completion_tokens += int(usage.get("completion_tokens", 0) or 0)
        self.reasoning_tokens += int(
            (usage.get("completion_tokens_details") or {}).get("reasoning_tokens", 0) or 0
        )
        usd, ticks = _compute_usage_cost(usage)
        self.cost_usd += usd
        if ticks is not None and self.cost_ticks is not None:
            self.cost_ticks += ticks
        else:
            self.cost_ticks = None

    def to_dict(self) -> dict[str, Any]:
        return {
            "attempts": self.attempts,
            "tokens": {
                "prompt_tokens": self.prompt_tokens,
                "cached_tokens": self.cached_tokens,
                "completion_tokens": self.completion_tokens,
                "reasoning_tokens": self.reasoning_tokens,
            },
            "cost_in_usd_ticks": self.cost_ticks,
            "cost_usd": round(self.cost_usd, 6),
        }


def call_xai_chat(
    messages: list[dict[str, Any]],
    *,
    model: str = DEFAULT_MODEL,
    api_key: str | None = None,
    timeout: int = 180,
) -> dict[str, Any]:
    """Call xAI Chat Completions API using stdlib urllib (never logs api_key)."""
    key = api_key or os.environ.get("XAI_API_KEY", "")
    if not key:
        raise RuntimeError("XAI_API_KEY environment variable is not set")

    payload = {
        "model": model,
        "messages": messages,
        "temperature": 0.35,
    }
    data = json.dumps(payload).encode("utf-8")
    req = urllib.request.Request(
        XAI_API_URL,
        data=data,
        method="POST",
        headers={
            "Content-Type": "application/json",
            "Authorization": f"Bearer {key}",
            "User-Agent": "HEE-Flyer-Animator/1.1",
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        err_body = exc.read().decode("utf-8", errors="replace")[:500]
        raise RuntimeError(f"xAI API HTTP {exc.code}: {err_body}") from None


def run_generated_script(
    script_path: Path,
    src_path: Path,
    out_path: Path,
    timeout: int = CHILD_TIMEOUT_SECONDS,
) -> tuple[bool, str, float]:
    """Execute the generated Python script in a scrubbed subprocess."""
    env = build_scrubbed_env(str(src_path), str(out_path))
    cmd = [sys.executable, str(script_path), "--src", str(src_path), "--out", str(out_path)]
    t0 = time.monotonic()
    try:
        proc = subprocess.run(
            cmd,
            env=env,
            capture_output=True,
            text=True,
            timeout=timeout,
            cwd=str(script_path.parent),
        )
    except subprocess.TimeoutExpired:
        elapsed = time.monotonic() - t0
        return False, f"Script timed out after {timeout}s. Optimize NumPy loops so rendering completes in < 35s.", elapsed

    elapsed = time.monotonic() - t0
    if proc.returncode != 0:
        err_tail = (proc.stderr or proc.stdout or f"Exit code {proc.returncode}")[-2000:]
        return False, f"Script exited with code {proc.returncode}:\n{err_tail}", elapsed
    return True, proc.stdout[-1000:], elapsed


def run_preview_frames(
    script_path: Path,
    src_path: Path,
    preview_dir: Path,
    timeout: int = PREVIEW_TIMEOUT_SECONDS,
) -> tuple[bool, str, list[Path], float]:
    """
    Execute the generated script in fast --preview-frames mode to render 4 check
    frames (t = 0.5s, 1.7s, 3.3s, 4.8s) without running a full 180-frame ffmpeg encode.
    """
    preview_dir.mkdir(parents=True, exist_ok=True)
    for existing in preview_dir.glob("*"):
        if existing.is_file():
            existing.unlink()

    dummy_out = preview_dir / "_preview_fallback.mp4"
    env = build_scrubbed_env(str(src_path), str(dummy_out))
    cmd = [
        sys.executable,
        str(script_path),
        "--src", str(src_path),
        "--out", str(dummy_out),
        "--preview-frames", str(preview_dir),
    ]
    t0 = time.monotonic()
    try:
        proc = subprocess.run(
            cmd,
            env=env,
            capture_output=True,
            text=True,
            timeout=timeout,
            cwd=str(script_path.parent),
        )
    except subprocess.TimeoutExpired:
        elapsed = time.monotonic() - t0
        return False, f"Preview render timed out after {timeout}s.", [], elapsed

    elapsed = time.monotonic() - t0
    if proc.returncode != 0:
        err_tail = (proc.stderr or proc.stdout or f"Exit code {proc.returncode}")[-2000:]
        return False, f"Preview script exited with code {proc.returncode}:\n{err_tail}", [], elapsed

    expected = [preview_dir / f"preview_{i}.jpg" for i in range(4)]
    if all(p.is_file() and p.stat().st_size > 1000 for p in expected):
        return True, "ok", expected, elapsed

    found = sorted(
        p for p in preview_dir.iterdir()
        if p.is_file() and p.suffix.lower() in {".jpg", ".jpeg", ".png"} and p.stat().st_size > 1000
    )
    if len(found) >= 4:
        return True, "ok", found[:4], elapsed

    # Fallback: if script ignored --preview-frames and rendered dummy_out MP4, extract 4 frames
    if dummy_out.is_file() and dummy_out.stat().st_size > 50_000:
        extracted: list[Path] = []
        for idx, ts in enumerate(PREVIEW_TIMESTAMPS):
            fp = preview_dir / f"preview_{idx}.jpg"
            res = subprocess.run(
                ["ffmpeg", "-y", "-v", "error", "-ss", f"{ts:.3f}", "-i", str(dummy_out), "-frames:v", "1", str(fp)],
                capture_output=True,
                timeout=15,
            )
            if res.returncode == 0 and fp.is_file():
                extracted.append(fp)
        if len(extracted) == 4:
            return True, "extracted-from-mp4", extracted, elapsed

    return (
        False,
        f"--preview-frames did not produce 4 JPEG files preview_0.jpg..preview_3.jpg in {preview_dir} (found {len(found)}).",
        [],
        elapsed,
    )


def _store_animation(out_path: Path, *, event_id: str, user_id: str | None = None,
                     recipe: dict[str, Any] | None = None) -> dict[str, Any]:
    """Store ONLY the preview-size <stem>-og.mp4 (+ recipe) in high-energy-media; full size waits for approval."""
    from og_preview import make_s3_client, store_animation_preview

    return store_animation_preview(
        recipe=recipe,
        full_mp4=out_path,
        event_id=event_id,
        user_id=user_id,
        s3=make_s3_client(),
        workdir=Path(out_path).resolve().parent,
    )


def generate_and_render(
    src: str,
    out: str,
    *,
    event_json: dict[str, Any] | None = None,
    max_retries: int = 2,
    save_script: str | None = None,
    save_v1_script: str | None = None,
    save_contact_sheet: str | None = None,
    do_upload_r2: bool = False,
    event_id: str | None = None,
    user_id: str | None = None,
    model: str = DEFAULT_MODEL,
    visual_review: bool = True,
    chat_fn: Callable[..., dict[str, Any]] = call_xai_chat,
) -> dict[str, Any]:
    """
    End-to-end pipeline:
      Coordinate grid -> Pass 1 (Grok Vision v1) -> fast preview contact sheet ->
      Pass 2 (Grok Vision visual self-critique -> v2) -> isolated render ->
      MP4 validation -> optional R2 upload.
    """
    out_path = Path(out).resolve()
    out_path.parent.mkdir(parents=True, exist_ok=True)

    pass1_usage = _UsageAccumulator()
    pass2_usage = _UsageAccumulator()
    preview_seconds = 0.0
    render_seconds = 0.0
    final_code = ""
    v1_code = ""
    validation: dict[str, Any] = {}
    visual_review_used = False
    fallback_to_v1 = False

    with tempfile.TemporaryDirectory(prefix="hee_anim_") as tmp:
        tmp_dir = Path(tmp)
        src_path = _resolve_source_image(src, tmp_dir).resolve()
        clean_data_uri, width, height = _image_to_data_uri(src_path)
        target_w, target_h = target_dimensions(width, height)

        grid_bytes = make_coordinate_grid_image(src_path, target_w=target_w, target_h=target_h)
        grid_data_uri = _bytes_to_data_uri(grid_bytes, "image/jpeg")

        user_text = build_user_prompt(width, height, event_json=event_json, has_grid_image=True)
        pass1_messages: list[dict[str, Any]] = [
            {"role": "system", "content": SYSTEM_PROMPT},
            {
                "role": "user",
                "content": [
                    {"type": "image_url", "image_url": {"url": clean_data_uri, "detail": "high"}},
                    {"type": "image_url", "image_url": {"url": grid_data_uri, "detail": "high"}},
                    {"type": "text", "text": user_text},
                ],
            },
        ]

        max_attempts = 1 + max(0, max_retries)
        last_error = ""
        preview_paths: list[Path] = []

        # ========================= PASS 1 =========================
        for attempt in range(1, max_attempts + 1):
            print(f"[pass1 attempt {attempt}/{max_attempts}] Calling {model}...", file=sys.stderr, flush=True)
            t_api = time.monotonic()
            resp = chat_fn(pass1_messages, model=model)
            print(f"[pass1 attempt {attempt}/{max_attempts}] Model responded in {time.monotonic() - t_api:.1f}s", file=sys.stderr, flush=True)
            pass1_usage.add(resp.get("usage") or {})

            assistant_text = resp["choices"][0]["message"]["content"]
            pass1_messages.append({"role": "assistant", "content": assistant_text})

            try:
                code = extract_python_code(assistant_text)
            except ValueError as exc:
                last_error = str(exc)
                print(f"[pass1 attempt {attempt}/{max_attempts}] Extract failed: {last_error}", file=sys.stderr, flush=True)
                pass1_messages.append({
                    "role": "user",
                    "content": f"Error extracting Python script: {last_error}. Return ONLY a complete runnable Python 3 script in a single python code block.",
                })
                continue

            violations = check_script_safety(code)
            if violations:
                last_error = "Static safety check failed: " + "; ".join(violations)
                print(f"[pass1 attempt {attempt}/{max_attempts}] {last_error}", file=sys.stderr, flush=True)
                pass1_messages.append({
                    "role": "user",
                    "content": (
                        "Your script failed the static safety check:\n- "
                        + "\n- ".join(violations)
                        + "\nFix all violations using ONLY stdlib + numpy + PIL + ffmpeg subprocess, and return the full fixed script."
                    ),
                })
                continue

            script_file = tmp_dir / f"v1_attempt_{attempt}.py"
            script_file.write_text(code, encoding="utf-8")

            if visual_review:
                preview_dir = tmp_dir / f"preview_v1_{attempt}"
                print(f"[pass1 attempt {attempt}/{max_attempts}] Safety passed ({len(code.splitlines())} lines). Rendering 4 preview frames...", file=sys.stderr, flush=True)
                ok, prev_msg, preview_paths, p_elapsed = run_preview_frames(script_file, src_path, preview_dir)
                preview_seconds = p_elapsed
                print(f"[pass1 attempt {attempt}/{max_attempts}] Preview finished ok={ok} in {p_elapsed:.1f}s", file=sys.stderr, flush=True)
                if not ok:
                    last_error = prev_msg
                    pass1_messages.append({
                        "role": "user",
                        "content": (
                            f"Your script failed during --preview-frames execution:\n{prev_msg}\n\n"
                            "Fix the error completely, ensure --preview-frames saves preview_0.jpg..preview_3.jpg, "
                            "and return the full corrected Python 3 script."
                        ),
                    })
                    continue
                v1_code = code
                if save_v1_script:
                    p = Path(save_v1_script)
                    p.parent.mkdir(parents=True, exist_ok=True)
                    p.write_text(v1_code, encoding="utf-8")
                break
            else:
                if out_path.exists():
                    out_path.unlink()
                print(f"[pass1 attempt {attempt}/{max_attempts}] Safety passed ({len(code.splitlines())} lines). Rendering MP4...", file=sys.stderr, flush=True)
                ok, output_msg, elapsed = run_generated_script(script_file, src_path, out_path)
                render_seconds = elapsed
                print(f"[pass1 attempt {attempt}/{max_attempts}] Render finished ok={ok} in {elapsed:.1f}s", file=sys.stderr, flush=True)
                if not ok:
                    last_error = output_msg
                    pass1_messages.append({
                        "role": "user",
                        "content": (
                            f"Your script failed at runtime:\n{output_msg}\n\n"
                            "Fix the error completely and return the full corrected Python 3 script."
                        ),
                    })
                    continue
                try:
                    validation = validate_mp4(out_path)
                except ValueError as exc:
                    last_error = f"MP4 validation failed: {exc}"
                    print(f"[pass1 attempt {attempt}/{max_attempts}] {last_error}", file=sys.stderr, flush=True)
                    pass1_messages.append({
                        "role": "user",
                        "content": (
                            f"The rendered MP4 failed validation: {exc}\n"
                            "Ensure valid H.264 yuv420p, +faststart, ~6.0s duration, visible localized motion, "
                            "and smooth seamless loop wrap. Return the full corrected Python 3 script."
                        ),
                    })
                    continue
                final_code = code
                v1_code = code
                break
        else:
            raise RuntimeError(f"Pass 1 failed after {max_attempts} attempts. Last error: {last_error}")

        # ========================= PASS 2 (VISUAL SELF-CRITIQUE -> v2) =========================
        if visual_review:
            quad_w = target_w // 2
            quad_h = target_h // 2
            contact_bytes = build_contact_sheet(preview_paths, labels=PREVIEW_LABELS, quad_w=quad_w, quad_h=quad_h)
            if save_contact_sheet:
                cp = Path(save_contact_sheet)
                cp.parent.mkdir(parents=True, exist_ok=True)
                cp.write_bytes(contact_bytes)
            contact_data_uri = _bytes_to_data_uri(contact_bytes, "image/jpeg")

            critique_text = build_visual_critique_prompt(target_w, target_h, v1_code)
            pass2_messages: list[dict[str, Any]] = [
                {"role": "system", "content": SYSTEM_PROMPT},
                {
                    "role": "user",
                    "content": [
                        {"type": "image_url", "image_url": {"url": clean_data_uri, "detail": "high"}},
                        {"type": "image_url", "image_url": {"url": grid_data_uri, "detail": "high"}},
                        {"type": "image_url", "image_url": {"url": contact_data_uri, "detail": "high"}},
                        {"type": "text", "text": critique_text},
                    ],
                },
            ]

            v2_ok = False
            v2_last_error = ""
            for attempt in range(1, max_attempts + 1):
                print(f"[pass2 attempt {attempt}/{max_attempts}] Calling {model} for visual self-critique...", file=sys.stderr, flush=True)
                t_api = time.monotonic()
                resp = chat_fn(pass2_messages, model=model)
                print(f"[pass2 attempt {attempt}/{max_attempts}] Model responded in {time.monotonic() - t_api:.1f}s", file=sys.stderr, flush=True)
                pass2_usage.add(resp.get("usage") or {})

                assistant_text = resp["choices"][0]["message"]["content"]
                pass2_messages.append({"role": "assistant", "content": assistant_text})

                try:
                    code = extract_python_code(assistant_text)
                except ValueError as exc:
                    v2_last_error = str(exc)
                    print(f"[pass2 attempt {attempt}/{max_attempts}] Extract failed: {v2_last_error}", file=sys.stderr, flush=True)
                    pass2_messages.append({
                        "role": "user",
                        "content": f"Error extracting v2 Python script: {v2_last_error}. Return ONLY a complete runnable Python 3 script in a single python code block.",
                    })
                    continue

                violations = check_script_safety(code)
                if violations:
                    v2_last_error = "Static safety check failed: " + "; ".join(violations)
                    print(f"[pass2 attempt {attempt}/{max_attempts}] {v2_last_error}", file=sys.stderr, flush=True)
                    pass2_messages.append({
                        "role": "user",
                        "content": (
                            "Your v2 script failed the static safety check:\n- "
                            + "\n- ".join(violations)
                            + "\nFix all violations using ONLY stdlib + numpy + PIL + ffmpeg subprocess, and return the full fixed script."
                        ),
                    })
                    continue

                script_file = tmp_dir / f"v2_attempt_{attempt}.py"
                script_file.write_text(code, encoding="utf-8")

                if out_path.exists():
                    out_path.unlink()

                print(f"[pass2 attempt {attempt}/{max_attempts}] Safety passed ({len(code.splitlines())} lines). Rendering final v2 MP4...", file=sys.stderr, flush=True)
                ok, output_msg, elapsed = run_generated_script(script_file, src_path, out_path)
                render_seconds = elapsed
                print(f"[pass2 attempt {attempt}/{max_attempts}] Render finished ok={ok} in {elapsed:.1f}s", file=sys.stderr, flush=True)
                if not ok:
                    v2_last_error = output_msg
                    pass2_messages.append({
                        "role": "user",
                        "content": (
                            f"Your v2 script failed at runtime:\n{output_msg}\n\n"
                            "Fix the error completely and return the full corrected v2 Python 3 script."
                        ),
                    })
                    continue

                try:
                    validation = validate_mp4(out_path)
                except ValueError as exc:
                    v2_last_error = f"MP4 validation failed: {exc}"
                    print(f"[pass2 attempt {attempt}/{max_attempts}] {v2_last_error}", file=sys.stderr, flush=True)
                    pass2_messages.append({
                        "role": "user",
                        "content": (
                            f"The rendered v2 MP4 failed validation: {exc}\n"
                            "Ensure valid H.264 yuv420p, +faststart, ~6.0s duration, visible localized motion, "
                            "and smooth seamless loop wrap (INTEGER sin/cos cycle counts!). Return the full corrected v2 Python 3 script."
                        ),
                    })
                    continue

                final_code = code
                v2_ok = True
                visual_review_used = True
                break

            if not v2_ok:
                # Graceful fallback to v1 full render so a promoter never loses their clip
                print(f"[pass2] Falling back to v1 script after error: {v2_last_error}", file=sys.stderr, flush=True)
                v1_file = tmp_dir / "v1_fallback.py"
                v1_file.write_text(v1_code, encoding="utf-8")
                if out_path.exists():
                    out_path.unlink()
                ok, output_msg, elapsed = run_generated_script(v1_file, src_path, out_path)
                render_seconds = elapsed
                if not ok:
                    raise RuntimeError(f"Both v2 ({v2_last_error}) and v1 fallback ({output_msg}) failed")
                validation = validate_mp4(out_path)
                final_code = v1_code
                fallback_to_v1 = True

        if save_script and final_code:
            save_path = Path(save_script)
            save_path.parent.mkdir(parents=True, exist_ok=True)
            save_path.write_text(final_code, encoding="utf-8")

    total_ticks: int | None
    if pass1_usage.cost_ticks is not None and pass2_usage.cost_ticks is not None:
        total_ticks = pass1_usage.cost_ticks + pass2_usage.cost_ticks
    else:
        total_ticks = None

    total_cost_usd = pass1_usage.cost_usd + pass2_usage.cost_usd

    result: dict[str, Any] = {
        "ok": True,
        "out_path": str(out_path),
        "visual_review_used": visual_review_used,
        "fallback_to_v1": fallback_to_v1,
        "attempts": pass1_usage.attempts + pass2_usage.attempts,
        "preview_seconds": round(preview_seconds, 2),
        "render_seconds": round(render_seconds, 2),
        "model": model,
        "pass1": pass1_usage.to_dict(),
        "pass2": pass2_usage.to_dict(),
        "tokens": {
            "prompt_tokens": pass1_usage.prompt_tokens + pass2_usage.prompt_tokens,
            "cached_tokens": pass1_usage.cached_tokens + pass2_usage.cached_tokens,
            "completion_tokens": pass1_usage.completion_tokens + pass2_usage.completion_tokens,
            "reasoning_tokens": pass1_usage.reasoning_tokens + pass2_usage.reasoning_tokens,
        },
        "cost_in_usd_ticks": total_ticks,
        "cost_usd": round(total_cost_usd, 6),
        "validation": validation,
        "effects_summary": extract_effects_summary(final_code),
    }

    if do_upload_r2:
        r2_info = _store_animation(out_path, event_id=event_id or out_path.stem, user_id=user_id,
                                   recipe={"stage_used": "python_agent"})
        result["video_url"] = r2_info["preview_url"]
        result["preview_url"] = r2_info.get("preview_url")
        result["r2"] = r2_info

    return result


def animate_flyer(
    src: str,
    out: str,
    *,
    mode: str = "auto",
    tier: str | None = None,
    event_json: dict[str, Any] | None = None,
    motion_hooks: list[str] | None = None,
    video_model: str = "grok-imagine-video",
    video_resolution: str = "720p",
    video_duration: int = 6,
    max_turns: int = 10,
    model: str = DEFAULT_MODEL,
    save_script: str | None = None,
    save_debug_overlay: str | None = None,
    save_contact_sheet: str | None = None,
    do_upload_r2: bool = False,
    event_id: str | None = None,
    user_id: str | None = None,
    stage1_fn: Callable[..., dict[str, Any]] | None = None,
    stage2_fn: Callable[..., dict[str, Any]] | None = None,
) -> dict[str, Any]:
    """
    Connector's two-stage flyer animation pipeline:
      - mode="auto" (default):
          Stage 1 (grok-imagine-video + freeze/text-integrity gate) ->
          if Stage 1 fails (frozen, warped text, or API error), automatically
          fall back to Stage 2 (multi-turn Python + visual-inspection agent loop).
      - mode="ai-only": run Stage 1 only.
      - mode="agent-only": run Stage 2 only.
    """
    import ai_video
    import agent_renderer

    resolved_tier: dict[str, Any] | None = None
    if tier is not None:
        resolved_tier = ai_video.resolve_animation_tier(tier)
        mode = str(resolved_tier["mode"])
        if resolved_tier.get("video_model"):
            video_model = str(resolved_tier["video_model"])
        video_resolution = str(resolved_tier["resolution"])
        video_duration = int(resolved_tier["duration"])

    if mode not in {"auto", "ai-only", "agent-only"}:
        raise ValueError(f"Unsupported mode {mode!r}; expected 'auto', 'ai-only', or 'agent-only'")

    s1_fn = stage1_fn or ai_video.run_stage1_ai_video
    s2_fn = stage2_fn or agent_renderer.run_stage2_agent_renderer

    out_path = Path(out).resolve()
    out_path.parent.mkdir(parents=True, exist_ok=True)

    stage1_result: dict[str, Any] | None = None
    stage2_result: dict[str, Any] | None = None
    stage_used = ""
    ok = False
    saved_script_text: str | None = None

    with tempfile.TemporaryDirectory(prefix="hee_pipe_") as tmp:
        tmp_dir = Path(tmp)
        src_path = _resolve_source_image(src, tmp_dir).resolve()

        if mode in {"auto", "ai-only"}:
            s1_out = out_path if mode == "ai-only" else (tmp_dir / "stage1_ai.mp4")
            try:
                s1_kwargs: dict[str, Any] = {
                    "event_json": event_json,
                    "video_model": video_model,
                    "duration": video_duration,
                    "resolution": video_resolution,
                    "vision_model": model,
                }
                if motion_hooks:
                    s1_kwargs["motion_hooks"] = motion_hooks
                stage1_result = s1_fn(src_path, s1_out, **s1_kwargs)
            except Exception as exc:
                print(f"[pipeline] Stage 1 raised error: {exc}", file=sys.stderr, flush=True)
                stage1_result = {
                    "stage": "ai_video",
                    "pass": False,
                    "reason": "error",
                    "error": str(exc),
                    "cost_usd": 0.0,
                }

            if stage1_result.get("pass"):
                if s1_out != out_path and s1_out.is_file():
                    out_path.write_bytes(s1_out.read_bytes())
                stage_used = "ai_video"
                ok = True
            elif mode == "ai-only":
                stage_used = "ai_video"
                ok = False

        if mode == "agent-only" or (mode == "auto" and not ok):
            if mode == "auto" and stage1_result is not None:
                print(
                    f"[pipeline] Stage 1 did not pass (reason={stage1_result.get('reason')}); "
                    "falling back to Stage 2 Python-agent loop...",
                    file=sys.stderr,
                    flush=True,
                )
            s2_kwargs: dict[str, Any] = {
                "event_json": event_json,
                "max_turns": max_turns,
                "model": model,
                "save_script": save_script,
                "save_debug_overlay": save_debug_overlay,
                "save_contact_sheet": save_contact_sheet,
            }
            if motion_hooks:
                s2_kwargs["motion_hooks"] = motion_hooks
            if not save_script:
                save_script = str(tmp_dir / "final_render_script.py")
                s2_kwargs["save_script"] = save_script
            stage2_result = s2_fn(src_path, out_path, **s2_kwargs)
            if save_script and Path(save_script).is_file():
                saved_script_text = Path(save_script).read_text(encoding="utf-8")
            stage_used = "python_agent"
            ok = bool(stage2_result.get("ok"))

    s1_cost = float((stage1_result or {}).get("cost_usd") or 0.0)
    s2_cost = float((stage2_result or {}).get("cost_usd") or 0.0)
    total_cost_usd = round(s1_cost + s2_cost, 6)

    result: dict[str, Any] = {
        "ok": ok,
        "mode": mode,
        "stage_used": stage_used,
        "out_path": str(out_path) if out_path.is_file() else None,
        "stage1_result": stage1_result,
        "stage2_result": stage2_result,
        "total_cost_usd": total_cost_usd,
    }

    if do_upload_r2 and ok and out_path.is_file():
        recipe: dict[str, Any] = {
            "stage_used": stage_used,
            "flyer_url": src if str(src).startswith(("http://", "https://")) else None,
            "mode": mode,
            "tier": tier,
        }
        if stage_used == "python_agent" and saved_script_text:
            recipe["script"] = saved_script_text
        if stage_used == "ai_video" and stage1_result:
            recipe["motion_prompt"] = stage1_result.get("motion_prompt")
            recipe["video_model"] = stage1_result.get("video_model")
            recipe["resolution"] = stage1_result.get("resolution")
        r2_info = _store_animation(out_path, event_id=event_id or out_path.stem, user_id=user_id, recipe=recipe)
        result["video_url"] = r2_info["preview_url"]
        result["preview_url"] = r2_info.get("preview_url")
        result["full_key"] = r2_info.get("key")
        result["r2"] = r2_info

    return result


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Connector-style two-stage bespoke animated event flyer worker (Stage 1 AI Video -> Stage 2 Python Agent)."
    )
    parser.add_argument("--src", required=True, help="Local image path or HTTP(S) flyer URL")
    parser.add_argument("--out", required=True, help="Output MP4 file path")
    parser.add_argument(
        "--mode",
        choices=["auto", "ai-only", "agent-only"],
        default="auto",
        help="Execution mode: auto (Stage 1 AI video + Stage 2 Python-agent fallback), ai-only, or agent-only (default: auto)",
    )
    parser.add_argument("--event-json", help="Optional path to event metadata JSON file")
    parser.add_argument("--upload-r2", action="store_true", help="Upload rendered MP4 to Cloudflare R2")
    parser.add_argument("--event-id", help="Event ID for R2 object key (defaults to output filename stem)")
    parser.add_argument("--video-model", default="grok-imagine-video", help="xAI Stage 1 video model (default: grok-imagine-video)")
    parser.add_argument("--video-resolution", default="720p", choices=["480p", "720p", "1080p"], help="Stage 1 video resolution (default: 720p)")
    parser.add_argument("--video-duration", type=int, default=6, help="Stage 1 video duration in seconds (default: 6)")
    parser.add_argument("--max-turns", type=int, default=10, help="Max tool-calling turns for Stage 2 Python agent (default: 10)")
    parser.add_argument("--save-script", help="Optional path to save the Stage 2 render.py script")
    parser.add_argument("--save-debug-overlay", help="Optional path to save the Stage 2 debug_overlay.jpg")
    parser.add_argument("--save-contact-sheet", help="Optional path to save the Stage 2 contact_sheet.jpg")
    parser.add_argument("--model", default=DEFAULT_MODEL, help=f"xAI vision/coding model (default: {DEFAULT_MODEL})")
    args = parser.parse_args(argv)

    event_data = None
    if args.event_json:
        event_data = json.loads(Path(args.event_json).read_text(encoding="utf-8"))

    result = animate_flyer(
        src=args.src,
        out=args.out,
        mode=args.mode,
        event_json=event_data,
        video_model=args.video_model,
        video_resolution=args.video_resolution,
        video_duration=args.video_duration,
        max_turns=args.max_turns,
        model=args.model,
        save_script=args.save_script,
        save_debug_overlay=args.save_debug_overlay,
        save_contact_sheet=args.save_contact_sheet,
        do_upload_r2=args.upload_r2,
        event_id=args.event_id,
    )
    print(json.dumps(result, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
