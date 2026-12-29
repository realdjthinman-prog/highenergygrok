"""
Compact share-preview copies (<stem>-og.mp4) for High Energy video flyers.

The site stores a video flyer as an MP4 in the public R2 bucket `high-energy-media`. Link previews
(/e/, /i/, /p/, /claim/) and phone playback use a small fast-start copy stored beside it:
    u/<user>/<stamp>-<rand>.mp4  ->  u/<user>/<stamp>-<rand>-og.mp4

This module holds the pure logic (key checks, ffmpeg settings, the R2 read/write rules) so it can be
unit-tested without Modal. modal_app.py exposes it as POST /og-preview.

Safety rules:
  * Only keys inside `high-energy-media` that end in .mp4 and are not already -og.mp4 are accepted.
    Recap media (events/<event>/recap/...) and private/profile media (avatars/, logos/) are refused.
  * The only object ever written is "<same key minus .mp4>-og.mp4". Nothing is deleted, and no other
    object is ever written or overwritten.
  * Idempotent: if the -og.mp4 already exists, nothing is written. The upload itself is conditional
    (If-None-Match: *), so a concurrent duplicate job cannot overwrite an existing preview either.
  * The preview bucket is its own setting (OG_PREVIEW_BUCKET, default high-energy-media), so the
    animation pipeline keeps writing wherever R2_BUCKET points (the `modal` bucket today).
"""

from __future__ import annotations

import hashlib
import json
import os
import re
import secrets
import time
import subprocess
from pathlib import Path
from typing import Any
from urllib.parse import unquote, urlsplit

PREVIEW_BUCKET_DEFAULT = "high-energy-media"
PREVIEW_PUBLIC_BASE_DEFAULT = "https://pub-4b2a3cfdba984ff6a8a5ff0f22860593.r2.dev"
FORBIDDEN_BUCKETS = {"high-energy-private"}

MAX_SOURCE_BYTES = 200 * 1024 * 1024
FFMPEG_TIMEOUT_S = 240

# Same encode the scheduled box routine used (Dec 19): reproduced nye-og.mp4 / afro-og.mp4 byte-for-byte
# apart from the mp4 muxer's timestamp. 480 px wide, H.264 Main, CRF 26, preset slow, no audio, fast-start.
FFMPEG_ARGS = [
    "-vf", "scale=480:-2",
    "-c:v", "libx264",
    "-profile:v", "main",
    "-crf", "26",
    "-preset", "slow",
    "-an",
    "-movflags", "+faststart",
    "-pix_fmt", "yuv420p",
]

_SAFE_SEG = re.compile(r"^[A-Za-z0-9._~%@+\-]{1,200}$")
_R2_PUBLIC_HOSTS = re.compile(r"^(pub-[0-9a-f]{32}\.r2\.dev|media\.highenergy\.app)$", re.I)
_R2_S3_HOST = re.compile(r"^[0-9a-f]{32}\.r2\.cloudflarestorage\.com$", re.I)
_REFUSED_PREFIXES = ("avatars/", "logos/")


class PreviewKeyError(ValueError):
    """The requested key / URL is not an eligible video flyer."""


def preview_bucket(env: dict[str, str] | None = None) -> str:
    env = os.environ if env is None else env
    bucket = (env.get("OG_PREVIEW_BUCKET") or PREVIEW_BUCKET_DEFAULT).strip()
    if bucket in FORBIDDEN_BUCKETS:
        raise RuntimeError(f"OG_PREVIEW_BUCKET must not be {bucket}")
    return bucket


def preview_public_base(env: dict[str, str] | None = None) -> str:
    env = os.environ if env is None else env
    return (env.get("OG_PREVIEW_PUBLIC_BASE_URL") or PREVIEW_PUBLIC_BASE_DEFAULT).strip().rstrip("/")


def _check_key(key: str) -> str:
    key = key.strip()
    if not key or len(key) > 400:
        raise PreviewKeyError("empty or too long key")
    if key.startswith("/") or "//" in key or ".." in key:
        raise PreviewKeyError("unsafe key")
    if not all(_SAFE_SEG.match(s) for s in key.split("/")):
        raise PreviewKeyError("unsafe key")
    if not key.lower().endswith(".mp4"):
        raise PreviewKeyError("only .mp4 video flyers get a preview")
    if key.lower().endswith("-og.mp4"):
        raise PreviewKeyError("already a compact -og.mp4 preview")
    parts = key.lower().split("/")
    if "recap" in parts[:-1]:
        raise PreviewKeyError("recap videos do not get share previews")
    if key.lower().startswith(_REFUSED_PREFIXES):
        raise PreviewKeyError("not a flyer location")
    return key


def resolve_source_key(key: str | None = None, url: str | None = None, *, bucket: str | None = None) -> str:
    """Turn a key or a public / S3 URL into a validated object key in the preview bucket."""
    bucket = bucket or preview_bucket()
    if key and url:
        raise PreviewKeyError("send key or url, not both")
    if key:
        return _check_key(str(key))
    if not url:
        raise PreviewKeyError("key or url is required")
    u = urlsplit(str(url).strip())
    if u.scheme != "https" or not u.hostname:
        raise PreviewKeyError("url must be https")
    host = u.hostname.lower()
    path = unquote(u.path or "")
    if _R2_PUBLIC_HOSTS.match(host):
        k = path.lstrip("/")
    elif _R2_S3_HOST.match(host):
        segs = path.lstrip("/").split("/", 1)
        if len(segs) != 2 or segs[0] != bucket:
            raise PreviewKeyError("url is not in the media bucket")
        k = segs[1]
    else:
        raise PreviewKeyError("url is not a High Energy media URL")
    return _check_key(k)


def preview_key_for(source_key: str) -> str:
    """<stem>.mp4 -> <stem>-og.mp4 (same folder)."""
    src = _check_key(source_key)
    return src[:-4] + "-og.mp4"


def ffmpeg_command(src: str | Path, dst: str | Path) -> list[str]:
    return ["ffmpeg", "-y", "-v", "error", "-nostdin", "-i", str(src), *FFMPEG_ARGS, str(dst)]


def run_ffmpeg(src: str | Path, dst: str | Path, *, timeout: int = FFMPEG_TIMEOUT_S) -> None:
    proc = subprocess.run(ffmpeg_command(src, dst), capture_output=True, timeout=timeout)
    if proc.returncode != 0 or not Path(dst).is_file() or Path(dst).stat().st_size == 0:
        raise RuntimeError(f"ffmpeg failed ({proc.returncode}): {proc.stderr.decode('utf-8', 'replace')[-400:]}")


def _is_not_found(exc: Exception) -> bool:
    code = str(getattr(exc, "response", {}).get("Error", {}).get("Code", "")) if hasattr(exc, "response") else ""
    return code in {"404", "NoSuchKey", "NotFound"}


def _is_precondition(exc: Exception) -> bool:
    resp = getattr(exc, "response", None) or {}
    code = str(resp.get("Error", {}).get("Code", ""))
    status = resp.get("ResponseMetadata", {}).get("HTTPStatusCode")
    return code in {"PreconditionFailed", "412"} or status == 412


def _head(s3: Any, bucket: str, key: str) -> dict[str, Any] | None:
    try:
        return s3.head_object(Bucket=bucket, Key=key)
    except Exception as exc:  # botocore ClientError
        if _is_not_found(exc):
            return None
        raise


def make_s3_client(env: dict[str, str] | None = None) -> Any:
    env = os.environ if env is None else env
    import boto3

    account = env.get("R2_ACCOUNT_ID", "")
    if not (account and env.get("R2_ACCESS_KEY_ID") and env.get("R2_SECRET_ACCESS_KEY")):
        raise RuntimeError("R2 credentials are not configured")
    return boto3.client(
        "s3",
        endpoint_url=f"https://{account}.r2.cloudflarestorage.com",
        aws_access_key_id=env["R2_ACCESS_KEY_ID"],
        aws_secret_access_key=env["R2_SECRET_ACCESS_KEY"],
        region_name="auto",
    )


def make_og_preview(
    source_key: str,
    *,
    s3: Any,
    bucket: str | None = None,
    public_base: str | None = None,
    workdir: str | Path,
    ffmpeg=run_ffmpeg,
) -> dict[str, Any]:
    """Create <stem>-og.mp4 beside source_key in the preview bucket, unless it already exists."""
    bucket = bucket or preview_bucket()
    if bucket in FORBIDDEN_BUCKETS:
        raise RuntimeError(f"refusing to use bucket {bucket}")
    public_base = (public_base or preview_public_base()).rstrip("/")
    src_key = _check_key(source_key)
    out_key = preview_key_for(src_key)
    # Belt and braces: the only writable name is the source stem + "-og.mp4".
    if not out_key.endswith("-og.mp4") or out_key == src_key or out_key.rsplit("/", 1)[0] != src_key.rsplit("/", 1)[0]:
        raise RuntimeError("refusing to write an unexpected key")
    out_url = f"{public_base}/{out_key}"

    existing = _head(s3, bucket, out_key)
    if existing is not None:
        return {"ok": True, "status": "exists", "bucket": bucket, "source_key": src_key, "preview_key": out_key,
                "preview_url": out_url, "size_bytes": existing.get("ContentLength")}

    head = _head(s3, bucket, src_key)
    if head is None:
        return {"ok": False, "status": "source_missing", "bucket": bucket, "source_key": src_key}
    if int(head.get("ContentLength") or 0) > MAX_SOURCE_BYTES:
        return {"ok": False, "status": "source_too_large", "bucket": bucket, "source_key": src_key}

    work = Path(workdir)
    src_path = work / "source.mp4"
    dst_path = work / "preview-og.mp4"
    s3.download_file(bucket, src_key, str(src_path))
    ffmpeg(src_path, dst_path)

    if not out_key.endswith("-og.mp4"):
        raise RuntimeError("refusing to write a non-preview key")
    try:
        with open(dst_path, "rb") as body:
            s3.put_object(
                Bucket=bucket,
                Key=out_key,
                Body=body,
                ContentType="video/mp4",
                CacheControl="public, max-age=31536000, immutable",
                IfNoneMatch="*",
            )
    except Exception as exc:
        if _is_precondition(exc):
            return {"ok": True, "status": "exists", "bucket": bucket, "source_key": src_key, "preview_key": out_key,
                    "preview_url": out_url}
        raise
    return {"ok": True, "status": "created", "bucket": bucket, "source_key": src_key, "preview_key": out_key,
            "preview_url": out_url, "size_bytes": dst_path.stat().st_size,
            "source_bytes": int(head.get("ContentLength") or 0)}


# ---- animations: preview first, full size only after approval ----
#
# 1. Animate: the pipeline renders the full animation locally, the worker encodes ONLY the preview-size
#    <stem>-og.mp4 (same og spec) and stores it in high-energy-media, plus a small recipe JSON
#    <stem>-og.json beside it. The full-size render is kept as a master in the "modal" bucket
#    (not public media) so approval can produce the identical full-size video without calling xAI again.
# 2. Approve: POST /animate-approve reads the recipe, copies the master to <stem>.mp4 beside the preview
#    in high-energy-media (re-rendering from the stored stage 2 script if the master is gone), and returns
#    the full-size URL. The preview stays where it is and is the share preview.
# Never overwrites, never deletes.

ANIMATION_BUCKET_DEFAULT = PREVIEW_BUCKET_DEFAULT
MASTER_BUCKET_DEFAULT = "modal"
_UUID = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$", re.I)


def animation_bucket(env: dict[str, str] | None = None) -> str:
    """Public bucket for animation previews and approved full-size animations. Default high-energy-media."""
    env = os.environ if env is None else env
    bucket = (env.get("ANIMATION_BUCKET") or ANIMATION_BUCKET_DEFAULT).strip()
    if bucket in FORBIDDEN_BUCKETS:
        raise RuntimeError(f"ANIMATION_BUCKET must not be {bucket}")
    return bucket


def master_bucket(env: dict[str, str] | None = None) -> str:
    """Bucket holding the unapproved full-size master render. Default: R2_BUCKET (the modal bucket)."""
    env = os.environ if env is None else env
    bucket = (env.get("ANIMATION_MASTER_BUCKET") or env.get("R2_BUCKET") or MASTER_BUCKET_DEFAULT).strip()
    if bucket in FORBIDDEN_BUCKETS:
        raise RuntimeError(f"master bucket must not be {bucket}")
    return bucket


def _safe_segment(value: str) -> str:
    cleaned = re.sub(r"[^a-zA-Z0-9._-]+", "-", str(value or "").strip()).strip("-.")
    return cleaned[:80] or "event"


def animation_object_key(
    event_id: str,
    user_id: str | None = None,
    *,
    digest: str = "",
    now_ms: int | None = None,
    rand: str | None = None,
) -> str:
    """Full-size key for an animation in high-energy-media (the preview is this key with -og.mp4).

    With the requesting user's id: u/<user id>/<stamp>-<rand>-animation-<event>.mp4, the same folder the site
    uses for that user's flyer uploads. Without it: flyers/<event id>/<sha12>.mp4.
    Both pass the site's og-preview key rules.
    """
    uid = str(user_id or "").strip().lower()
    if uid and _UUID.match(uid):
        stamp = int(now_ms if now_ms is not None else time.time() * 1000)
        r = rand or secrets.token_hex(4)
        key = f"u/{uid}/{stamp}-{r}-animation-{_safe_segment(event_id)}.mp4"
    else:
        key = f"flyers/{_safe_segment(event_id)}/{(digest or secrets.token_hex(6))[:12]}.mp4"
    return _check_key(key)


def full_key_for_preview(preview_key: str) -> str:
    """<stem>-og.mp4 -> <stem>.mp4."""
    k = str(preview_key or "").strip()
    if not k.lower().endswith("-og.mp4"):
        raise PreviewKeyError("preview key must end in -og.mp4")
    return _check_key(k[: -len("-og.mp4")] + ".mp4")


def recipe_key_for_preview(preview_key: str) -> str:
    return str(preview_key)[: -len("-og.mp4")] + "-og.json"


def resolve_preview_key(value: str | None, *, bucket: str | None = None) -> str:
    """Validate a preview key or URL (<stem>-og.mp4 in high-energy-media, not recap media)."""
    v = str(value or "").strip()
    if not v:
        raise PreviewKeyError("preview key or url is required")
    path_part = v.split("?")[0].split("#")[0]
    idx = path_part.lower().rfind("-og.mp4")
    if idx < 0 or idx + len("-og.mp4") != len(path_part):
        raise PreviewKeyError("not an animation preview (-og.mp4)")
    as_full = v[:idx] + ".mp4" + v[idx + len("-og.mp4"):]
    if v.lower().startswith(("http://", "https://")):
        full = resolve_source_key(None, as_full, bucket=bucket)
    else:
        full = resolve_source_key(as_full, None, bucket=bucket)
    return preview_key_for(full)


def _sha256(path: str | Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def _put_new(s3: Any, bucket: str, key: str, body_path: str | Path | None = None, *, data: bytes | None = None,
             content_type: str = "video/mp4") -> str:
    """Create key only if it does not exist. Returns 'created' or 'exists'. Never overwrites."""
    if _head(s3, bucket, key) is not None:
        return "exists"
    try:
        if data is None:
            with open(body_path, "rb") as body:
                s3.put_object(Bucket=bucket, Key=key, Body=body, ContentType=content_type,
                              CacheControl="public, max-age=31536000, immutable", IfNoneMatch="*")
        else:
            s3.put_object(Bucket=bucket, Key=key, Body=data, ContentType=content_type,
                          CacheControl="public, max-age=31536000, immutable", IfNoneMatch="*")
    except Exception as exc:
        if _is_precondition(exc):
            return "exists"
        raise
    return "created"


def store_animation_preview(
    full_mp4: str | Path,
    *,
    event_id: str,
    user_id: str | None = None,
    recipe: dict[str, Any] | None = None,
    s3: Any,
    bucket: str | None = None,
    master: str | None = None,
    public_base: str | None = None,
    workdir: str | Path,
    ffmpeg=run_ffmpeg,
) -> dict[str, Any]:
    """Encode the preview-size copy of a rendered animation and store it (+ recipe) in high-energy-media.

    The full-size render is stored only as a master in the master bucket. The full-size public file
    <stem>.mp4 is NOT written here; approval does that.
    """
    bucket = bucket or animation_bucket()
    master = master or master_bucket()
    for b in (bucket, master):
        if b in FORBIDDEN_BUCKETS:
            raise RuntimeError(f"refusing to use bucket {b}")
    public_base = (public_base or preview_public_base()).rstrip("/")
    full_mp4 = Path(full_mp4)
    digest = _sha256(full_mp4)
    key = animation_object_key(event_id, user_id, digest=digest)
    preview_key = preview_key_for(key)
    recipe_key = recipe_key_for_preview(preview_key)
    master_key = "animation-masters/" + preview_key[: -len("-og.mp4")] + ".mp4"

    preview_path = Path(workdir) / "animation-og.mp4"
    ffmpeg(full_mp4, preview_path)

    master_status = _put_new(s3, master, master_key, full_mp4)
    preview_status = _put_new(s3, bucket, preview_key, preview_path)
    rec = dict(recipe or {})
    rec.update({
        "version": 1,
        "event_id": event_id,
        "user_id": user_id,
        "full_key": key,
        "preview_key": preview_key,
        "master_bucket": master,
        "master_key": master_key,
        "sha256_full": digest,
    })
    recipe_status = _put_new(s3, bucket, recipe_key, data=json.dumps(rec).encode("utf-8"), content_type="application/json")
    return {
        "bucket": bucket,
        "key": key,
        "preview_key": preview_key,
        "preview_url": f"{public_base}/{preview_key}",
        "recipe_key": recipe_key,
        "preview_status": preview_status,
        "master_status": master_status,
        "recipe_status": recipe_status,
        "preview_size_bytes": preview_path.stat().st_size,
        "full_size_bytes": full_mp4.stat().st_size,
    }


def _get_bytes(s3: Any, bucket: str, key: str) -> bytes | None:
    try:
        return s3.get_object(Bucket=bucket, Key=key)["Body"].read()
    except Exception as exc:
        if _is_not_found(exc):
            return None
        raise


def approve_animation(
    preview_key: str,
    *,
    s3: Any,
    bucket: str | None = None,
    public_base: str | None = None,
    workdir: str | Path,
    rerender=None,
) -> dict[str, Any]:
    """Write the full-size <stem>.mp4 beside an approved preview. Idempotent; never overwrites or deletes."""
    bucket = bucket or animation_bucket()
    if bucket in FORBIDDEN_BUCKETS:
        raise RuntimeError(f"refusing to use bucket {bucket}")
    public_base = (public_base or preview_public_base()).rstrip("/")
    pkey = resolve_preview_key(preview_key, bucket=bucket)
    full_key = full_key_for_preview(pkey)
    full_url = f"{public_base}/{full_key}"
    preview_url = f"{public_base}/{pkey}"

    if _head(s3, bucket, pkey) is None:
        return {"ok": False, "status": "preview_missing", "preview_key": pkey}
    existing = _head(s3, bucket, full_key)
    if existing is not None:
        return {"ok": True, "status": "exists", "video_url": full_url, "preview_url": preview_url,
                "key": full_key, "preview_key": pkey, "size_bytes": existing.get("ContentLength")}

    raw = _get_bytes(s3, bucket, recipe_key_for_preview(pkey))
    recipe = json.loads(raw.decode("utf-8")) if raw else {}
    work = Path(workdir)
    full_path = work / "approved-full.mp4"
    source = None
    mb = recipe.get("master_bucket")
    mk = recipe.get("master_key")
    if mb and mk and mb not in FORBIDDEN_BUCKETS:
        data = _get_bytes(s3, mb, mk)
        if data:
            full_path.write_bytes(data)
            source = "master"
    if source is None and rerender is not None and recipe.get("stage_used") == "python_agent" and recipe.get("script"):
        rerender(recipe, full_path)
        source = "rerender"
    if source is None or not full_path.is_file() or full_path.stat().st_size == 0:
        return {"ok": False, "status": "master_missing", "preview_key": pkey, "preview_url": preview_url}

    status = _put_new(s3, bucket, full_key, full_path)
    return {"ok": True, "status": "created" if status == "created" else "exists", "video_url": full_url,
            "preview_url": preview_url, "key": full_key, "preview_key": pkey, "source": source,
            "size_bytes": full_path.stat().st_size}
