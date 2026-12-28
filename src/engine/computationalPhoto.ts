/**
 * GCam / Pixel HDR+-inspired full-resolution computational photography engine
 * (used on Web / Windows 11 Electron and non-Camera2 fallback).
 *
 * Key techniques (always preserving 100% native capture resolution):
 * - Sharpest base-frame selection (Tenengrad gradient energy + Laplacian variance)
 * - Coarse-to-fine pyramidal luma alignment (with gain-normalization for HDR brackets)
 * - Robust Cauchy temporal merge in YCbCr (separate luma/chroma noise sigmas + ghost rejection)
 * - Noise-floor adaptive low-light denoising (stronger in noisy shadows, preserves crisp edges)
 * - Mertens-style multi-frame exposure fusion (exposedness x local contrast x saturation)
 *   with soft shadow lift & highlight roll-off
 * - Luma-only noise-cored, halo-clamped unsharp sharpening (Sabre-inspired crispness)
 */

const SRGB_TO_LIN = new Float32Array(256);
const LIN_TO_SRGB_4096 = new Uint8Array(4096);
const WELL_EXP_LUT = new Float32Array(256);
for (let i = 0; i < 256; i++) {
  const v = i / 255;
  SRGB_TO_LIN[i] = v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  const dist = v - 0.50;
  WELL_EXP_LUT[i] = Math.exp(-(dist * dist) / (2 * 0.24 * 0.24)) + 0.008;
}
for (let i = 0; i < 4096; i++) {
  const l = i / 4095;
  const s = l <= 0.0031308 ? l * 12.92 : 1.055 * Math.pow(l, 1 / 2.4) - 0.055;
  LIN_TO_SRGB_4096[i] = s <= 0 ? 0 : s >= 1 ? 255 : Math.round(s * 255);
}

/**
 * Black-point-preserving C1-continuous HDR shoulder curve (zero haze, zero lifted blacks).
 * Linear values 0..0.72 pass through untouched for deep blacks and crisp midtone contrast;
 * recovered HDR highlights >0.72 compress smoothly toward 1.0 instead of clipping white.
 */
function hdrToneMapScalar(x: number): number {
  if (x <= 0) return 0;
  if (x <= 0.72) return x;
  const excess = x - 0.72;
  return 0.72 + (0.28 * excess) / (0.28 + excess);
}

function linToSrgbByteFast(l: number): number {
  if (l <= 0) return 0;
  if (l >= 1) return 255;
  return LIN_TO_SRGB_4096[(l * 4095 + 0.5) | 0];
}

interface LumaProxy {
  w: number;
  h: number;
  luma: Float32Array;
  mean: number;
  std: number;
  sharpness: number;
  noiseSigma: number;
}

function buildLumaProxy(canvas: HTMLCanvasElement, maxDim = 192): LumaProxy {
  const scale = Math.min(1, maxDim / Math.max(1, canvas.width, canvas.height));
  const w = Math.max(16, Math.round(canvas.width * scale));
  const h = Math.max(16, Math.round(canvas.height * scale));
  const tmp = document.createElement('canvas');
  tmp.width = w;
  tmp.height = h;
  const ctx = tmp.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    return { w: 16, h: 16, luma: new Float32Array(256), mean: 128, std: 1, sharpness: 0, noiseSigma: 4 };
  }
  ctx.drawImage(canvas, 0, 0, w, h);
  const data = ctx.getImageData(0, 0, w, h).data;
  tmp.width = 0;
  tmp.height = 0;

  const n = w * h;
  const luma = new Float32Array(n);
  let mean = 0;
  for (let i = 0, o = 0; i < n; i++, o += 4) {
    const y = 0.2126 * data[o] + 0.7152 * data[o + 1] + 0.0722 * data[o + 2];
    luma[i] = y;
    mean += y;
  }
  mean /= Math.max(1, n);

  let varSum = 0;
  for (let i = 0; i < n; i++) {
    const d = luma[i] - mean;
    varSum += d * d;
  }
  const std = Math.max(1, Math.sqrt(varSum / Math.max(1, n)));

  // Combined Tenengrad + Laplacian variance sharpness + MAD noise estimator
  let tenenSum = 0;
  let lapSum = 0;
  let lapSq = 0;
  const absLaps: number[] = [];
  let count = 0;
  for (let y = 1; y < h - 1; y++) {
    const row = y * w;
    for (let x = 1; x < w - 1; x++) {
      const idx = row + x;
      const gx = luma[idx + 1] - luma[idx - 1];
      const gy = luma[idx + w] - luma[idx - w];
      tenenSum += gx * gx + gy * gy;
      const lap =
        luma[idx - w] + luma[idx + w] + luma[idx - 1] + luma[idx + 1] - 4 * luma[idx];
      lapSum += lap;
      lapSq += lap * lap;
      if ((x & 3) === 0 && (y & 3) === 0) absLaps.push(Math.abs(lap));
      count++;
    }
  }
  const lapMean = count > 0 ? lapSum / count : 0;
  const lapVar = count > 0 ? Math.max(0, lapSq / count - lapMean * lapMean) : 0;
  const tenen = count > 0 ? tenenSum / count : 0;
  const sharpness = tenen * 0.6 + lapVar * 0.4;

  // Robust Immerkaer-like noise sigma estimate from lower quartile of |Laplacian|
  let noiseSigma = 3.5;
  if (absLaps.length > 16) {
    absLaps.sort((a, b) => a - b);
    const q = absLaps[Math.floor(absLaps.length * 0.35)];
    noiseSigma = Math.max(2.0, Math.min(20.0, q * 0.85));
  }

  return { w, h, luma, mean, std, sharpness, noiseSigma };
}

function downsampleLuma(src: Float32Array, w: number, h: number): { w: number; h: number; luma: Float32Array } {
  const nw = Math.max(8, w >> 1);
  const nh = Math.max(8, h >> 1);
  const out = new Float32Array(nw * nh);
  for (let y = 0; y < nh; y++) {
    const sy = Math.min(h - 2, y * 2);
    for (let x = 0; x < nw; x++) {
      const sx = Math.min(w - 2, x * 2);
      const i = sy * w + sx;
      out[y * nw + x] = (src[i] + src[i + 1] + src[i + w] + src[i + w + 1]) * 0.25;
    }
  }
  return { w: nw, h: nh, luma: out };
}

function findBestShift(
  ref: Float32Array,
  mov: Float32Array,
  w: number,
  h: number,
  centerDx: number,
  centerDy: number,
  radius: number,
): { dx: number; dy: number } {
  const x0 = Math.max(2, Math.floor(w * 0.14));
  const x1 = Math.min(w - 2, Math.ceil(w * 0.86));
  const y0 = Math.max(2, Math.floor(h * 0.14));
  const y1 = Math.min(h - 2, Math.ceil(h * 0.86));

  let bestDx = centerDx;
  let bestDy = centerDy;
  let bestErr = Infinity;

  for (let dy = centerDy - radius; dy <= centerDy + radius; dy++) {
    for (let dx = centerDx - radius; dx <= centerDx + radius; dx++) {
      let err = 0;
      let count = 0;
      for (let y = y0; y < y1; y += 2) {
        const my = y + dy;
        if (my < 1 || my >= h - 1) continue;
        const rRow = y * w;
        const mRow = my * w;
        for (let x = x0; x < x1; x += 2) {
          const mx = x + dx;
          if (mx < 1 || mx >= w - 1) continue;
          err += Math.abs(ref[rRow + x] - mov[mRow + mx]);
          count++;
        }
      }
      if (count > 24) {
        const avg = err / count;
        if (avg < bestErr) {
          bestErr = avg;
          bestDx = dx;
          bestDy = dy;
        }
      }
    }
  }
  return { dx: bestDx, dy: bestDy };
}

function normalizeLuma(luma: Float32Array, mean: number, std: number): Float32Array {
  const out = new Float32Array(luma.length);
  const inv = 1 / Math.max(4, std);
  for (let i = 0; i < luma.length; i++) {
    out[i] = (luma[i] - mean) * inv;
  }
  return out;
}

/**
 * Estimates full-resolution translational shift (dx, dy) aligning `mov` onto `ref`.
 * Returns integer offsets such that `mov(x + dx, y + dy)` matches `ref(x, y)`.
 */
function alignProxyShift(
  ref: LumaProxy,
  mov: LumaProxy,
  fullW: number,
  fullH: number,
  gainNormalize: boolean,
): { dx: number; dy: number } {
  const rArr = gainNormalize ? normalizeLuma(ref.luma, ref.mean, ref.std) : ref.luma;
  const mArr = gainNormalize ? normalizeLuma(mov.luma, mov.mean, mov.std) : mov.luma;

  const rHalf = downsampleLuma(rArr, ref.w, ref.h);
  const mHalf = downsampleLuma(mArr, mov.w, mov.h);
  const coarse = findBestShift(rHalf.luma, mHalf.luma, rHalf.w, rHalf.h, 0, 0, 6);
  const fine = findBestShift(rArr, mArr, ref.w, ref.h, coarse.dx * 2, coarse.dy * 2, 2);

  const sx = fullW / Math.max(1, ref.w);
  const sy = fullH / Math.max(1, ref.h);
  return {
    dx: Math.round(fine.dx * sx),
    dy: Math.round(fine.dy * sy),
  };
}

function refineShiftFullRes(
  refData: Uint8ClampedArray,
  movData: Uint8ClampedArray,
  w: number,
  h: number,
  estDx: number,
  estDy: number,
  gainNormalize: boolean,
  refMean: number,
  movMean: number,
): { dx: number; dy: number } {
  const patch = Math.min(128, Math.floor(Math.min(w, h) * 0.22));
  const cx = Math.floor((w - patch) / 2);
  const cy = Math.floor((h - patch) / 2);
  const radius = 2;
  const step = Math.max(2, Math.floor(patch / 32));
  const gain = gainNormalize && movMean > 8 ? refMean / movMean : 1;

  let bestDx = estDx;
  let bestDy = estDy;
  let bestErr = Infinity;

  for (let dy = estDy - radius; dy <= estDy + radius; dy++) {
    for (let dx = estDx - radius; dx <= estDx + radius; dx++) {
      let err = 0;
      let count = 0;
      for (let py = 0; py < patch; py += step) {
        const ry = cy + py;
        const my = ry + dy;
        if (my < 0 || my >= h) continue;
        const rRow = ry * w;
        const mRow = my * w;
        for (let px = 0; px < patch; px += step) {
          const rx = cx + px;
          const mx = rx + dx;
          if (mx < 0 || mx >= w) continue;
          const ro = (rRow + rx) * 4;
          const mo = (mRow + mx) * 4;
          const rY = 0.2126 * refData[ro] + 0.7152 * refData[ro + 1] + 0.0722 * refData[ro + 2];
          const mY = (0.2126 * movData[mo] + 0.7152 * movData[mo + 1] + 0.0722 * movData[mo + 2]) * gain;
          err += Math.abs(rY - mY);
          count++;
        }
      }
      if (count > 20) {
        const avg = err / count;
        if (avg < bestErr) {
          bestErr = avg;
          bestDx = dx;
          bestDy = dy;
        }
      }
    }
  }
  return { dx: bestDx, dy: bestDy };
}

export function scoreSharpness(canvas: HTMLCanvasElement): number {
  return buildLumaProxy(canvas, 192).sharpness;
}

/**
 * GCam HDR+-style multi-frame temporal denoise (full native resolution):
 * - Selects the sharpest frame as reference
 * - Aligns every other frame with coarse-to-fine + full-res refinement
 * - Merges in YCbCr using noise-adaptive Cauchy robust kernels (separate luma/chroma)
 * - Cleans low-light shadow chroma noise gently while preserving crisp micro-contrast
 */
export function blendDenoiseFrames(
  frames: HTMLCanvasElement[],
  opts?: {
    precomputedProxies?: LumaProxy[];
    forcedRefIdx?: number;
    skipSharpen?: boolean;
  },
): HTMLCanvasElement {
  if (frames.length === 0) {
    throw new Error('No frames to denoise');
  }
  if (frames.length === 1) return frames[0];

  const proxies =
    opts?.precomputedProxies && opts.precomputedProxies.length === frames.length
      ? opts.precomputedProxies
      : frames.map((f) => buildLumaProxy(f, 192));
  let refIdx = 0;
  let bestSharp = -1;
  if (typeof opts?.forcedRefIdx === 'number' && opts.forcedRefIdx >= 0 && opts.forcedRefIdx < frames.length) {
    refIdx = opts.forcedRefIdx;
    bestSharp = proxies[refIdx].sharpness;
  } else {
    for (let i = 0; i < proxies.length; i++) {
      if (proxies[i].sharpness > bestSharp) {
        bestSharp = proxies[i].sharpness;
        refIdx = i;
      }
    }
  }

  const base = frames[refIdx];
  const refProxy = proxies[refIdx];
  const w = base.width;
  const h = base.height;
  const out = document.createElement('canvas');
  out.width = w;
  out.height = h;
  const outCtx = out.getContext('2d', { willReadFrequently: true });
  const refCtx = base.getContext('2d', { willReadFrequently: true });
  if (!outCtx || !refCtx) return base;

  const refImg = refCtx.getImageData(0, 0, w, h);
  const refData = refImg.data;
  const nPx = w * h;

  const accY = new Float32Array(nPx);
  const accCb = new Float32Array(nPx);
  const accCr = new Float32Array(nPx);
  const accWY = new Float32Array(nPx);
  const accWC = new Float32Array(nPx);

  // Balanced anchor bias (1.45 luma / 1.05 chroma) lets secondary frames cancel ~2x more noise
  // while edge protection keeps sharp detail crisp
  for (let p = 0, o = 0; p < nPx; p++, o += 4) {
    const r = refData[o];
    const g = refData[o + 1];
    const b = refData[o + 2];
    const y = 0.299 * r + 0.587 * g + 0.114 * b;
    accY[p] = y * 1.45;
    accCb[p] = (b - y) * 1.05;
    accCr[p] = (r - y) * 1.05;
    accWY[p] = 1.45;
    accWC[p] = 1.05;
  }

  // Stronger noise-adaptive luma sigma and wide chroma sigma kill both grain & color speckle cleanly
  const baseSigma = Math.max(5.5, refProxy.noiseSigma * 1.65);
  const maxSharp = Math.max(1e-3, bestSharp);

  for (let f = 0; f < frames.length; f++) {
    if (f === refIdx) continue;
    const c = frames[f];
    if (c.width !== w || c.height !== h) continue;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    if (!ctx) continue;
    const movData = ctx.getImageData(0, 0, w, h).data;

    const est = alignProxyShift(refProxy, proxies[f], w, h, false);
    const shift = refineShiftFullRes(
      refData,
      movData,
      w,
      h,
      est.dx,
      est.dy,
      false,
      refProxy.mean,
      proxies[f].mean,
    );
    const sharpRatio = Math.max(0.32, Math.min(1.0, Math.pow(proxies[f].sharpness / maxSharp, 1.15)));
    const wStride = w * 4;

    for (let y = 0; y < h; y++) {
      const my = y + shift.dy;
      if (my < 0 || my >= h) continue;
      const rRow = y * w;
      const mRow = my * w;
      for (let x = 0; x < w; x++) {
        const mx = x + shift.dx;
        if (mx < 0 || mx >= w) continue;
        const p = rRow + x;
        const ro = p * 4;
        const mo = (mRow + mx) * 4;

        const r = movData[mo];
        const g = movData[mo + 1];
        const b = movData[mo + 2];
        const yM = 0.299 * r + 0.587 * g + 0.114 * b;
        const cbM = b - yM;
        const crM = r - yM;

        const rr = refData[ro];
        const rg = refData[ro + 1];
        const rb = refData[ro + 2];
        const baseY = 0.299 * rr + 0.587 * rg + 0.114 * rb;
        const baseCb = rb - baseY;
        const baseCr = rr - baseY;

        // Edge-aware luma weight: keep strong edges crisp, merge flat/noisy regions aggressively
        let edgeMag = 0;
        if (x > 0 && x < w - 1 && y > 0 && y < h - 1) {
          const yL = 0.299 * refData[ro - 4] + 0.587 * refData[ro - 3] + 0.114 * refData[ro - 2];
          const yR = 0.299 * refData[ro + 4] + 0.587 * refData[ro + 5] + 0.114 * refData[ro + 6];
          const yU = 0.299 * refData[ro - wStride] + 0.587 * refData[ro - wStride + 1] + 0.114 * refData[ro - wStride + 2];
          const yD = 0.299 * refData[ro + wStride] + 0.587 * refData[ro + wStride + 1] + 0.114 * refData[ro + wStride + 2];
          edgeMag = Math.abs(yR - yL) + Math.abs(yD - yU);
        }
        const edgeProtect = 1 / (1 + edgeMag * 0.032);

        const lumNorm = baseY * 0.00392157;
        const kY = baseSigma * (0.72 + 1.15 * (1 - lumNorm));
        const kC = baseSigma * (2.4 + 1.8 * (1 - lumNorm));

        const dY = yM - baseY;
        const dC = Math.abs(cbM - baseCb) + Math.abs(crM - baseCr);

        const normY = dY / kY;
        const normC = dC / kC;
        const wY = normY * normY > 14 ? 0 : (sharpRatio * edgeProtect * 1.25) / (1 + normY * normY * 0.95);
        const wC = normC * normC > 18 ? 0 : (sharpRatio * 1.55) / (1 + normC * normC * 0.8);

        accY[p] += yM * wY;
        accWY[p] += wY;
        accCb[p] += cbM * wC;
        accCr[p] += crM * wC;
        accWC[p] += wC;
      }
    }
  }

  const outData = refImg.data;
  for (let p = 0, o = 0; p < nPx; p++, o += 4) {
    const y = accY[p] / accWY[p];
    const cb = accCb[p] / accWC[p];
    const cr = accCr[p] / accWC[p];
    const r = y + cr;
    const b = y + cb;
    const g = (y - 0.299 * r - 0.114 * b) * 1.7035775;
    outData[o] = r < 0 ? 0 : r > 255 ? 255 : (r + 0.5) | 0;
    outData[o + 1] = g < 0 ? 0 : g > 255 ? 255 : (g + 0.5) | 0;
    outData[o + 2] = b < 0 ? 0 : b > 255 ? 255 : (b + 0.5) | 0;
    outData[o + 3] = 255;
  }

  // Always run edge-preserving spatial chroma + shadow luma cleanup for visibly cleaner output
  {
    const copy = new Uint8ClampedArray(outData);
    const w4 = w * 4;
    const lumaThr = Math.max(12, Math.min(28, refProxy.noiseSigma * 2.4));
    const chromaThr = Math.max(24, Math.min(46, refProxy.noiseSigma * 4.2));
    for (let y = 1; y < h - 1; y++) {
      const row = y * w;
      for (let x = 1; x < w - 1; x++) {
        const o = (row + x) * 4;
        const yc = 0.299 * copy[o] + 0.587 * copy[o + 1] + 0.114 * copy[o + 2];
        const darkFactor = yc < 165 ? 0.35 + (1 - yc / 165) * 0.42 : 0.24;
        const lumaMix = yc < 120 ? (1 - yc / 120) * 0.42 : 0.14;
        const cbC = copy[o + 2] - yc;
        const crC = copy[o] - yc;
        let yS = yc;
        let wy = 1;
        let cbS = cbC;
        let crS = crC;
        let wc = 1;
        for (let k = 0; k < 8; k++) {
          const no =
            k === 0 ? o - 4
            : k === 1 ? o + 4
            : k === 2 ? o - w4
            : k === 3 ? o + w4
            : k === 4 ? o - w4 - 4
            : k === 5 ? o - w4 + 4
            : k === 6 ? o + w4 - 4
            : o + w4 + 4;
          const sp = k < 4 ? 1.0 : 0.65;
          const ny = 0.299 * copy[no] + 0.587 * copy[no + 1] + 0.114 * copy[no + 2];
          const dy = Math.abs(ny - yc);
          if (dy < chromaThr) {
            const nw = (1 - dy / chromaThr) * sp;
            cbS += (copy[no + 2] - ny) * nw;
            crS += (copy[no] - ny) * nw;
            wc += nw;
          }
          if (dy < lumaThr) {
            const nl = (1 - dy / lumaThr) * sp;
            yS += ny * nl;
            wy += nl;
          }
        }
        const nY = yc + (yS / wy - yc) * lumaMix;
        const ncb = cbC + (cbS / wc - cbC) * darkFactor;
        const ncr = crC + (crS / wc - crC) * darkFactor;
        const nr = nY + ncr;
        const nb = nY + ncb;
        const ng = (nY - 0.299 * nr - 0.114 * nb) * 1.7035775;
        outData[o] = nr < 0 ? 0 : nr > 255 ? 255 : (nr + 0.5) | 0;
        outData[o + 1] = ng < 0 ? 0 : ng > 255 ? 255 : (ng + 0.5) | 0;
        outData[o + 2] = nb < 0 ? 0 : nb > 255 ? 255 : (nb + 0.5) | 0;
      }
    }
  }

  outCtx.putImageData(refImg, 0, 0);
  // Subtle micro-detail recovery so strong denoise stays crisp, not waxy
  // (skipped when HDR or explicit Detail runs right after to avoid double-sharpening)
  if (!opts?.skipSharpen) {
    applyPreCaptureDetailStrength(out, 0.38);
  }
  return out;
}

/**
 * GCam HDR+-style multi-frame exposure fusion (full native resolution):
 * - Picks the sharpest best-exposed frame as alignment anchor
 * - Aligns bracketed frames using gain-normalized luma pyramid
 * - Merges in LINEAR LIGHT with per-frame exposure-ratio normalization so
 *   midtones retain full natural contrast (zero grey haze or lifted blacks)
 * - In clipped highlight regions, aggressively fades clipped anchor pixels and
 *   pulls genuine unclipped radiance from darker bracketed frames
 * - Applies luminance-preserving C1 highlight shoulder (0..0.72 untouched!)
 */
export function blendHdrFrames(
  frames: HTMLCanvasElement[],
  opts?: {
    precomputedProxies?: LumaProxy[];
    forcedRefIdx?: number;
    skipSharpen?: boolean;
  },
): HTMLCanvasElement {
  if (frames.length === 0) {
    throw new Error('No frames for HDR');
  }
  if (frames.length === 1) return frames[0];

  const proxies =
    opts?.precomputedProxies && opts.precomputedProxies.length === frames.length
      ? opts.precomputedProxies
      : frames.map((f) => buildLumaProxy(f, 192));
  // Anchor on the forced sharp/denoised frame when provided, otherwise best-exposed + sharpest near midtone (124)
  let refIdx = 0;
  if (typeof opts?.forcedRefIdx === 'number' && opts.forcedRefIdx >= 0 && opts.forcedRefIdx < frames.length) {
    refIdx = opts.forcedRefIdx;
  } else {
    let bestAnchor = -1;
    for (let i = 0; i < proxies.length; i++) {
      const expScore = Math.exp(-Math.pow((proxies[i].mean - 124) / 64, 2));
      const score = proxies[i].sharpness * (0.35 + 0.65 * expScore);
      if (score > bestAnchor) {
        bestAnchor = score;
        refIdx = i;
      }
    }
  }

  const refCanvas = frames[refIdx];
  const refProxy = proxies[refIdx];
  const w = refCanvas.width;
  const h = refCanvas.height;
  const out = document.createElement('canvas');
  out.width = w;
  out.height = h;
  const outCtx = out.getContext('2d', { willReadFrequently: true });
  const refCtx = refCanvas.getContext('2d', { willReadFrequently: true });
  if (!outCtx || !refCtx) return refCanvas;

  const refData = refCtx.getImageData(0, 0, w, h).data;
  const nPx = w * h;
  const accR = new Float32Array(nPx);
  const accG = new Float32Array(nPx);
  const accB = new Float32Array(nPx);
  const accW = new Float32Array(nPx);

  // Measure linear exposure gain per frame against anchor on clean midtone pixels
  const frameDatas: Array<Uint8ClampedArray | null> = new Array(frames.length).fill(null);
  const shifts: Array<{ dx: number; dy: number }> = new Array(frames.length);
  const linGains = new Float32Array(frames.length);

  for (let f = 0; f < frames.length; f++) {
    const c = frames[f];
    if (c.width !== w || c.height !== h) {
      shifts[f] = { dx: 0, dy: 0 };
      linGains[f] = 1;
      continue;
    }
    const ctx = c.getContext('2d', { willReadFrequently: true });
    if (!ctx) {
      shifts[f] = { dx: 0, dy: 0 };
      linGains[f] = 1;
      continue;
    }
    const d = f === refIdx ? refData : ctx.getImageData(0, 0, w, h).data;
    frameDatas[f] = d;
    if (f === refIdx) {
      shifts[f] = { dx: 0, dy: 0 };
      linGains[f] = 1;
      continue;
    }

    const est = alignProxyShift(refProxy, proxies[f], w, h, true);
    const refShift = refineShiftFullRes(
      refData,
      d,
      w,
      h,
      est.dx,
      est.dy,
      true,
      refProxy.mean,
      proxies[f].mean,
    );
    shifts[f] = refShift;

    // Robust exposure ratio in linear light from overlapping unclipped midtones
    const step = Math.max(4, Math.floor(Math.min(w, h) / 64));
    let refSum = 0;
    let curSum = 0;
    let cnt = 0;
    for (let y = step; y < h - step; y += step) {
      const my = y + refShift.dy;
      if (my < 0 || my >= h) continue;
      for (let x = step; x < w - step; x += step) {
        const mx = x + refShift.dx;
        if (mx < 0 || mx >= w) continue;
        const ro = (y * w + x) * 4;
        const mo = (my * w + mx) * 4;
        const rM = Math.max(refData[ro], refData[ro + 1], refData[ro + 2]);
        const rm = Math.min(refData[ro], refData[ro + 1], refData[ro + 2]);
        const cM = Math.max(d[mo], d[mo + 1], d[mo + 2]);
        const cm = Math.min(d[mo], d[mo + 1], d[mo + 2]);
        if (rM < 232 && rm > 14 && cM < 232 && cm > 14) {
          const rl = 0.2126 * SRGB_TO_LIN[refData[ro]] + 0.7152 * SRGB_TO_LIN[refData[ro + 1]] + 0.0722 * SRGB_TO_LIN[refData[ro + 2]];
          const cl = 0.2126 * SRGB_TO_LIN[d[mo]] + 0.7152 * SRGB_TO_LIN[d[mo + 1]] + 0.0722 * SRGB_TO_LIN[d[mo + 2]];
          if (rl > 0.015 && cl > 0.015) {
            refSum += rl;
            curSum += cl;
            cnt++;
          }
        }
      }
    }
    if (cnt >= 16 && curSum > 1e-4) {
      linGains[f] = Math.max(0.08, Math.min(12.0, refSum / curSum));
    } else {
      const rLin = Math.pow(Math.max(8, refProxy.mean) / 255, 2.2);
      const fLin = Math.pow(Math.max(8, proxies[f].mean) / 255, 2.2);
      linGains[f] = Math.max(0.08, Math.min(12.0, rLin / Math.max(1e-4, fLin)));
    }
  }

  // Merge in linear radiance space
  for (let f = 0; f < frames.length; f++) {
    const d = frameDatas[f];
    if (!d) continue;
    const isAnchor = f === refIdx;
    const dx = shifts[f].dx;
    const dy = shifts[f].dy;
    const linGain = linGains[f];
    const isDarkerFrame = linGain > 1.25;
    const isBrighterFrame = linGain < 0.80;
    const w8 = w * 8;

    for (let y = 0; y < h; y++) {
      const my = y + dy;
      if (my < 0 || my >= h) continue;
      const rRow = y * w;
      const mRow = my * w;
      const hasU = my > 1;
      const hasD = my < h - 2;
      for (let x = 0; x < w; x++) {
        const mx = x + dx;
        if (mx < 0 || mx >= w) continue;
        const p = rRow + x;
        const ro = p * 4;
        const mo = (mRow + mx) * 4;

        const rv = d[mo];
        const gv = d[mo + 1];
        const bv = d[mo + 2];
        const sMax = rv > gv ? (rv > bv ? rv : bv) : gv > bv ? gv : bv;
        const sMin = rv < gv ? (rv < bv ? rv : bv) : gv < bv ? gv : bv;

        const rLin = SRGB_TO_LIN[rv];
        const gLin = SRGB_TO_LIN[gv];
        const bLin = SRGB_TO_LIN[bv];
        const lumLin = 0.2126 * rLin + 0.7152 * gLin + 0.0722 * bLin;

        // Exposure-normalized linear radiance
        const rNorm = rLin * linGain;
        const gNorm = gLin * linGain;
        const bNorm = bLin * linGain;

        const refR = refData[ro];
        const refG = refData[ro + 1];
        const refB = refData[ro + 2];
        const refMax = refR > refG ? (refR > refB ? refR : refB) : refG > refB ? refG : refB;
        const refMin = refR < refG ? (refR < refB ? refR : refB) : refG < refB ? refG : refB;
        const refLinLum =
          0.2126 * SRGB_TO_LIN[refR] +
          0.7152 * SRGB_TO_LIN[refG] +
          0.0722 * SRGB_TO_LIN[refB];

        let wt = 0;
        if (isAnchor) {
          // Strong contrast-preserving anchor in clean midtones,
          // aggressively fades when clipped so darker brackets recover real highlight detail.
          let clipFade = 1.0;
          if (refMax >= 232) {
            clipFade = Math.max(0.05, 1 - (refMax - 232) / 22);
          }
          // Slightly soften noisy deep-shadow anchor weight so brighter frames clean shadow noise
          let crushFade = 1.0;
          if (refMin <= 10 && refLinLum < 0.008) {
            crushFade = 0.45;
          }
          wt = 2.4 * clipFade * crushFade;
        } else {
          const normLum = lumLin * linGain;
          // Ghost rejection on unclipped pixels
          if (refMax < 238 && refMin > 12) {
            const relDiff = Math.abs(normLum - refLinLum) / Math.max(0.04, refLinLum);
            if (relDiff > 0.65) continue;
            const ghostFade = relDiff > 0.25 ? Math.max(0.05, 1 - (relDiff - 0.25) / 0.40) : 1.0;
            const mxL = mx > 1 ? mo - 8 : mo;
            const mxR = mx < w - 2 ? mo + 8 : mo;
            const myU = hasU ? mo - w8 : mo;
            const myD = hasD ? mo + w8 : mo;
            const lL = 0.299 * d[mxL] + 0.587 * d[mxL + 1] + 0.114 * d[mxL + 2];
            const lR = 0.299 * d[mxR] + 0.587 * d[mxR + 1] + 0.114 * d[mxR + 2];
            const lU = 0.299 * d[myU] + 0.587 * d[myU + 1] + 0.114 * d[myU + 2];
            const lD = 0.299 * d[myD] + 0.587 * d[myD + 1] + 0.114 * d[myD + 2];
            const grad = (Math.abs(lR - lL) + Math.abs(lD - lU)) * 0.0019607843;
            const contrastW = 0.45 + grad * 1.6;
            const lumSrgb = (0.2126 * rv + 0.7152 * gv + 0.0722 * bv) | 0;
            const wellExp = WELL_EXP_LUT[lumSrgb > 255 ? 255 : lumSrgb];
            wt = wellExp * contrastW * ghostFade * 0.95;
          } else if (refMax >= 232) {
            // Highlight recovery zone: strongly favor genuinely unclipped darker frames!
            if (isDarkerFrame && sMax < 246) {
              const headroom = Math.min(1, (250 - sMax) / 40);
              const satBonus = 1 + ((sMax - sMin) / 255) * 0.75;
              wt = 3.8 * headroom * satBonus;
            } else if (sMax < 242) {
              wt = 1.6;
            } else {
              wt = 0.05;
            }
          } else {
            // Deep shadow zone: borrow clean exposure-normalized radiance from brighter frames
            // (zero fake grey black-floor lift!)
            if (isBrighterFrame && sMax < 238 && sMin > 2) {
              const cleanFade = Math.min(1, sMax / 45);
              wt = 1.85 * cleanFade;
            } else {
              wt = 0.45;
            }
          }
        }

        if (wt <= 0.001) continue;
        accR[p] += rNorm * wt;
        accG[p] += gNorm * wt;
        accB[p] += bNorm * wt;
        accW[p] += wt;
      }
    }
  }

  const outImg = outCtx.createImageData(w, h);
  const od = outImg.data;
  for (let p = 0, o = 0; p < nPx; p++, o += 4) {
    const aw = accW[p];
    let rL: number;
    let gL: number;
    let bL: number;
    if (aw > 0.0001) {
      const inv = 1 / aw;
      rL = accR[p] * inv;
      gL = accG[p] * inv;
      bL = accB[p] * inv;
    } else {
      rL = SRGB_TO_LIN[refData[o]];
      gL = SRGB_TO_LIN[refData[o + 1]];
      bL = SRGB_TO_LIN[refData[o + 2]];
    }

    // Luminance-preserving highlight shoulder keeps saturated skies/sunsets/lights rich
    // while black point stays anchored at exact 0 (zero haze).
    const lHdr = 0.2126 * rL + 0.7152 * gL + 0.0722 * bL;
    if (lHdr > 0.72) {
      const lMapped = hdrToneMapScalar(lHdr);
      const scale = lMapped / lHdr;
      rL *= scale;
      gL *= scale;
      bL *= scale;
      // Gently desaturate only extreme blown peaks (>1.6 linear) to avoid neon clipping
      if (lHdr > 1.6) {
        const desat = Math.min(0.42, (lHdr - 1.6) * 0.22);
        rL = rL + (lMapped - rL) * desat;
        gL = gL + (lMapped - gL) * desat;
        bL = bL + (lMapped - bL) * desat;
      }
    }
    // Per-channel soft ceiling protection for strong single-channel specular highlights
    if (rL > 0.88) rL = hdrToneMapScalar(rL);
    if (gL > 0.88) gL = hdrToneMapScalar(gL);
    if (bL > 0.88) bL = hdrToneMapScalar(bL);

    od[o] = linToSrgbByteFast(rL);
    od[o + 1] = linToSrgbByteFast(gL);
    od[o + 2] = linToSrgbByteFast(bL);
    od[o + 3] = 255;
  }
  outCtx.putImageData(outImg, 0, 0);
  // Crisp micro-detail + local clarity recovery (run once at final stage only)
  if (!opts?.skipSharpen) {
    applyPreCaptureDetailStrength(out, 0.44);
  }
  return out;
}

function releaseCanvasBuffer(canvas: HTMLCanvasElement | null | undefined, keep?: HTMLCanvasElement | null): void {
  if (!canvas || canvas === keep) return;
  canvas.width = 0;
  canvas.height = 0;
}

export interface ComputationalPipelineInput {
  /** 0 EV frames (shared across Anti-Blur, Denoise, and HDR anchor). */
  baseFrames: HTMLCanvasElement[];
  /** Non-zero EV bracket frames for HDR fusion. */
  hdrFrames: HTMLCanvasElement[];
  antiBlur: boolean;
  denoise: boolean;
  hdr: boolean;
  detail: boolean;
}

/**
 * Unified, optimal computational photography pipeline that allows every mode
 * to run together cleanly with shared luma proxies, zero double-sharpening,
 * and immediate disposal of intermediate buffers:
 *
 *   1. Anti-Blur (rank base frames by sharpness, drop blurry outliers)
 *   2. Denoise   (temporal YCbCr merge onto the #1 sharpest anchor)
 *   3. HDR       (linear-light exposure fusion aligned to the clean sharp anchor)
 *   4. Detail    (single noise-cored dual-radius sharpening pass at the very end)
 */
export function runComputationalPipeline(input: ComputationalPipelineInput): HTMLCanvasElement | null {
  const { antiBlur, denoise, hdr, detail } = input;
  const baseFrames = input.baseFrames.filter(Boolean);
  const hdrFrames = input.hdrFrames.filter(Boolean);
  if (baseFrames.length === 0 && hdrFrames.length === 0) return null;

  let workingBase: HTMLCanvasElement | null = null;
  let workingBaseProxy: LumaProxy | null = null;

  if (baseFrames.length > 0) {
    // Score base frames once and share proxies across Anti-Blur, Denoise, and HDR
    const scored = baseFrames.map((canvas) => ({
      canvas,
      proxy: buildLumaProxy(canvas, 192),
    }));

    if (antiBlur && scored.length > 1) {
      scored.sort((a, b) => b.proxy.sharpness - a.proxy.sharpness);
    }

    const bestSharp = scored.reduce((m, s) => (s.proxy.sharpness > m ? s.proxy.sharpness : m), 0);

    if (denoise && scored.length > 1) {
      // Keep the sharpest frame at index 0 and drop severely motion-blurred frames
      // so they never soften the denoised merge.
      const keep = antiBlur
        ? scored.filter((s, idx) => idx === 0 || s.proxy.sharpness >= bestSharp * 0.45)
        : scored;
      const keepCanvases = keep.map((s) => s.canvas);
      const keepProxies = keep.map((s) => s.proxy);
      const forcedAnchorIdx = antiBlur ? 0 : undefined;

      // Immediately release dropped blurry frames before allocating merge buffers
      for (const s of scored) {
        if (!keepCanvases.includes(s.canvas)) {
          releaseCanvasBuffer(s.canvas);
        }
      }

      const skipDenoiseSharpen = hdr || detail;
      workingBase = blendDenoiseFrames(keepCanvases, {
        precomputedProxies: keepProxies,
        forcedRefIdx: forcedAnchorIdx,
        skipSharpen: skipDenoiseSharpen,
      });
      // Release source base frames as soon as they are merged into workingBase
      for (const c of keepCanvases) releaseCanvasBuffer(c, workingBase);
      workingBaseProxy = hdr ? buildLumaProxy(workingBase, 192) : null;
    } else if (antiBlur && scored.length > 1) {
      // Anti-Blur only: keep the #1 sharpest frame and free all duplicates immediately
      workingBase = scored[0].canvas;
      workingBaseProxy = hdr ? scored[0].proxy : null;
      for (let i = 1; i < scored.length; i++) {
        releaseCanvasBuffer(scored[i].canvas, workingBase);
      }
    } else {
      // Pick best single base frame (if multiple without antiBlur/denoise)
      let bestIdx = 0;
      for (let i = 1; i < scored.length; i++) {
        if (scored[i].proxy.sharpness > scored[bestIdx].proxy.sharpness) bestIdx = i;
      }
      workingBase = scored[bestIdx].canvas;
      workingBaseProxy = hdr ? scored[bestIdx].proxy : null;
      for (let i = 0; i < scored.length; i++) {
        if (i !== bestIdx) releaseCanvasBuffer(scored[i].canvas, workingBase);
      }
    }
  }

  let finalCanvas: HTMLCanvasElement | null = workingBase;

  if (hdr && hdrFrames.length > 0) {
    const hdrInputs: HTMLCanvasElement[] = [];
    const hdrProxies: LumaProxy[] = [];
    if (workingBase) {
      hdrInputs.push(workingBase);
      hdrProxies.push(workingBaseProxy ?? buildLumaProxy(workingBase, 192));
    }
    for (const hf of hdrFrames) {
      hdrInputs.push(hf);
      hdrProxies.push(buildLumaProxy(hf, 192));
    }
    finalCanvas = blendHdrFrames(hdrInputs, {
      precomputedProxies: hdrProxies,
      forcedRefIdx: workingBase ? 0 : undefined,
      skipSharpen: detail,
    });
    for (const c of hdrInputs) releaseCanvasBuffer(c, finalCanvas);
  } else if (hdrFrames.length > 0) {
    // Safety fallback if hdrFrames arrived while hdr flag was off
    if (!finalCanvas) finalCanvas = hdrFrames[0];
    for (const hf of hdrFrames) releaseCanvasBuffer(hf, finalCanvas);
  }

  // Single final sharpening pass — never amplifies pre-denoise noise or double-sharpens
  if (finalCanvas && detail) {
    applyPreCaptureDetailStrength(finalCanvas, 0.72);
  }

  return finalCanvas;
}

/**
 * Luma-only, noise-cored, halo-clamped unsharp sharpening (Sabre-inspired).
 * Sharpens genuine edges and textures without amplifying flat shadow grain or chroma speckles.
 */
function applyPreCaptureDetailStrength(canvas: HTMLCanvasElement, strength: number): void {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return;
  const w = canvas.width;
  const h = canvas.height;
  if (w <= 8 || h <= 8) return;
  const img = ctx.getImageData(0, 0, w, h);
  const d = img.data;
  const nPx = w * h;
  const luma = new Float32Array(nPx);
  for (let p = 0, o = 0; p < nPx; p++, o += 4) {
    luma[p] = 0.299 * d[o] + 0.587 * d[o + 1] + 0.114 * d[o + 2];
  }

  const w3 = w * 3;
  const clarityGain = strength * 0.3;
  for (let y = 1; y < h - 1; y++) {
    const row = y * w;
    const canWide = y >= 3 && y < h - 3;
    for (let x = 1; x < w - 1; x++) {
      const p = row + x;
      const c = luma[p];
      // Fine r=1 micro-texture unsharp mask
      const blurFine =
        (luma[p - w] + luma[p + w] + luma[p - 1] + luma[p + 1]) * 0.15 +
        (luma[p - w - 1] + luma[p - w + 1] + luma[p + w - 1] + luma[p + w + 1]) * 0.05 +
        c * 0.2;
      const detail = c - blurFine;
      const absD = detail >= 0 ? detail : -detail;
      const coreThresh = c < 55 ? 2.6 : 1.1;
      let delta = 0;
      if (absD > coreThresh) {
        const cored = detail > 0 ? detail - coreThresh : detail + coreThresh;
        delta = (cored / (1 + absD * 0.036)) * strength;
      }

      // Medium r=3 local clarity pop (stock-camera / GCam crispness)
      if (canWide && x >= 3 && x < w - 3) {
        const blurWide =
          (luma[p - w3] + luma[p + w3] + luma[p - 3] + luma[p + 3]) * 0.16 +
          (luma[p - w3 - 3] + luma[p - w3 + 3] + luma[p + w3 - 3] + luma[p + w3 + 3]) * 0.09;
        const cl = c - blurWide;
        const absCl = cl >= 0 ? cl : -cl;
        if (absCl > 2.4) {
          const clCored = cl > 0 ? cl - 2.4 : cl + 2.4;
          delta += (clCored / (1 + absCl * 0.045)) * clarityGain;
        }
      }

      if (delta === 0) continue;
      // Smooth global clamp prevents hard-edge ringing
      if (delta > 34) delta = 34;
      else if (delta < -34) delta = -34;
      const o = p * 4;
      const nr = d[o] + delta;
      const ng = d[o + 1] + delta;
      const nb = d[o + 2] + delta;
      d[o] = nr < 0 ? 0 : nr > 255 ? 255 : (nr + 0.5) | 0;
      d[o + 1] = ng < 0 ? 0 : ng > 255 ? 255 : (ng + 0.5) | 0;
      d[o + 2] = nb < 0 ? 0 : nb > 255 ? 255 : (nb + 0.5) | 0;
    }
  }
  ctx.putImageData(img, 0, 0);
}

/**
 * Applies optional crisp GCam-inspired dual-radius luma-only detail enhancement onto a captured canvas.
 */
export function applyPreCaptureDetail(canvas: HTMLCanvasElement, detail: boolean): void {
  if (!detail) return;
  applyPreCaptureDetailStrength(canvas, 0.72);
}

/**
 * Applies smooth Portrait Mode radial bokeh (downscaled multi-pass Gaussian blur +
 * elliptical subject focus mask + gentle highlight bokeh pop) onto a captured canvas.
 */
export function applyPortraitBokeh(canvas: HTMLCanvasElement, strength = 0.88): void {
  const w = canvas.width;
  const h = canvas.height;
  if (w < 32 || h < 32 || strength <= 0.01) return;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return;

  const scale = Math.max(2, Math.min(8, Math.round(Math.max(w, h) / 420)));
  const bw = Math.max(24, Math.floor(w / scale));
  const bh = Math.max(24, Math.floor(h / scale));
  const blurCanvas = document.createElement('canvas');
  blurCanvas.width = bw;
  blurCanvas.height = bh;
  const bctx = blurCanvas.getContext('2d', { willReadFrequently: true });
  if (!bctx) return;
  bctx.drawImage(canvas, 0, 0, bw, bh);

  const bImg = bctx.getImageData(0, 0, bw, bh);
  const bd = bImg.data;
  const bn = bw * bh;
  const r0 = new Float32Array(bn);
  const g0 = new Float32Array(bn);
  const b0 = new Float32Array(bn);
  for (let i = 0, o = 0; i < bn; i++, o += 4) {
    r0[i] = bd[o];
    g0[i] = bd[o + 1];
    b0[i] = bd[o + 2];
  }
  const r1 = new Float32Array(bn);
  const g1 = new Float32Array(bn);
  const b1 = new Float32Array(bn);
  const rad = Math.max(3, Math.min(10, Math.round(4 + 5 * strength)));
  const inv = 1 / (2 * rad + 1);

  for (let pass = 0; pass < 2; pass++) {
    for (let y = 0; y < bh; y++) {
      const row = y * bw;
      let sr = 0;
      let sg = 0;
      let sb = 0;
      for (let k = -rad; k <= rad; k++) {
        const cx = k < 0 ? 0 : k >= bw ? bw - 1 : k;
        sr += r0[row + cx];
        sg += g0[row + cx];
        sb += b0[row + cx];
      }
      for (let x = 0; x < bw; x++) {
        r1[row + x] = sr * inv;
        g1[row + x] = sg * inv;
        b1[row + x] = sb * inv;
        const xa = x + rad + 1 >= bw ? bw - 1 : x + rad + 1;
        const xs = x - rad < 0 ? 0 : x - rad;
        sr += r0[row + xa] - r0[row + xs];
        sg += g0[row + xa] - g0[row + xs];
        sb += b0[row + xa] - b0[row + xs];
      }
    }
    for (let x = 0; x < bw; x++) {
      let sr = 0;
      let sg = 0;
      let sb = 0;
      for (let k = -rad; k <= rad; k++) {
        const cy = k < 0 ? 0 : k >= bh ? bh - 1 : k;
        const ci = cy * bw + x;
        sr += r1[ci];
        sg += g1[ci];
        sb += b1[ci];
      }
      for (let y = 0; y < bh; y++) {
        const idx = y * bw + x;
        r0[idx] = sr * inv;
        g0[idx] = sg * inv;
        b0[idx] = sb * inv;
        const ya = y + rad + 1 >= bh ? bh - 1 : y + rad + 1;
        const ys = y - rad < 0 ? 0 : y - rad;
        sr += r1[ya * bw + x] - r1[ys * bw + x];
        sg += g1[ya * bw + x] - g1[ys * bw + x];
        sb += b1[ya * bw + x] - b1[ys * bw + x];
      }
    }
  }
  blurCanvas.width = 0;
  blurCanvas.height = 0;

  const img = ctx.getImageData(0, 0, w, h);
  const d = img.data;
  const cxNorm = 0.5;
  const cyNorm = h >= w ? 0.43 : 0.46;
  const rxInv = 1 / 0.36;
  const ryInv = 1 / 0.42;

  for (let y = 0; y < h; y++) {
    const ny = (y / Math.max(1, h - 1) - cyNorm) * ryInv;
    const fy = (y * (bh - 1)) / Math.max(1, h - 1);
    const y0 = fy | 0;
    const y1 = y0 + 1 < bh ? y0 + 1 : bh - 1;
    const ty = fy - y0;
    const bRow0 = y0 * bw;
    const bRow1 = y1 * bw;
    for (let x = 0; x < w; x++) {
      const nx = (x / Math.max(1, w - 1) - cxNorm) * rxInv;
      const dist = Math.sqrt(nx * nx + ny * ny);
      let t = (dist - 0.68) / 0.92;
      if (t <= 0) continue;
      if (t > 1) t = 1;
      const mask = t * t * (3 - 2 * t) * strength;
      const fx = (x * (bw - 1)) / Math.max(1, w - 1);
      const x0 = fx | 0;
      const x1 = x0 + 1 < bw ? x0 + 1 : bw - 1;
      const tx = fx - x0;
      const w00 = (1 - tx) * (1 - ty);
      const w10 = tx * (1 - ty);
      const w01 = (1 - tx) * ty;
      const w11 = tx * ty;
      let br = r0[bRow0 + x0] * w00 + r0[bRow0 + x1] * w10 + r0[bRow1 + x0] * w01 + r0[bRow1 + x1] * w11;
      let bg = g0[bRow0 + x0] * w00 + g0[bRow0 + x1] * w10 + g0[bRow1 + x0] * w01 + g0[bRow1 + x1] * w11;
      let bb = b0[bRow0 + x0] * w00 + b0[bRow0 + x1] * w10 + b0[bRow1 + x0] * w01 + b0[bRow1 + x1] * w11;
      const lum = (0.2126 * br + 0.7152 * bg + 0.0722 * bb) / 255;
      if (lum > 0.76) {
        const boost = 1 + (lum - 0.76) * 0.45 * mask;
        br = Math.min(255, br * boost);
        bg = Math.min(255, bg * boost);
        bb = Math.min(255, bb * boost);
      }
      const o = (y * w + x) * 4;
      d[o] = Math.round(d[o] + (br - d[o]) * mask);
      d[o + 1] = Math.round(d[o + 1] + (bg - d[o + 1]) * mask);
      d[o + 2] = Math.round(d[o + 2] + (bb - d[o + 2]) * mask);
    }
  }
  ctx.putImageData(img, 0, 0);
}
