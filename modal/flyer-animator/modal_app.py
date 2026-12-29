"""
Modal serverless container worker for High Energy Events bespoke flyer animations.

Two-stage Connector pipeline:
  Stage 1: AI Video (grok-imagine-video) + automatic freeze & text-integrity gate
  Stage 2: Multi-turn Python + visual-inspection agent loop fallback

Deploy with:
    modal deploy modal_app.py

Test remotely from CLI:
    modal run modal_app.py --flyer https://... --event-id test-001 --tier pro_ai
"""


import hmac
import os
import tempfile
from pathlib import Path
from typing import Any

import modal

app = modal.App("high-energy-flyer-animator")

image = (
    modal.Image.debian_slim(python_version="3.11")
    .apt_install("ffmpeg")
    .pip_install("pillow", "numpy", "boto3", "httpx", "fastapi")
    .add_local_python_source("prompt", "generate_and_render", "ai_video", "agent_renderer", "r2_upload", "og_preview")
)

secrets = [modal.Secret.from_name("hee-animator-secrets")]


@app.function(
    image=image,
    cpu=2.0,
    memory=2048,
    timeout=480,
    secrets=secrets,
)
def animate_flyer_job(
    flyer_url: str,
    event_id: str,
    event_json: dict[str, Any] | None = None,
    upload_r2: bool = True,
    mode: str = "auto",
    tier: str | None = "pro_ai",
    video_model: str = "grok-imagine-video",
    video_resolution: str = "720p",
    video_duration: int = 6,
    max_turns: int = 10,
    user_id: str | None = None,
) -> dict[str, Any]:
    """Run Connector's two-stage bespoke flyer animation pipeline and optional R2 upload."""
    from generate_and_render import animate_flyer

    with tempfile.TemporaryDirectory(prefix="modal_flyer_") as tmp:
        out_mp4 = str(Path(tmp) / f"{event_id}.mp4")
        result = animate_flyer(
            src=flyer_url,
            out=out_mp4,
            mode=mode,
            tier=tier,
            event_json=event_json,
            video_model=video_model,
            video_resolution=video_resolution,
            video_duration=video_duration,
            max_turns=max_turns,
            do_upload_r2=upload_r2,
            event_id=event_id,
            user_id=user_id,
        )
        return {
            "ok": result["ok"],
            "tier": result.get("tier") or tier or "pro_ai",
            "mode": result["mode"],
            "stage_used": result["stage_used"],
            "video_url": result.get("video_url"),
            "preview_url": result.get("preview_url"),
            "needs_approval": bool(result.get("preview_url")),
            "storage": {
                k: (result.get("r2") or {}).get(k)
                for k in ("bucket", "key", "preview_key", "recipe_key", "preview_status", "master_status")
                if (result.get("r2") or {}).get(k) is not None
            } or None,
            "total_cost_usd": result["total_cost_usd"],
            "stage1_result": result.get("stage1_result"),
            "stage2_result": result.get("stage2_result"),
        }


@app.function(
    image=image,
    cpu=2.0,
    memory=2048,
    timeout=300,
    secrets=secrets,
)
def make_og_preview_job(source_key: str) -> dict[str, Any]:
    """Write <stem>-og.mp4 beside a video flyer in high-energy-media (idempotent, never deletes)."""
    from og_preview import make_og_preview, make_s3_client, preview_bucket, preview_public_base

    with tempfile.TemporaryDirectory(prefix="modal_og_") as tmp:
        return make_og_preview(
            source_key,
            s3=make_s3_client(),
            bucket=preview_bucket(),
            public_base=preview_public_base(),
            workdir=tmp,
        )




@app.function(
    image=image,
    cpu=2.0,
    memory=2048,
    timeout=300,
    secrets=secrets,
)
def approve_animation_job(preview_key: str) -> dict[str, Any]:
    """Write the full-size <stem>.mp4 beside an approved preview, from the stored master. Never calls xAI."""
    from og_preview import approve_animation, make_s3_client

    def rerender(recipe: dict[str, Any], out_path: Path) -> None:
        # Fallback only when the master is gone and the stored stage 2 script exists.
        from generate_and_render import _resolve_source_image, run_generated_script

        flyer_url = recipe.get("flyer_url")
        if not flyer_url:
            raise RuntimeError("recipe has no flyer_url to re-render from")
        with tempfile.TemporaryDirectory(prefix="modal_rerender_") as tmp:
            tmp_dir = Path(tmp)
            src_path = _resolve_source_image(flyer_url, tmp_dir).resolve()
            script_path = tmp_dir / "stored_render_script.py"
            script_path.write_text(recipe["script"], encoding="utf-8")
            ok, msg, _ = run_generated_script(script_path, src_path, out_path)
            if not ok:
                raise RuntimeError(f"re-render failed: {msg[:300]}")

    with tempfile.TemporaryDirectory(prefix="modal_approve_") as tmp:
        return approve_animation(
            preview_key,
            s3=make_s3_client(),
            workdir=tmp,
            rerender=rerender,
        )


@app.function(
    image=image,
    cpu=0.5,
    memory=512,
    timeout=480,
    secrets=secrets,
)
@modal.asgi_app()
def web_api():
    """FastAPI webhook endpoint secured by ANIMATOR_WEBHOOK_SECRET bearer auth."""
    from fastapi import FastAPI, Header, HTTPException
    from pydantic import BaseModel, Field

    api = FastAPI(title="High Energy Flyer Animator", version="2.3.0")

    def _require_auth(authorization: str | None) -> None:
        expected = os.environ.get("ANIMATOR_WEBHOOK_SECRET", "")
        if not expected:
            raise HTTPException(status_code=500, detail="ANIMATOR_WEBHOOK_SECRET not configured")
        if not authorization or not authorization.startswith("Bearer "):
            raise HTTPException(status_code=401, detail="Missing Bearer token")
        token = authorization[len("Bearer "):].strip()
        if not hmac.compare_digest(token, expected):
            raise HTTPException(status_code=403, detail="Invalid bearer token")

    class AnimateRequest(BaseModel):
        flyer_url: str = Field(..., min_length=8, description="Public HTTPS URL of the source flyer image")
        event_id: str = Field(..., min_length=1, max_length=128)
        event_json: dict[str, Any] | None = None
        upload_r2: bool = True
        tier: str | None = Field(default="pro_ai", pattern="^(effects_only|standard_ai|pro_ai)$")
        mode: str = Field(default="auto", pattern="^(auto|ai-only|agent-only)$")
        video_model: str | None = Field(default="grok-imagine-video")
        video_resolution: str = Field(default="720p", pattern="^(480p|720p|1080p)$")
        video_duration: int = Field(default=6, ge=4, le=10)
        async_job: bool = Field(default=True, description="Spawn async Modal job and return job_id immediately")
        user_id: str | None = Field(default=None, max_length=36, description="Requesting user's id; the animation is stored under u/<user id>/")

    @api.get("/health")
    def health() -> dict[str, str]:
        return {"status": "ok", "service": "high-energy-flyer-animator", "version": "2.3.0"}

    @api.post("/animate")
    def animate(
        body: AnimateRequest,
        authorization: str | None = Header(default=None),
    ) -> dict[str, Any]:
        _require_auth(authorization)
        if not body.flyer_url.startswith(("https://", "http://")):
            raise HTTPException(status_code=400, detail="flyer_url must be an HTTP(S) URL")

        kwargs = dict(
            flyer_url=body.flyer_url,
            event_id=body.event_id,
            event_json=body.event_json,
            upload_r2=body.upload_r2,
            mode=body.mode,
            tier=body.tier,
            video_model=body.video_model or "grok-imagine-video",
            video_resolution=body.video_resolution,
            video_duration=body.video_duration,
            user_id=body.user_id,
        )
        if body.async_job:
            call = animate_flyer_job.spawn(**kwargs)
            return {
                "ok": True,
                "status": "pending",
                "job_id": call.object_id,
                "tier": body.tier or "pro_ai",
            }
        res = animate_flyer_job.remote(**kwargs)
        return {"status": "completed" if res.get("ok") else "failed", **res}

    @api.get("/status/{job_id}")
    def job_status(
        job_id: str,
        authorization: str | None = Header(default=None),
    ) -> dict[str, Any]:
        _require_auth(authorization)
        try:
            call = modal.FunctionCall.from_id(job_id)
            res = call.get(timeout=0)
        except TimeoutError:
            return {"ok": True, "status": "pending", "job_id": job_id}
        except Exception as exc:
            return {"ok": False, "status": "failed", "job_id": job_id, "error": str(exc)[:300]}
        if not isinstance(res, dict) or not res.get("ok"):
            return {
                "ok": False,
                "status": "failed",
                "job_id": job_id,
                "error": (res or {}).get("error", "Animation failed") if isinstance(res, dict) else "Animation failed",
            }
        return {"status": "completed", "job_id": job_id, **res}


    class OgPreviewRequest(BaseModel):
        key: str | None = Field(default=None, max_length=600, description="R2 object key of the video flyer, e.g. u/<user>/<stamp>-<rand>.mp4")
        url: str | None = Field(default=None, max_length=1200, description="Public R2 URL of the video flyer")
        async_job: bool = Field(default=True, description="Spawn the job and return job_id immediately")

    @api.post("/og-preview")
    def og_preview_route(
        body: OgPreviewRequest,
        authorization: str | None = Header(default=None),
    ) -> dict[str, Any]:
        from fastapi.responses import JSONResponse
        from og_preview import PreviewKeyError, preview_key_for, resolve_source_key

        _require_auth(authorization)
        try:
            source_key = resolve_source_key(body.key, body.url)
        except PreviewKeyError as exc:
            raise HTTPException(status_code=400, detail=str(exc))
        preview_key = preview_key_for(source_key)
        if body.async_job:
            call = make_og_preview_job.spawn(source_key)
            return {"ok": True, "status": "pending", "job_id": call.object_id,
                    "source_key": source_key, "preview_key": preview_key}
        try:
            res = make_og_preview_job.remote(source_key)
        except Exception as exc:
            return JSONResponse(status_code=502, content={"ok": False, "status": "failed", "error": str(exc)[:300]})
        return res


    class ApproveRequest(BaseModel):
        key: str | None = Field(default=None, max_length=600, description="Preview key <stem>-og.mp4 in high-energy-media")
        url: str | None = Field(default=None, max_length=1200, description="Public URL of the preview <stem>-og.mp4")

    @api.post("/animate-approve")
    def animate_approve_route(
        body: ApproveRequest,
        authorization: str | None = Header(default=None),
    ) -> dict[str, Any]:
        from fastapi.responses import JSONResponse
        from og_preview import PreviewKeyError, animation_bucket, resolve_preview_key

        _require_auth(authorization)
        try:
            preview_key = resolve_preview_key(body.key or body.url, bucket=animation_bucket())
        except PreviewKeyError as exc:
            raise HTTPException(status_code=400, detail=str(exc))
        try:
            res = approve_animation_job.remote(preview_key)
        except Exception as exc:
            return JSONResponse(status_code=502, content={"ok": False, "status": "failed", "error": str(exc)[:300]})
        if not res.get("ok"):
            return JSONResponse(status_code=409, content=res)
        return res

    return api


@app.local_entrypoint()
def main(
    flyer: str,
    event_id: str = "local-test",
    upload_r2: bool = False,
    tier: str = "pro_ai",
    mode: str = "auto",
):
    """Run a remote Modal render job directly from the CLI."""
    import json

    if not flyer.startswith(("http://", "https://")):
        raise ValueError(
            "Pass a public HTTP(S) URL to --flyer for remote Modal runs, "
            "or run generate_and_render.py locally for local image files."
        )
    res = animate_flyer_job.remote(
        flyer_url=flyer,
        event_id=event_id,
        upload_r2=upload_r2,
        tier=tier,
        mode=mode,
    )
    print(json.dumps(res, indent=2))

