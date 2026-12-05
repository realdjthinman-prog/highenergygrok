/**
 * analyseRequest.ts — parses the analyse-flyer request body.
 *
 * Two shapes (both accepted, the old one unchanged):
 *   { imageBase64, mimeType }                                   one image (flyer photo / screenshot)
 *   { images: [{ imageBase64, mimeType }, ...], mediaKind }     2..MAX_FRAMES frames of ONE video / animated flyer, in time order
 * `imageBase64` may be raw base64 (with mimeType) or a full data: URL. When `images` is present it wins; a top-level
 * `imageBase64` sent next to it (the client's best single frame, for older deployments) is ignored here.
 */
import { MAX_FRAMES } from "./analyse-flyer-prompt.ts";

/** Total size of all images (base64 characters) the function accepts. Frames are ~1280px JPEGs, about 100-400 KB each. */
export const MAX_TOTAL_BASE64_CHARS = 20 * 1024 * 1024;
export const MEDIA_KINDS = ["image", "video", "gif", "animated"] as const;
export type MediaKind = typeof MEDIA_KINDS[number];

export interface ParsedAnalyseRequest {
  imageUrls: string[];
  mediaKind: MediaKind;
}
export type ParseResult = { ok: true; value: ParsedAnalyseRequest } | { ok: false; status: number; error: string };

const ALLOWED_MIME = /^image\/(jpeg|jpg|png|webp|gif|heic|heif|avif)$/i;

function toDataUrl(imageBase64: unknown, mimeType: unknown): string | null {
  if (typeof imageBase64 !== "string" || !imageBase64) return null;
  if (imageBase64.startsWith("data:")) return imageBase64;
  const mime = typeof mimeType === "string" && ALLOWED_MIME.test(mimeType) ? mimeType : "image/jpeg";
  return `data:${mime};base64,${imageBase64}`;
}

// deno-lint-ignore no-explicit-any
export function parseAnalyseRequest(body: any): ParseResult {
  if (!body || typeof body !== "object") return { ok: false, status: 400, error: "Invalid JSON body" };

  if (Array.isArray(body.images)) {
    if (body.images.length === 0) return { ok: false, status: 400, error: "images must not be empty" };
    if (body.images.length > MAX_FRAMES) return { ok: false, status: 400, error: `At most ${MAX_FRAMES} frames are accepted` };
    const imageUrls: string[] = [];
    for (const it of body.images) {
      const url = typeof it === "string" ? toDataUrl(it, "image/jpeg") : toDataUrl(it?.imageBase64, it?.mimeType);
      if (!url) return { ok: false, status: 400, error: "Every entry in images needs imageBase64" };
      imageUrls.push(url);
    }
    if (imageUrls.reduce((n, u) => n + u.length, 0) > MAX_TOTAL_BASE64_CHARS) {
      return { ok: false, status: 413, error: "Frames are too large; send smaller or fewer frames" };
    }
    const kind = (MEDIA_KINDS as readonly string[]).includes(body.mediaKind) ? body.mediaKind as MediaKind : "video";
    return { ok: true, value: { imageUrls, mediaKind: imageUrls.length > 1 ? kind : "image" } };
  }

  const url = toDataUrl(body.imageBase64, body.mimeType);
  if (!url) return { ok: false, status: 400, error: "imageBase64 is required" };
  if (url.length > MAX_TOTAL_BASE64_CHARS) return { ok: false, status: 413, error: "Image is too large" };
  return { ok: true, value: { imageUrls: [url], mediaKind: "image" } };
}
