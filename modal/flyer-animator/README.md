# High Energy Events — Bespoke Flyer Animator Worker (Modal + Cloudflare R2)

Standalone prototype for generating artwork-directed, seamless 6-second animated MP4 promos for promoter event flyers.

## How It Works
1. **Grok Vision (`grok-4.3`)** inspects the uploaded flyer image and writes a bespoke, self-contained Python 3 (`Pillow` + `NumPy` + `ffmpeg`) animation script tailored to that flyer's exact elements and design (localized speaker cone pumping, luminance-masked title sheen, protected faces/text, subtle element-grounded motion, zero whole-flyer bass shake).
2. **Static Safety Check + Scrubbed Sandbox**: AST-checks imports/calls (rejecting network/destructive APIs) and runs the generated script inside an isolated subprocess with a scrubbed environment (zero API keys exposed) and a 90-second timeout.
3. **Automatic Error Retry + MP4 Validation**: If rendering fails or `ffprobe` / `+faststart` / frame-motion validation fails, feeds the exact traceback back to `grok-4.3` (up to 2 retries) while tracking exact token usage and `cost_in_usd_ticks`.
4. **Cloudflare R2 Upload**: Uploads the validated H.264 `yuv420p` `+faststart` MP4 to Cloudflare R2 (`high-energy-media`) with `Cache-Control: public, max-age=31536000, immutable` for $0 egress playback.

## Files
- `prompt.py` — System & user prompts encoding the standing animation rules and technical contract.
- `generate_and_render.py` — CLI & library for xAI generation, AST safety checks, scrubbed execution, retry loop, MP4 validation, and optional R2 upload.
- `r2_upload.py` — S3-compatible Cloudflare R2 uploader (`boto3`).
- `modal_app.py` — Ready-to-deploy Modal serverless worker (`POST /animate` + CLI entrypoint).
- `tests/test_worker.py` — Offline unit tests (`unittest`).

## Local Usage & Tests
```bash
# Run offline unit tests
python3 -m unittest discover -s tests -v

# Run a live local render (requires XAI_API_KEY in env)
python3 generate_and_render.py \
  --src /workspace/flyer-test/afro.jpg \
  --out samples/afro-bespoke.mp4 \
  --save-script samples/afro_generated.py
```

## Deploying to Modal + Cloudflare R2
1. **Install & authenticate Modal**:
   ```bash
   pip install modal
   modal token new
   ```
2. **Create an R2 S3 API token** in Cloudflare Dashboard -> R2 -> Manage R2 API Tokens (Object Read & Write scoped to `high-energy-media`).
   - Your existing public bucket `high-energy-media` already has `r2.dev` enabled at:
     `https://pub-4b2a3cfdba984ff6a8a5ff0f22860593.r2.dev`
   - (Optional later: attach a custom domain like `media.highenergy.app` if DNS is moved to Cloudflare.)
3. **Create the Modal secret bundle** (`hee-animator-secrets`):
   ```bash
   modal secret create hee-animator-secrets \
     XAI_API_KEY="<your-xai-key>" \
     R2_ACCOUNT_ID="0c44f416f60da51fd123e92240817b60" \
     R2_ACCESS_KEY_ID="<r2-access-key-id>" \
     R2_SECRET_ACCESS_KEY="<r2-secret-access-key>" \
     R2_BUCKET="high-energy-media" \
     R2_PUBLIC_BASE_URL="https://pub-4b2a3cfdba984ff6a8a5ff0f22860593.r2.dev" \
     ANIMATOR_WEBHOOK_SECRET="<random-32-byte-secret>"
   ```
4. **Deploy the Modal app**:
   ```bash
   modal deploy modal_app.py
   ```
   Modal prints the HTTPS URL for `web_api` (e.g. `https://<workspace>--high-energy-flyer-animator-web-api.modal.run`).

## Integrating with `highenergy.app` (Zero Extra Vercel Hobby Function Slots)
Because Vercel Hobby caps serverless functions at 12 (and `highenergy.app` is already at 11/12), do **not** add a new Vercel API route just to proxy Modal:
- **Option A (Recommended — Supabase Edge Function):** Add a lightweight `animate-flyer` Supabase Edge Function that verifies the promoter's Supabase JWT, calls `POST <MODAL_URL>/animate` with `Authorization: Bearer $ANIMATOR_WEBHOOK_SECRET`, and writes the returned `video_url` to the event row in Postgres.
- **Option B (Existing Vercel route):** Trigger the Modal webhook inside an existing event-creation/update route without adding a new route file.
