import { AutoBase } from './types';

export interface WbPreset {
  id: string;
  label: string;
  kelvin?: number;
  warmth: number;
  tint: number;
}

export interface AutoWbResult {
  warmth: number;
  tint: number;
  /** True when a meaningful white balance cast (global, histogram, or face) was detected. */
  isOff: boolean;
  /** Human-readable diagnosis of the detected cast. */
  castLabel: string;
  /** Confidence from 0 (ambiguous / intentional lighting) to 1 (clear WB error). */
  confidence: number;
  /** True when a blue/green/orange cast was detected directly on a face/skin region. */
  faceCastDetected: boolean;
  /** Log2 channel imbalance across neutral/non-sky pixels. */
  histogramSkew: { brLog: number; gmLog: number };
  /** Ready-to-display concise toast/label summary. */
  summary: string;
}

export const WB_PRESETS: WbPreset[] = [
  { id: 'daylight', label: 'Day', kelvin: 5500, warmth: 0, tint: 0 },
  { id: 'cloudy', label: 'Cloudy', kelvin: 6500, warmth: 12, tint: 2 },
  { id: 'shade', label: 'Shade', kelvin: 7500, warmth: 24, tint: 4 },
  { id: 'tungsten', label: 'Tungsten', kelvin: 3200, warmth: -45, tint: 2 },
  { id: 'fluorescent', label: 'Fluor', kelvin: 4200, warmth: -25, tint: 18 },
];

export function warmthToKelvin(warmth: number): number {
  const w = Math.max(-100, Math.min(100, warmth));
  return Math.round(5500 + (w < 0 ? w * 30 : w * 50));
}

function srgbToLinear(c: number): number {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

function linearToSrgb(c: number): number {
  const cl = c <= 0 ? 0 : c >= 1 ? 1 : c;
  return cl <= 0.0031308 ? cl * 12.92 : 1.055 * Math.pow(cl, 1 / 2.4) - 0.055;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function labF(t: number): number {
  return t > 0.008856451679035631 ? Math.cbrt(t) : t / 0.12841854934601665 + 4 / 29;
}

function linearRgbToLab(r: number, g: number, b: number): { L: number; a: number; b: number } {
  const x = (0.4124564 * r + 0.3575761 * g + 0.1804375 * b) / 0.95047;
  const y = 0.2126729 * r + 0.7151522 * g + 0.072175 * b;
  const z = (0.0193339 * r + 0.119192 * g + 0.9503041 * b) / 1.08883;
  const fx = labF(Math.max(0, x));
  const fy = labF(Math.max(0, y));
  const fz = labF(Math.max(0, z));
  return {
    L: 116 * fy - 16,
    a: 500 * (fx - fy),
    b: 200 * (fy - fz),
  };
}

function rgbToHueSat(r: number, g: number, b: number): { hue: number; sat: number } {
  const maxC = Math.max(r, g, b);
  const minC = Math.min(r, g, b);
  const delta = maxC - minC;
  const sat = maxC > 0.004 ? delta / maxC : 0;
  let hue = 0;
  if (delta > 1e-5) {
    if (maxC === r) hue = ((g - b) / delta) % 6;
    else if (maxC === g) hue = (b - r) / delta + 2;
    else hue = (r - g) / delta + 4;
    hue *= 60;
    if (hue < 0) hue += 360;
  }
  return { hue, sat };
}

function wbToGains(warmth: number, tint: number): [number, number, number] {
  const w = (warmth / 100) * 0.85;
  const t = (tint / 100) * 0.85;
  return [
    Math.pow(2, w * 0.72 + t * 0.42),
    Math.pow(2, -Math.abs(w) * 0.04 - t * 0.58),
    Math.pow(2, -w * 0.72 + t * 0.42),
  ];
}

function cdfPercentile(hist: Uint32Array, total: number, p: number): number {
  if (total === 0) return 0.5;
  const target = p * total;
  let acc = 0;
  for (let i = 0; i < 256; i++) {
    acc += hist[i];
    if (acc >= target) return i / 255;
  }
  return 1;
}

function medianOf(arr: number[], fallback: number): number {
  if (arr.length === 0) return fallback;
  const s = arr.slice().sort((a, b) => a - b);
  return s[Math.floor(s.length * 0.5)];
}

/**
 * Exact closed-form inverse of shaderPipeline.applyWhiteBalance(lin, warmth, tint).
 * Given a linear RGB sample that should become neutral gray, solves for warmth & tint (-100..+100).
 */
export function solveWhiteBalanceFromLinear(
  rIn: number,
  gIn: number,
  bIn: number,
): { warmth: number; tint: number } {
  const r = Math.max(1e-4, rIn);
  const g = Math.max(1e-4, gIn);
  const b = Math.max(1e-4, bIn);

  const w = Math.log2(b / r) / 1.44;
  const warmth = Math.max(-100, Math.min(100, Math.round((w / 0.85) * 100)));

  const rbGeo = Math.sqrt(r * b);
  const t = Math.log2(g / rbGeo) - 0.04 * Math.abs(w);
  const tint = Math.max(-100, Math.min(100, Math.round((t / 0.85) * 100)));

  return { warmth, tint };
}

/**
 * Samples a 5x5 patch centered at normalized UV (u, v) on previewCanvas in linear light
 * and solves the exact temperature + tint to neutralize that spot.
 */
export function sampleWhiteBalanceAtUv(
  canvas: HTMLCanvasElement,
  u: number,
  v: number,
  autoBase: AutoBase,
  autoBaseEnabled: boolean,
): { warmth: number; tint: number } | null {
  const w = canvas.width;
  const h = canvas.height;
  if (w === 0 || h === 0) return null;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;

  const cx = Math.max(0, Math.min(w - 1, Math.round(u * (w - 1))));
  const cy = Math.max(0, Math.min(h - 1, Math.round(v * (h - 1))));
  const x0 = Math.max(0, cx - 2);
  const y0 = Math.max(0, cy - 2);
  const sw = Math.min(w - x0, cx + 3 - x0);
  const sh = Math.min(h - y0, cy + 3 - y0);

  const data = ctx.getImageData(x0, y0, sw, sh).data;
  let sr = 0;
  let sg = 0;
  let sb = 0;
  const count = sw * sh;
  for (let i = 0; i < data.length; i += 4) {
    sr += srgbToLinear(data[i] / 255);
    sg += srgbToLinear(data[i + 1] / 255);
    sb += srgbToLinear(data[i + 2] / 255);
  }
  const gR = autoBaseEnabled ? autoBase.wbGain[0] : 1;
  const gG = autoBaseEnabled ? autoBase.wbGain[1] : 1;
  const gB = autoBaseEnabled ? autoBase.wbGain[2] : 1;

  return solveWhiteBalanceFromLinear((sr / count) * gR, (sg / count) * gG, (sb / count) * gB);
}

/**
 * Multi-cue intelligent Auto White Balance analyzer (100% on-device).
 * Detects whether white balance is actually off using 4 combined signals:
 *  1. Low-chroma neutral surfaces & Shades-of-Grey (Minkowski p=6), excluding sky & foliage
 *  2. White-patch / specular highlight neutrality anchor
 *  3. RGB histogram channel skew & shadow-to-highlight cast consistency
 *  4. Cast-tolerant face/skin tone anchor (detects blue/cold, green/fluorescent,
 *     magenta, and orange/tungsten casts on human faces even when raw skin fails normal checks)
 */
export function estimateAutoWhiteBalance(
  canvas: HTMLCanvasElement,
  autoBase: AutoBase,
  autoBaseEnabled: boolean,
): AutoWbResult {
  const neutralResult: AutoWbResult = {
    warmth: 0,
    tint: 0,
    isOff: false,
    castLabel: 'balanced',
    confidence: 0,
    faceCastDetected: false,
    histogramSkew: { brLog: 0, gmLog: 0 },
    summary: 'Auto WB: Already balanced',
  };

  const sampleEdge = 160;
  const scale = Math.min(1, sampleEdge / Math.max(canvas.width || 1, canvas.height || 1));
  const w = Math.max(8, Math.round((canvas.width || 8) * scale));
  const h = Math.max(8, Math.round((canvas.height || 8) * scale));
  const tmp = document.createElement('canvas');
  tmp.width = w;
  tmp.height = h;
  const ctx = tmp.getContext('2d', { willReadFrequently: true });
  if (!ctx) return neutralResult;

  ctx.drawImage(canvas, 0, 0, w, h);
  const data = ctx.getImageData(0, 0, w, h).data;
  tmp.width = 0;
  tmp.height = 0;

  const gR = autoBaseEnabled ? autoBase.wbGain[0] : 1;
  const gG = autoBaseEnabled ? autoBase.wbGain[1] : 1;
  const gB = autoBaseEnabled ? autoBase.wbGain[2] : 1;

  const n = w * h;
  const rArr = new Float32Array(n);
  const gArr = new Float32Array(n);
  const bArr = new Float32Array(n);
  const lArr = new Float32Array(n);
  const isSkyArr = new Uint8Array(n);

  const histR = new Uint32Array(256);
  const histG = new Uint32Array(256);
  const histB = new Uint32Array(256);
  let histCount = 0;

  // Neutral weighted average
  let nR = 0;
  let nG = 0;
  let nB = 0;
  let nW = 0;

  // Very-low-chroma grey/white surfaces
  let lowR = 0;
  let lowG = 0;
  let lowB = 0;
  let lowCount = 0;

  // Shades-of-Grey (Minkowski p=6)
  let sogR = 0;
  let sogG = 0;
  let sogB = 0;
  let sogCount = 0;

  // White-patch candidates (brightest non-clipped non-sky pixels)
  const wpR: number[] = [];
  const wpG: number[] = [];
  const wpB: number[] = [];

  for (let y = 0; y < h; y++) {
    const ny = (y + 0.5) / h;
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const i = row + x;
      const o = i * 4;
      const r8 = data[o];
      const g8 = data[o + 1];
      const b8 = data[o + 2];

      const r = srgbToLinear(r8 / 255) * gR;
      const g = srgbToLinear(g8 / 255) * gG;
      const b = srgbToLinear(b8 / 255) * gB;
      rArr[i] = r;
      gArr[i] = g;
      bArr[i] = b;

      const lLin = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      const lSrgb = linearToSrgb(lLin);
      lArr[i] = lSrgb;

      const maxC = Math.max(r, g, b);
      const minC = Math.min(r, g, b);
      const sat = maxC > 0.004 ? (maxC - minC) / maxC : 0;
      const { hue } = rgbToHueSat(r, g, b);

      const isBlueSky =
        ny < 0.58 && hue >= 186 && hue <= 252 && sat >= 0.24 && lSrgb >= 0.28;
      const isFoliage =
        hue >= 74 && hue <= 165 && sat >= 0.24 && lSrgb >= 0.06 && lSrgb <= 0.75;
      if (isBlueSky) isSkyArr[i] = 1;

      const clipped = r8 >= 250 || g8 >= 250 || b8 >= 250 || lSrgb >= 0.96;

      // RGB Histogram excluding dead black, clipped highlights, and vivid upper blue sky
      if (lLin > 0.025 && lLin < 0.9 && !clipped && !isBlueSky) {
        histR[Math.min(255, Math.max(0, Math.round(linearToSrgb(r) * 255)))]++;
        histG[Math.min(255, Math.max(0, Math.round(linearToSrgb(g) * 255)))]++;
        histB[Math.min(255, Math.max(0, Math.round(linearToSrgb(b) * 255)))]++;
        histCount++;
      }

      if (lLin > 0.04 && lLin < 0.88 && !clipped && !isBlueSky) {
        // Low-chroma surfaces (white walls, grey clothing, concrete, overcast clouds)
        if (sat <= 0.16 && !isFoliage) {
          lowR += r;
          lowG += g;
          lowB += b;
          lowCount++;
        }

        // Neutral-weighted grey-world (downweight vivid objects & foliage)
        if (!isFoliage || sat < 0.3) {
          const weight = 1 / (1 + Math.pow(sat * 4.5, 1.8));
          nR += r * weight;
          nG += g * weight;
          nB += b * weight;
          nW += weight;
        }

        // Shades-of-Grey (Minkowski p=6)
        if (sat < 0.55) {
          const norm = Math.max(1e-4, Math.hypot(r, g, b));
          const rn = r / norm;
          const gn = g / norm;
          const bn = b / norm;
          sogR += Math.pow(rn, 6);
          sogG += Math.pow(gn, 6);
          sogB += Math.pow(bn, 6);
          sogCount++;
        }
      }

      // White-patch candidates (bright, softly neutral surfaces excluding clipped glare & blue sky)
      if (!clipped && !isBlueSky && lSrgb >= 0.66 && lSrgb <= 0.95 && sat <= 0.38) {
        wpR.push(r);
        wpG.push(g);
        wpB.push(b);
      }
    }
  }

  // Cue 1: Neutral & Shades-of-Grey illuminant estimate
  const estLow =
    lowCount >= Math.max(24, n * 0.015)
      ? solveWhiteBalanceFromLinear(lowR / lowCount, lowG / lowCount, lowB / lowCount)
      : null;
  const estGrey =
    nW >= 12 ? solveWhiteBalanceFromLinear(nR / nW, nG / nW, nB / nW) : { warmth: 0, tint: 0 };
  const estSog =
    sogCount >= 24
      ? solveWhiteBalanceFromLinear(
          Math.pow(sogR / sogCount, 1 / 6),
          Math.pow(sogG / sogCount, 1 / 6),
          Math.pow(sogB / sogCount, 1 / 6),
        )
      : estGrey;

  // Cue 2: White-patch highlight neutrality anchor
  const estWp =
    wpR.length >= 20
      ? solveWhiteBalanceFromLinear(medianOf(wpR, 1), medianOf(wpG, 1), medianOf(wpB, 1))
      : null;

  // Cue 3: RGB Histogram skew & cross-zone consistency (shadows vs midtones vs highlights)
  const r25 = srgbToLinear(cdfPercentile(histR, histCount, 0.25));
  const g25 = srgbToLinear(cdfPercentile(histG, histCount, 0.25));
  const b25 = srgbToLinear(cdfPercentile(histB, histCount, 0.25));

  const r50 = srgbToLinear(cdfPercentile(histR, histCount, 0.5));
  const g50 = srgbToLinear(cdfPercentile(histG, histCount, 0.5));
  const b50 = srgbToLinear(cdfPercentile(histB, histCount, 0.5));

  const r82 = srgbToLinear(cdfPercentile(histR, histCount, 0.82));
  const g82 = srgbToLinear(cdfPercentile(histG, histCount, 0.82));
  const b82 = srgbToLinear(cdfPercentile(histB, histCount, 0.82));

  const estHistMid =
    histCount >= 60 ? solveWhiteBalanceFromLinear(r50, g50, b50) : { warmth: 0, tint: 0 };
  const estHistSh =
    histCount >= 60 ? solveWhiteBalanceFromLinear(r25, g25, b25) : { warmth: 0, tint: 0 };
  const estHistHi =
    histCount >= 60 ? solveWhiteBalanceFromLinear(r82, g82, b82) : { warmth: 0, tint: 0 };

  const brLog = Math.log2(Math.max(1e-4, b50) / Math.max(1e-4, r50));
  const gmLog = Math.log2(Math.max(1e-4, g50) / Math.max(1e-4, Math.sqrt(r50 * b50)));

  // Check whether shadows, midtones, and highlights ALL shift the same way (true WB error!)
  const wSigns = [estHistSh.warmth, estHistMid.warmth, estHistHi.warmth];
  const warmConsistent =
    (wSigns[0] > 4 && wSigns[1] > 4 && wSigns[2] > 2) ||
    (wSigns[0] < -4 && wSigns[1] < -4 && wSigns[2] < -2);
  const tSigns = [estHistSh.tint, estHistMid.tint, estHistHi.tint];
  const tintConsistent =
    (tSigns[0] > 4 && tSigns[1] > 4 && tSigns[2] > 2) ||
    (tSigns[0] < -4 && tSigns[1] < -4 && tSigns[2] < -2);

  // Blend global illuminant cues into initial estimate
  let globalW = estGrey.warmth * 0.4 + estSog.warmth * 0.25 + estHistMid.warmth * 0.35;
  let globalT = estGrey.tint * 0.4 + estSog.tint * 0.25 + estHistMid.tint * 0.35;
  if (estLow) {
    globalW = globalW * 0.55 + estLow.warmth * 0.45;
    globalT = globalT * 0.55 + estLow.tint * 0.45;
  }
  if (estWp) {
    globalW = globalW * 0.72 + estWp.warmth * 0.28;
    globalT = globalT * 0.72 + estWp.tint * 0.28;
  }

  // Cue 4: Cast-Tolerant Face / Skin Illuminant Anchor
  // Tentatively apply global illuminant shift so a blue-cast or green-cast face snaps back
  // inside the skin-chroma cone, then measure & refine the exact correction to keep skin natural.
  const tentW = clamp(Math.round(globalW * 0.98), -85, 85);
  const tentT = clamp(Math.round(globalT * 0.95), -65, 65);
  const [tgR, tgG, tgB] = wbToGains(tentW, tentT);

  let faceRawR = 0;
  let faceRawG = 0;
  let faceRawB = 0;
  let faceCount = 0;
  let faceTentLabA = 0;
  let faceTentLabB = 0;

  // Compact spatial grid to require a genuine clustered face/skin region (not scattered pixels)
  const FG = 16;
  const fCellSkin = new Uint16Array(FG * FG);
  const fCellTot = new Uint16Array(FG * FG);
  const skinMask = new Uint8Array(n);

  for (let y = 0; y < h; y++) {
    const gy = Math.min(FG - 1, Math.floor((y * FG) / h));
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const gx = Math.min(FG - 1, Math.floor((x * FG) / w));
      const ci = gy * FG + gx;
      const i = row + x;
      fCellTot[ci]++;
      const lSrgb = lArr[i];
      if (lSrgb < 0.12 || lSrgb > 0.9) continue;

      const r = rArr[i];
      const g = gArr[i];
      const b = bArr[i];

      // Test skin on tentatively neutralized RGB (catches blue, green, magenta, orange cast faces!)
      const rt = r * tgR;
      const gt = g * tgG;
      const bt = b * tgB;
      const maxT = Math.max(rt, gt, bt, 1e-4);
      const scaleT = 0.28 / maxT; // exposure-invariant normalization
      const labT = linearRgbToLab(rt * scaleT, gt * scaleT, bt * scaleT);
      const hueT = Math.atan2(labT.b, labT.a) * (180 / Math.PI);
      const chromaT = Math.hypot(labT.a, labT.b);
      const isTentSkin =
        labT.a >= 1.2 &&
        labT.b >= 1.4 &&
        hueT >= 15 &&
        hueT <= 78 &&
        chromaT >= 1.8 &&
        chromaT <= 48 &&
        rt >= gt * 1.02 &&
        gt >= bt * 0.94;

      // Also test raw skin directly for mixed-light scenes (e.g. normal background, slightly off face)
      let isRawSkin = false;
      if (!isTentSkin) {
        const maxR = Math.max(r, g, b, 1e-4);
        const sR = 0.28 / maxR;
        const labR = linearRgbToLab(r * sR, g * sR, b * sR);
        const hueR = Math.atan2(labR.b, labR.a) * (180 / Math.PI);
        const chromaR = Math.hypot(labR.a, labR.b);
        isRawSkin =
          labR.a >= 2.5 &&
          labR.b >= 4.0 &&
          hueR >= 26 &&
          hueR <= 72 &&
          chromaR >= 6.0 &&
          chromaR <= 46 &&
          r >= g * 1.05;
      }

      if (isTentSkin || isRawSkin) {
        skinMask[i] = 1;
        fCellSkin[ci]++;
      }
    }
  }

  let clusteredCells = 0;
  for (let y = 0; y < h; y++) {
    const gy = Math.min(FG - 1, Math.floor((y * FG) / h));
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const gx = Math.min(FG - 1, Math.floor((x * FG) / w));
      const ci = gy * FG + gx;
      if (fCellTot[ci] < 4 || fCellSkin[ci] / fCellTot[ci] < 0.22) continue;
      const i = row + x;
      if (!skinMask[i]) continue;
      faceRawR += rArr[i];
      faceRawG += gArr[i];
      faceRawB += bArr[i];
      const maxT = Math.max(rArr[i] * tgR, gArr[i] * tgG, bArr[i] * tgB, 1e-4);
      const sT = 0.28 / maxT;
      const labT = linearRgbToLab(rArr[i] * tgR * sT, gArr[i] * tgG * sT, bArr[i] * tgB * sT);
      faceTentLabA += labT.a;
      faceTentLabB += labT.b;
      faceCount++;
    }
  }
  for (let ci = 0; ci < FG * FG; ci++) {
    if (fCellTot[ci] >= 4 && fCellSkin[ci] / fCellTot[ci] >= 0.22) clusteredCells++;
  }

  let faceCastDetected = false;
  let faceCastType: 'blue' | 'warm' | 'green' | 'magenta' | null = null;
  let finalW = globalW;
  let finalT = globalT;

  if (clusteredCells >= 3 && faceCount >= Math.max(36, n * 0.015)) {
    const fR = faceRawR / faceCount;
    const fG = faceRawG / faceCount;
    const fB = faceRawB / faceCount;
    const fMax = Math.max(fR, fG, fB, 1e-4);
    const fLabRaw = linearRgbToLab((fR / fMax) * 0.3, (fG / fMax) * 0.3, (fB / fMax) * 0.3);
    const fHueRaw = Math.atan2(fLabRaw.b, fLabRaw.a) * (180 / Math.PI);

    // Check raw face for unmistakable WB cast (never forcing naturally lit skin!)
    const isBlueFace = fB >= fR * 0.94 || fLabRaw.b < 3.5 || fHueRaw < 18;
    const isGreenFace = fLabRaw.a < 0.8 || fG >= fR * 0.96;
    const isMagentaFace = fLabRaw.b < 2.0 && fLabRaw.a > 12;
    const isOrangeFace = fHueRaw > 71 && Math.hypot(fLabRaw.a, fLabRaw.b) > 22 && globalW < -8;

    if (isBlueFace || isGreenFace || isMagentaFace || isOrangeFace) {
      faceCastDetected = true;
      if (isBlueFace) faceCastType = 'blue';
      else if (isGreenFace) faceCastType = 'green';
      else if (isMagentaFace) faceCastType = 'magenta';
      else if (isOrangeFace) faceCastType = 'warm';

      // Refine tentW/tentT slightly if the tentatively neutralized face still sits outside healthy hue [38°, 60°]
      const avgTentA = faceTentLabA / faceCount;
      const avgTentB = faceTentLabB / faceCount;
      const tentHue = Math.atan2(avgTentB, avgTentA) * (180 / Math.PI);
      if (tentHue < 36) {
        globalW += Math.min(18, (38 - tentHue) * 0.45);
      } else if (tentHue > 64) {
        globalW -= Math.min(16, (tentHue - 62) * 0.4);
      }
      if (avgTentA < 3.5) {
        globalT += Math.min(14, (4.0 - avgTentA) * 1.8);
      }
      finalW = globalW * 0.9 + (isBlueFace ? Math.max(globalW, 14) : globalW) * 0.1;
      finalT = globalT;
    } else if (warmConsistent || tintConsistent) {
      // Face is present and image has a consistent global cast: protect natural skin warmth slightly
      finalW = globalW * 0.85;
      finalT = globalT * 0.9;
    } else {
      // Face already looks healthy and histogram is balanced: be super gentle!
      finalW = globalW * 0.35;
      finalT = globalT * 0.4;
    }
  }

  // Compute overall confidence & whether WB is genuinely off
  const wMag = Math.abs(finalW);
  const tMag = Math.abs(finalT);
  const histStrong = warmConsistent && Math.abs(estHistMid.warmth) >= 8;
  const tintStrong = tintConsistent && Math.abs(estHistMid.tint) >= 8;

  let confidence = 0.25;
  if (faceCastDetected) confidence += 0.5;
  if (warmConsistent || tintConsistent) confidence += 0.3;
  if (estLow && Math.sign(estLow.warmth) === Math.sign(estHistMid.warmth) && Math.abs(estLow.warmth) >= 7) {
    confidence += 0.2;
  }
  if (estWp && Math.sign(estWp.warmth) === Math.sign(estHistMid.warmth) && Math.abs(estWp.warmth) >= 7) {
    confidence += 0.15;
  }
  confidence = clamp(confidence, 0, 1);

  const isOff =
    faceCastDetected ||
    histStrong ||
    tintStrong ||
    (confidence >= 0.5 && (wMag >= 7 || tMag >= 7));

  if (!isOff && wMag < 6 && tMag < 6) {
    return {
      ...neutralResult,
      confidence,
      histogramSkew: { brLog, gmLog },
    };
  }

  const outW = clamp(Math.round(isOff ? finalW : finalW * 0.45), -72, 72);
  const outT = clamp(Math.round(isOff ? finalT : finalT * 0.45), -52, 52);

  // Build plain-language diagnosis label
  let castLabel = 'balanced';
  if (faceCastDetected && faceCastType === 'blue') castLabel = 'blue cast on face';
  else if (faceCastDetected && faceCastType === 'green') castLabel = 'green tint on face';
  else if (faceCastDetected && faceCastType === 'magenta') castLabel = 'magenta cast on face';
  else if (faceCastDetected && faceCastType === 'warm') castLabel = 'warm cast on face';
  else if (outW >= 10 && Math.abs(outW) >= Math.abs(outT)) castLabel = 'cool/blue cast';
  else if (outW <= -10 && Math.abs(outW) >= Math.abs(outT)) castLabel = 'warm/orange cast';
  else if (outT >= 9) castLabel = 'green tint';
  else if (outT <= -9) castLabel = 'magenta tint';
  else if (histStrong || tintStrong) castLabel = 'imbalanced WB';

  const tintStr = outT > 0 ? `+${outT}` : `${outT}`;
  const summary = isOff
    ? `Auto WB: Fixed ${castLabel} (${warmthToKelvin(outW)}K · ${tintStr})`
    : `Auto WB: Balanced (${warmthToKelvin(outW)}K · ${tintStr})`;

  return {
    warmth: Math.abs(outW) <= 2 ? 0 : outW,
    tint: Math.abs(outT) <= 2 ? 0 : outT,
    isOff,
    castLabel,
    confidence,
    faceCastDetected,
    histogramSkew: { brLog, gmLog },
    summary,
  };
}
