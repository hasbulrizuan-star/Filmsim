import { AspectPreset, CropData, isCropModified, LinearHdrBuffer } from './types';

export const ASPECT_RATIO_OPTIONS: Array<{ id: AspectPreset; label: string; ratio: number | null }> = [
  { id: 'original', label: 'Original', ratio: null },
  { id: 'free', label: 'Free', ratio: null },
  { id: '1:1', label: '1:1', ratio: 1 },
  { id: '4:5', label: '4:5', ratio: 4 / 5 },
  { id: '3:4', label: '3:4', ratio: 3 / 4 },
  { id: '2:3', label: '2:3', ratio: 2 / 3 },
  { id: '16:9', label: '16:9', ratio: 16 / 9 },
  { id: '9:16', label: '9:16', ratio: 9 / 16 },
];

export function aspectRatioValue(preset: AspectPreset, origW: number, origH: number): number | null {
  if (preset === 'original') return origW / Math.max(1, origH);
  const found = ASPECT_RATIO_OPTIONS.find((o) => o.id === preset);
  return found ? found.ratio : null;
}

/**
 * Computes the minimum uniform scale factor so a straightened image
 * fills its axis-aligned crop box without exposing blank corner triangles.
 */
export function straightenCoverScale(w: number, h: number, angleDeg: number): number {
  const rad = (Math.abs(angleDeg) * Math.PI) / 180;
  if (rad < 0.0005) return 1;
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  return Math.max((w * c + h * s) / Math.max(1, w), (w * s + h * c) / Math.max(1, h));
}

/**
 * Returns the centered largest crop rect fitting the target aspect ratio (normalized 0..1).
 */
export function computeCenteredAspectCrop(
  imageW: number,
  imageH: number,
  aspect: AspectPreset,
): { x: number; y: number; w: number; h: number } {
  const targetRatio = aspectRatioValue(aspect, imageW, imageH);
  if (!targetRatio) return { x: 0, y: 0, w: 1, h: 1 };

  const currentRatio = imageW / Math.max(1, imageH);
  if (targetRatio > currentRatio) {
    // Crop height
    const h = Math.min(1, currentRatio / targetRatio);
    return { x: 0, y: (1 - h) * 0.5, w: 1, h };
  } else {
    // Crop width
    const w = Math.min(1, targetRatio / currentRatio);
    return { x: (1 - w) * 0.5, y: 0, w, h: 1 };
  }
}

/**
 * Applies rotation90, flipX, flipY, straighten, and crop to a canvas.
 * Returns the original canvas directly when crop is untouched (zero overhead!).
 */
export function buildCroppedCanvas(
  source: HTMLCanvasElement,
  crop: CropData,
  maxOutEdge?: number,
): HTMLCanvasElement {
  if (!isCropModified(crop)) {
    if (!maxOutEdge || Math.max(source.width, source.height) <= maxOutEdge) {
      return source;
    }
    const scale = maxOutEdge / Math.max(source.width, source.height);
    const out = document.createElement('canvas');
    out.width = Math.max(1, Math.round(source.width * scale));
    out.height = Math.max(1, Math.round(source.height * scale));
    const ctx = out.getContext('2d');
    if (ctx) {
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(source, 0, 0, out.width, out.height);
    }
    return out;
  }

  const sw = source.width;
  const sh = source.height;
  const rot90 = ((crop.rotation90 % 360) + 360) % 360;
  const swap = rot90 === 90 || rot90 === 270;
  const rotW = swap ? sh : sw;
  const rotH = swap ? sw : sh;

  // Step 1: apply 90-degree rotation + flip + straighten onto intermediate frame
  const mid = document.createElement('canvas');
  mid.width = rotW;
  mid.height = rotH;
  const mctx = mid.getContext('2d');
  if (!mctx) return source;

  mctx.imageSmoothingEnabled = true;
  mctx.imageSmoothingQuality = 'high';
  mctx.save();
  mctx.translate(rotW / 2, rotH / 2);
  if (crop.flipX || crop.flipY) {
    mctx.scale(crop.flipX ? -1 : 1, crop.flipY ? -1 : 1);
  }
  const totalRad = ((rot90 + crop.straighten) * Math.PI) / 180;
  const scaleCover = straightenCoverScale(rotW, rotH, crop.straighten);
  mctx.rotate(totalRad);
  mctx.scale(scaleCover, scaleCover);
  mctx.drawImage(source, -sw / 2, -sh / 2, sw, sh);
  mctx.restore();

  // Step 2: slice normalized crop box
  const cx = Math.max(0, Math.min(0.98, crop.x)) * rotW;
  const cy = Math.max(0, Math.min(0.98, crop.y)) * rotH;
  const cw = Math.max(0.05, Math.min(1 - crop.x, crop.w)) * rotW;
  const ch = Math.max(0.05, Math.min(1 - crop.y, crop.h)) * rotH;

  let outW = Math.max(1, Math.round(cw));
  let outH = Math.max(1, Math.round(ch));
  if (maxOutEdge && Math.max(outW, outH) > maxOutEdge) {
    const s = maxOutEdge / Math.max(outW, outH);
    outW = Math.max(1, Math.round(outW * s));
    outH = Math.max(1, Math.round(outH * s));
  }

  const out = document.createElement('canvas');
  out.width = outW;
  out.height = outH;
  const octx = out.getContext('2d');
  if (octx) {
    octx.imageSmoothingEnabled = true;
    octx.imageSmoothingQuality = 'high';
    octx.drawImage(mid, cx, cy, cw, ch, 0, 0, outW, outH);
  }

  mid.width = 0;
  mid.height = 0;
  return out;
}

/**
 * Returns the dimensions of the rotated (but uncropped) frame, useful for interactive Crop UI.
 */
export function getRotatedDimensions(
  w: number,
  h: number,
  rotation90: number,
): { w: number; h: number } {
  const r = ((rotation90 % 360) + 360) % 360;
  return r === 90 || r === 270 ? { w: h, h: w } : { w, h };
}

/**
 * Applies EXIF orientation tag (1..8) directly in linear floating-point space
 * with zero 8-bit quantization or clipping.
 */
export function orientLinearHdrBuffer(
  src: LinearHdrBuffer,
  orientation: number,
): LinearHdrBuffer {
  if (!orientation || orientation <= 1) return src;
  const { width: sw, height: sh, data: sd } = src;
  const swapped = orientation >= 5 && orientation <= 8;
  const dw = swapped ? sh : sw;
  const dh = swapped ? sw : sh;
  const out = new Float32Array(dw * dh * 4);

  for (let sy = 0; sy < sh; sy++) {
    for (let sx = 0; sx < sw; sx++) {
      let dx = sx;
      let dy = sy;
      switch (orientation) {
        case 2: dx = sw - 1 - sx; dy = sy; break;
        case 3: dx = sw - 1 - sx; dy = sh - 1 - sy; break;
        case 4: dx = sx; dy = sh - 1 - sy; break;
        case 5: dx = sy; dy = sx; break;
        case 6: dx = sh - 1 - sy; dy = sx; break;
        case 7: dx = sh - 1 - sy; dy = sw - 1 - sx; break;
        case 8: dx = sy; dy = sw - 1 - sx; break;
        default: break;
      }
      const si = (sy * sw + sx) * 4;
      const di = (dy * dw + dx) * 4;
      out[di] = sd[si];
      out[di + 1] = sd[si + 1];
      out[di + 2] = sd[si + 2];
      out[di + 3] = sd[si + 3];
    }
  }
  return { width: dw, height: dh, data: out, peak: src.peak };
}

/**
 * Applies rotation90, flipX, flipY, straighten, crop, and optional resize directly
 * in linear float RGBA space using bilinear interpolation (zero 8-bit clamping).
 */
export function buildCroppedLinearHdr(
  source: LinearHdrBuffer,
  crop: CropData,
  maxOutEdge?: number,
): LinearHdrBuffer {
  const sw = source.width;
  const sh = source.height;
  const sd = source.data;
  const unmodified = !isCropModified(crop);

  if (unmodified && (!maxOutEdge || Math.max(sw, sh) <= maxOutEdge)) {
    return source;
  }

  const rot90 = ((crop.rotation90 % 360) + 360) % 360;
  const swap = rot90 === 90 || rot90 === 270;
  const rotW = swap ? sh : sw;
  const rotH = swap ? sw : sh;

  const cx = unmodified ? 0 : Math.max(0, Math.min(0.98, crop.x)) * rotW;
  const cy = unmodified ? 0 : Math.max(0, Math.min(0.98, crop.y)) * rotH;
  const cw = unmodified ? rotW : Math.max(0.05, Math.min(1 - crop.x, crop.w)) * rotW;
  const ch = unmodified ? rotH : Math.max(0.05, Math.min(1 - crop.y, crop.h)) * rotH;

  let outW = Math.max(1, Math.round(cw));
  let outH = Math.max(1, Math.round(ch));
  if (maxOutEdge && Math.max(outW, outH) > maxOutEdge) {
    const s = maxOutEdge / Math.max(outW, outH);
    outW = Math.max(1, Math.round(outW * s));
    outH = Math.max(1, Math.round(outH * s));
  }

  const out = new Float32Array(outW * outH * 4);
  const rad = -((rot90 + crop.straighten) * Math.PI) / 180;
  const cosR = Math.cos(rad);
  const sinR = Math.sin(rad);
  const invScale = 1 / straightenCoverScale(rotW, rotH, crop.straighten);
  const halfRotW = rotW * 0.5;
  const halfRotH = rotH * 0.5;
  const halfSw = sw * 0.5;
  const halfSh = sh * 0.5;
  const flipX = crop.flipX ? -1 : 1;
  const flipY = crop.flipY ? -1 : 1;
  let peak = 0;

  for (let oy = 0; oy < outH; oy++) {
    const ry = cy + ((oy + 0.5) / outH) * ch - halfRotH;
    for (let ox = 0; ox < outW; ox++) {
      const rx = cx + ((ox + 0.5) / outW) * cw - halfRotW;
      let sx: number;
      let sy: number;
      if (unmodified) {
        sx = ((ox + 0.5) / outW) * sw - 0.5;
        sy = ((oy + 0.5) / outH) * sh - 0.5;
      } else {
        const fx = rx * flipX;
        const fy = ry * flipY;
        sx = (fx * cosR - fy * sinR) * invScale + halfSw - 0.5;
        sy = (fx * sinR + fy * cosR) * invScale + halfSh - 0.5;
      }

      if (sx < 0) sx = 0;
      else if (sx > sw - 1) sx = sw - 1;
      if (sy < 0) sy = 0;
      else if (sy > sh - 1) sy = sh - 1;

      const x0 = sx | 0;
      const y0 = sy | 0;
      const x1 = x0 + 1 < sw ? x0 + 1 : x0;
      const y1 = y0 + 1 < sh ? y0 + 1 : y0;
      const fxW = sx - x0;
      const fyW = sy - y0;
      const w00 = (1 - fxW) * (1 - fyW);
      const w10 = fxW * (1 - fyW);
      const w01 = (1 - fxW) * fyW;
      const w11 = fxW * fyW;

      const i00 = (y0 * sw + x0) * 4;
      const i10 = (y0 * sw + x1) * 4;
      const i01 = (y1 * sw + x0) * 4;
      const i11 = (y1 * sw + x1) * 4;

      const di = (oy * outW + ox) * 4;
      const r = sd[i00] * w00 + sd[i10] * w10 + sd[i01] * w01 + sd[i11] * w11;
      const g = sd[i00 + 1] * w00 + sd[i10 + 1] * w10 + sd[i01 + 1] * w01 + sd[i11 + 1] * w11;
      const b = sd[i00 + 2] * w00 + sd[i10 + 2] * w10 + sd[i01 + 2] * w01 + sd[i11 + 2] * w11;
      out[di] = r;
      out[di + 1] = g;
      out[di + 2] = b;
      out[di + 3] = 1;
      if (r > peak) peak = r;
      if (g > peak) peak = g;
      if (b > peak) peak = b;
    }
  }

  return { width: outW, height: outH, data: out, peak };
}
