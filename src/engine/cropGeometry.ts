import { AspectPreset, CropData, isCropModified } from './types';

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
