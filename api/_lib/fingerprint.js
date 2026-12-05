// Flyer fingerprints. ONE implementation shared by api/fingerprint.js and scripts/backfill_flyer_fingerprints.mjs,
// so stored and new hashes are always comparable. Changing anything here (or the sharp version, which is pinned in
// package.json) means re-running the backfill for every row.
//
//   sha256 : hex SHA-256 of the exact stored bytes (exact-duplicate test)
//   phash  : 64-bit difference hash (dHash) as 16 hex chars. Pipeline: honour EXIF orientation (.rotate()),
//            flatten any alpha onto black, grayscale, resize to 9x8 with fit 'fill' and lanczos3, then for each row
//            bit = left pixel > right pixel, row-major, most significant bit first. Same as the original site's dHash
//            plus the rotate / flatten steps.
//   width, height : displayed size (after EXIF rotation); bytes; mime (from the decoder)
import { createHash } from 'node:crypto'
import sharp from 'sharp'

export const FP_VERSION = 1
export const MAX_INPUT_PIXELS = 60_000_000 // ~ 7700 x 7700; bigger files are refused, not decoded (memory)
export const MAX_IMAGE_BYTES = 30 * 1024 * 1024

const MIME = { jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', avif: 'image/avif', heif: 'image/heif', tiff: 'image/tiff' }

export function sha256Hex(buf) { return createHash('sha256').update(buf).digest('hex') }

// HEIC / HEIF (iPhone photos): ISO-BMFF 'ftyp' box with a HEIF brand. The bundled libvips can't decode them.
export function isHeif(buf) {
  if (!buf || buf.length < 12 || buf.toString('latin1', 4, 8) !== 'ftyp') return false
  return /^(heic|heix|hevc|hevx|heim|heis|mif1|msf1)$/.test(buf.toString('latin1', 8, 12))
}

export class FingerprintError extends Error {
  constructor(code, message) { super(message); this.code = code }
}

export async function dhashHex(buf) {
  const { data, info } = await sharp(buf, { limitInputPixels: MAX_INPUT_PIXELS, failOn: 'error', pages: 1 })
    .rotate()
    .flatten({ background: '#000000' })
    .grayscale()
    .resize(9, 8, { fit: 'fill', kernel: 'lanczos3' })
    .toColourspace('b-w')
    .raw()
    .toBuffer({ resolveWithObject: true })
  if (info.width !== 9 || info.height !== 8 || info.channels !== 1) throw new FingerprintError('decode', 'Unexpected dHash raster')
  let hex = ''
  for (let y = 0; y < 8; y++) {
    let nibbleHi = 0, nibbleLo = 0
    for (let x = 0; x < 8; x++) {
      const bit = data[y * 9 + x] > data[y * 9 + x + 1] ? 1 : 0
      if (x < 4) nibbleHi = (nibbleHi << 1) | bit
      else nibbleLo = (nibbleLo << 1) | bit
    }
    hex += nibbleHi.toString(16) + nibbleLo.toString(16)
  }
  return hex
}

export async function fingerprintImage(buf) {
  if (!buf || !buf.length) throw new FingerprintError('empty', 'Empty file')
  if (buf.length > MAX_IMAGE_BYTES) throw new FingerprintError('too_large', 'Image is over 30 MB')
  if (isHeif(buf)) throw new FingerprintError('unsupported', 'HEIC photos can’t be read here. Save it as JPG or PNG and upload that.')
  let meta
  try { meta = await sharp(buf, { limitInputPixels: MAX_INPUT_PIXELS, pages: 1 }).metadata() } catch (e) {
    const m = String(e?.message || e)
    if (/pixel limit/i.test(m)) throw new FingerprintError('too_many_pixels', 'Image is too large to read')
    if (/heif|heic|compression format has not been built/i.test(m)) throw new FingerprintError('unsupported', 'This image format can’t be read. Save it as JPG or PNG.')
    throw new FingerprintError('decode', 'Could not read the image')
  }
  if ((meta.width || 0) * (meta.pageHeight || meta.height || 0) > MAX_INPUT_PIXELS) throw new FingerprintError('too_many_pixels', 'Image is too large to read')
  let phash
  try { phash = await dhashHex(buf) } catch (e) {
    if (e instanceof FingerprintError) throw e
    throw new FingerprintError(/heif|heic/i.test(String(e?.message)) ? 'unsupported' : 'decode', 'Could not read the image')
  }
  const rotated = (meta.orientation || 1) >= 5
  const w = meta.width || 0, h = meta.pageHeight || meta.height || 0
  return {
    v: FP_VERSION,
    sha256: sha256Hex(buf),
    phash,
    width: rotated ? h : w,
    height: rotated ? w : h,
    bytes: buf.length,
    mime: MIME[meta.format] || (meta.format ? `image/${meta.format}` : null),
  }
}

export function hamming(a, b) {
  if (!/^[0-9a-f]{16}$/.test(a || '') || !/^[0-9a-f]{16}$/.test(b || '')) return null
  let x = BigInt('0x' + a) ^ BigInt('0x' + b), n = 0
  while (x) { n += Number(x & 1n); x >>= 1n }
  return n
}

// 0..100, like the original's score: 100 = identical hash, 0 = half the bits differ (unrelated).
export function similarity(a, b) {
  const d = hamming(a, b)
  return d == null ? null : Math.max(0, Math.round(100 * (1 - d / 32)))
}

// The signature api/fingerprint.js adds so submit_flyer can tell server-made fingerprints from client-supplied ones:
// HMAC-SHA256(key, "v|sha256|phash|width|height|bytes|url") as hex. Same string as he_fp_payload() in SQL.
export function fpPayload(fp, url) {
  return [fp.v ?? FP_VERSION, fp.sha256, fp.phash ?? '', fp.width ?? '', fp.height ?? '', fp.bytes ?? '', url ?? ''].join('|')
}
