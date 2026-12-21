/**
 * Client-side computational photography helpers (used on Web preview / non-Camera2 fallback).
 * Android APK performs these natively in Camera2 (OIS/EIS, gyro anti-shake, HQ NR,
 * multi-frame sharpness burst, temporal denoise, bracketed HDR fusion, and DngCreator RAW).
 */

export function scoreSharpness(canvas: HTMLCanvasElement): number {
  const maxDim = 256;
  const scale = Math.min(1, maxDim / Math.max(1, canvas.width, canvas.height));
  const w = Math.max(8, Math.round(canvas.width * scale));
  const h = Math.max(8, Math.round(canvas.height * scale));
  const tmp = document.createElement('canvas');
  tmp.width = w;
  tmp.height = h;
  const ctx = tmp.getContext('2d', { willReadFrequently: true });
  if (!ctx) return 0;
  ctx.drawImage(canvas, 0, 0, w, h);
  const data = ctx.getImageData(0, 0, w, h).data;
  tmp.width = 0;
  tmp.height = 0;

  const luma = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const o = i * 4;
    luma[i] = 0.2126 * data[o] + 0.7152 * data[o + 1] + 0.0722 * data[o + 2];
  }

  // Variance of 4-neighbor Laplacian operator
  let sum = 0;
  let sumSq = 0;
  let count = 0;
  for (let y = 1; y < h - 1; y++) {
    const row = y * w;
    for (let x = 1; x < w - 1; x++) {
      const idx = row + x;
      const lap =
        luma[idx - w] + luma[idx + w] + luma[idx - 1] + luma[idx + 1] - 4 * luma[idx];
      sum += lap;
      sumSq += lap * lap;
      count++;
    }
  }
  if (count === 0) return 0;
  const mean = sum / count;
  return sumSq / count - mean * mean;
}

/**
 * Multi-frame temporal denoise with motion/edge rejection threshold.
 * Static pixels average out random sensor noise while moving subjects stay crisp.
 */
export function blendDenoiseFrames(frames: HTMLCanvasElement[]): HTMLCanvasElement {
  if (frames.length === 0) {
    throw new Error('No frames to denoise');
  }
  if (frames.length === 1) return frames[0];

  const base = frames[0];
  const w = base.width;
  const h = base.height;
  const out = document.createElement('canvas');
  out.width = w;
  out.height = h;
  const outCtx = out.getContext('2d', { willReadFrequently: true });
  if (!outCtx) return base;

  const refCtx = base.getContext('2d', { willReadFrequently: true });
  if (!refCtx) return base;
  const refImg = refCtx.getImageData(0, 0, w, h);
  const refData = refImg.data;
  const total = refData.length;

  const accR = new Float32Array(w * h);
  const accG = new Float32Array(w * h);
  const accB = new Float32Array(w * h);
  const accW = new Float32Array(w * h);

  for (let p = 0, o = 0; o < total; p++, o += 4) {
    accR[p] = refData[o];
    accG[p] = refData[o + 1];
    accB[p] = refData[o + 2];
    accW[p] = 1;
  }

  for (let f = 1; f < frames.length; f++) {
    const c = frames[f];
    if (c.width !== w || c.height !== h) continue;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    if (!ctx) continue;
    const d = ctx.getImageData(0, 0, w, h).data;
    for (let p = 0, o = 0; o < total; p++, o += 4) {
      const dr = d[o] - refData[o];
      const dg = d[o + 1] - refData[o + 1];
      const db = d[o + 2] - refData[o + 2];
      const diff = (Math.abs(dr) + Math.abs(dg) + Math.abs(db)) / 3;
      // Reject moving pixels softly to avoid ghosting
      if (diff > 36) continue;
      const weight = 1 - (diff / 36) * 0.7;
      accR[p] += d[o] * weight;
      accG[p] += d[o + 1] * weight;
      accB[p] += d[o + 2] * weight;
      accW[p] += weight;
    }
  }

  const outData = refImg.data;
  for (let p = 0, o = 0; o < total; p++, o += 4) {
    const inv = 1 / accW[p];
    outData[o] = Math.max(0, Math.min(255, Math.round(accR[p] * inv)));
    outData[o + 1] = Math.max(0, Math.min(255, Math.round(accG[p] * inv)));
    outData[o + 2] = Math.max(0, Math.min(255, Math.round(accB[p] * inv)));
    outData[o + 3] = 255;
  }
  outCtx.putImageData(refImg, 0, 0);
  return out;
}

/**
 * Exposure-weighted Mertens-style HDR fusion across multiple frames.
 */
export function blendHdrFrames(frames: HTMLCanvasElement[]): HTMLCanvasElement {
  if (frames.length === 0) {
    throw new Error('No frames for HDR');
  }
  if (frames.length === 1) return frames[0];

  const w = frames[0].width;
  const h = frames[0].height;
  const out = document.createElement('canvas');
  out.width = w;
  out.height = h;
  const outCtx = out.getContext('2d', { willReadFrequently: true });
  if (!outCtx) return frames[0];

  const nPx = w * h;
  const accR = new Float32Array(nPx);
  const accG = new Float32Array(nPx);
  const accB = new Float32Array(nPx);
  const accW = new Float32Array(nPx);

  for (let f = 0; f < frames.length; f++) {
    const ctx = frames[f].getContext('2d', { willReadFrequently: true });
    if (!ctx) continue;
    const d = ctx.getImageData(0, 0, w, h).data;
    for (let p = 0, o = 0; p < nPx; p++, o += 4) {
      const r = d[o] / 255;
      const g = d[o + 1] / 255;
      const b = d[o + 2] / 255;
      const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      const dist = luma - 0.5;
      // Gaussian well-exposedness weight centered at midtone 0.5
      const wellExp = Math.exp(-(dist * dist) / (2 * 0.22 * 0.22)) + 0.01;
      accR[p] += d[o] * wellExp;
      accG[p] += d[o + 1] * wellExp;
      accB[p] += d[o + 2] * wellExp;
      accW[p] += wellExp;
    }
  }

  const outImg = outCtx.createImageData(w, h);
  const od = outImg.data;
  for (let p = 0, o = 0; p < nPx; p++, o += 4) {
    const inv = accW[p] > 0 ? 1 / accW[p] : 1;
    od[o] = Math.max(0, Math.min(255, Math.round(accR[p] * inv)));
    od[o + 1] = Math.max(0, Math.min(255, Math.round(accG[p] * inv)));
    od[o + 2] = Math.max(0, Math.min(255, Math.round(accB[p] * inv)));
    od[o + 3] = 255;
  }
  outCtx.putImageData(outImg, 0, 0);
  return out;
}

/**
 * Applies a smooth Highlight/Shadow tone curve and optional gentle unsharp detail mask
 * directly onto a captured canvas (Web preview path).
 */
export function applyPreCaptureToneAndDetail(
  canvas: HTMLCanvasElement,
  highlights: number,
  shadows: number,
  detail: boolean,
): void {
  if (highlights === 0 && shadows === 0 && !detail) return;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return;
  const w = canvas.width;
  const h = canvas.height;
  const img = ctx.getImageData(0, 0, w, h);
  const d = img.data;

  // Build 256-entry LUT matching smooth highlight/shadow recovery
  const lut = new Uint8ClampedArray(256);
  const hAmt = highlights / 100; // -1..1 (negative recovers highlights)
  const sAmt = shadows / 100; // -1..1 (positive lifts shadows)
  for (let i = 0; i < 256; i++) {
    const x = i / 255;
    const shMask = (1 - x) * (1 - x) * x * 4.0;
    const hiMask = x * x * (1 - x) * 4.0;
    const y = x + sAmt * 0.28 * shMask + hAmt * 0.28 * hiMask;
    lut[i] = Math.max(0, Math.min(255, Math.round(y * 255)));
  }

  for (let i = 0; i < d.length; i += 4) {
    d[i] = lut[d[i]];
    d[i + 1] = lut[d[i + 1]];
    d[i + 2] = lut[d[i + 2]];
  }

  if (detail && w > 4 && h > 4) {
    const src = new Uint8ClampedArray(d);
    const strength = 0.24;
    for (let y = 1; y < h - 1; y++) {
      const row = y * w;
      for (let x = 1; x < w - 1; x++) {
        const o = (row + x) * 4;
        for (let ch = 0; ch < 3; ch++) {
          const avg =
            (src[o - w * 4 + ch] +
              src[o + w * 4 + ch] +
              src[o - 4 + ch] +
              src[o + 4 + ch]) *
            0.25;
          const v = src[o + ch] + (src[o + ch] - avg) * strength;
          d[o + ch] = v < 0 ? 0 : v > 255 ? 255 : v;
        }
      }
    }
  }

  ctx.putImageData(img, 0, 0);
}
