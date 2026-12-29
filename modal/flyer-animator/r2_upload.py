"""
Cloudflare R2 S3-compatible uploader for rendered animated flyer MP4s.
"""

from __future__ import annotations

import hashlib
import os
import re
from pathlib import Path
from typing import Any


def sanitize_segment(value: str) -> str:
    """Sanitize an event ID or path segment for safe R2 object keys."""
    cleaned = re.sub(r"[^a-zA-Z0-9._-]+", "-", value.strip()).strip("-.")
    return cleaned or "event"


def sha256_file(path: str | Path) -> str:
    """Return hex SHA-256 digest of a file."""
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def build_object_key(event_id: str, file_sha256: str, prefix: str = "flyers") -> str:
    """Build an immutable, cache-busted R2 key like flyers/<event_id>/<hash12>.mp4."""
    safe_id = sanitize_segment(event_id)
    safe_prefix = sanitize_segment(prefix)
    return f"{safe_prefix}/{safe_id}/{file_sha256[:12]}.mp4"


def build_public_url(public_base_url: str, key: str) -> str:
    """Join R2 public base URL and object key cleanly."""
    return f"{public_base_url.rstrip('/')}/{key.lstrip('/')}"


def upload_mp4(
    mp4_path: str | Path,
    event_id: str,
    *,
    account_id: str | None = None,
    access_key_id: str | None = None,
    secret_access_key: str | None = None,
    bucket: str | None = None,
    public_base_url: str | None = None,
    s3_client: Any = None,
) -> dict[str, Any]:
    """
    Upload an MP4 file to Cloudflare R2 with immutable CDN caching headers.

    Reads credentials from explicit arguments or environment variables:
      R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET, R2_PUBLIC_BASE_URL
    """
    path = Path(mp4_path)
    if not path.is_file():
        raise FileNotFoundError(f"MP4 file not found: {path}")

    account_id = account_id or os.environ.get("R2_ACCOUNT_ID", "")
    access_key_id = access_key_id or os.environ.get("R2_ACCESS_KEY_ID", "")
    secret_access_key = secret_access_key or os.environ.get("R2_SECRET_ACCESS_KEY", "")
    bucket = bucket or os.environ.get("R2_BUCKET", "")
    public_base_url = public_base_url or os.environ.get("R2_PUBLIC_BASE_URL", "")

    if s3_client is None:
        missing = [
            name
            for name, val in [
                ("R2_ACCOUNT_ID", account_id),
                ("R2_ACCESS_KEY_ID", access_key_id),
                ("R2_SECRET_ACCESS_KEY", secret_access_key),
                ("R2_BUCKET", bucket),
                ("R2_PUBLIC_BASE_URL", public_base_url),
            ]
            if not val
        ]
        if missing:
            raise RuntimeError(f"Missing required R2 configuration: {', '.join(missing)}")

        import boto3  # Imported lazily so local dry-runs without R2 don't require boto3

        s3_client = boto3.client(
            "s3",
            endpoint_url=f"https://{account_id}.r2.cloudflarestorage.com",
            aws_access_key_id=access_key_id,
            aws_secret_access_key=secret_access_key,
            region_name="auto",
        )
    else:
        if not bucket or not public_base_url:
            raise RuntimeError("R2_BUCKET and R2_PUBLIC_BASE_URL are required")

    digest = sha256_file(path)
    key = build_object_key(event_id, digest)
    size_bytes = path.stat().st_size

    with open(path, "rb") as body:
        s3_client.put_object(
            Bucket=bucket,
            Key=key,
            Body=body,
            ContentType="video/mp4",
            CacheControl="public, max-age=31536000, immutable",
        )

    return {
        "bucket": bucket,
        "key": key,
        "video_url": build_public_url(public_base_url, key),
        "sha256": digest,
        "size_bytes": size_bytes,
    }
