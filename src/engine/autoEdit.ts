import { Adjustments, AutoBase, SceneAnalysis } from './types';
import { solveWhiteBalanceFromLinear } from './whiteBalance';

function srgbToLinear(c: number): number {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function skinLikelihood(r8: number, g8: number, b8: number): number {
  const y = 0.299 * r8 + 0.587 * g8 + 0.114 * b8;
  if (y < 42 || y > 240) return 0;
  const cb = 128 - 0.168736 * r8 - 0.331264 * g8 + 0.5 * b8;
  const cr = 128 + 0.5 * r8 - 0.418688 * g8 - 0.081312 * b8;
  const dCb = (cb - 102) / 24;
  const dCr = (cr - 152) / 20;
  const d2 = dCb * dCb + dCr * dCr;
  if (d2 > 2.2) return 0;
  return Math.exp(-d2 * 1.15);
}

export interface AutoEditResult {
  patch: Partial<Adjustments>;
  summary: string;
}

/**
 * Real 1-click Lightroom-style Auto Balance analyzer.
 * Computes optimal Exposure, Contrast, Highlights, Shadows, Whites, Blacks,
 * White Balance (Temp/Tint), Vibrance, Saturation, Clarity, Dehaze, and gentle Sharpen
 * directly from the photo's linear-light histogram and scene analysis.
 */
export function computeAutoEdit(
  canvas: HTMLCanvasElement,
  autoBase: AutoBase,
  autoBaseEnabled: boolean,
  scene: SceneAnalysis,
): AutoEditResult {
  const sampleEdge = 160;
  const scale = Math.min(1, sampleEdge / Math.max(canvas.width || 1, canvas.height || 1));
  const w = Math.max(12, Math.round((canvas.width || 16) * scale));
  const h = Math.max(12, Math.round((canvas.height || 16) * scale));

  const tmp = document.createElement('canvas');
  tmp.width = w;
  tmp.height = h;
  const ctx = tmp.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    return { patch: {}, summary: 'No image data available' };
  }
  ctx.drawImage(canvas, 0, 0, w, h);
  const data = ctx.getImageData(0, 0, w, h).data;
  tmp.width = 0;
  tmp.height = 0;

  const gEv = autoBaseEnabled ? autoBase.ev : 0;
  const evMul = Math.pow(2, gEv);
  const gR = (autoBaseEnabled ? autoBase.wbGain[0] : 1) * evMul;
  const gG = (autoBaseEnabled ? autoBase.wbGain[1] : 1) * evMul;
  const gB = (autoBaseEnabled ? autoBase.wbGain[2] : 1) * evMul;

  const n = w * h;
  const hist = new Uint32Array(256);
  const lumas = new Float32Array(n);
  let sumSat = 0;
  let skinCount = 0;
  let wbR = 0;
  let wbG = 0;
  let wbB = 0;
  let wbW = 0;

  for (let i = 0; i < n; i++) {
    const o = i * 4;
    const r8 = data[o];
    const g8 = data[o + 1];
    const b8 = data[o + 2];

    const r = srgbToLinear(r8 / 255) * gR;
    const g = srgbToLinear(g8 / 255) * gG;
    const b = srgbToLinear(b8 / 255) * gB;

    const lLin = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    lumas[i] = lLin;

    // Encode perceptual sRGB luma for histogram balancing
    const lCl = lLin <= 0 ? 0 : lLin >= 1 ? 1 : lLin;
    const lSrgb = lCl <= 0.0031308 ? lCl * 12.92 : 1.055 * Math.pow(lCl, 1 / 2.4) - 0.055;
    hist[Math.min(255, Math.max(0, Math.round(lSrgb * 255)))]++;

    const maxC = Math.max(r, g, b);
    const minC = Math.min(r, g, b);
    const chroma = maxC > 0.005 ? (maxC - minC) / maxC : 0;
    sumSat += chroma;

    if (skinLikelihood(r8, g8, b8) > 0.5) skinCount++;

    // Neutral-patch WB estimation (midtones only, excludes clipped glare)
    if (lLin > 0.04 && lLin < 0.85) {
      const weight = 1 / (1 + chroma * 7.5);
      wbR += r * weight;
      wbG += g * weight;
      wbB += b * weight;
      wbW += weight;
    }
  }

  const percentile = (p: number): number => {
    const target = p * n;
    let acc = 0;
    for (let i = 0; i < 256; i++) {
      acc += hist[i];
      if (acc >= target) return i / 255;
    }
    return 1;
  };

  const p01 = percentile(0.01);
  const p05 = percentile(0.05);
  const p25 = percentile(0.25);
  const p50 = percentile(0.5);
  const p75 = percentile(0.75);
  const p95 = percentile(0.95);
  const p99 = percentile(0.99);

  const avgSat = sumSat / n;
  const hasPortrait = scene.scene === 'portrait' || skinCount / n > 0.04;
  const isNight = scene.scene === 'night_lights' || (p50 < 0.24 && p95 < 0.65);
  const isBacklit = scene.scene === 'backlit';
  const dynRange = p95 - p05;

  // 1. Exposure: balance median toward natural perceptual midtone (~0.46 normal, ~0.50 portrait, ~0.28 night)
  const targetMid = isNight ? 0.28 : hasPortrait ? 0.51 : isBacklit ? 0.48 : 0.46;
  const rawEv = Math.log2(
    Math.max(0.02, srgbToLinear(targetMid)) / Math.max(0.015, srgbToLinear(p50)),
  );
  // Protect bright highlights from blowing out during auto exposure
  const maxSafeEv = Math.log2(0.92 / Math.max(0.18, srgbToLinear(p98Safe(p95, p99))));
  const evBlend = isNight ? 0.48 : 0.68;
  const exposure = Number(
    clamp(Math.min(rawEv * evBlend, maxSafeEv + 0.25), isNight ? -0.45 : -1.35, isNight ? 0.95 : 1.55).toFixed(2),
  );

  // Predict post-exposure tone bounds
  const expGain = Math.pow(2, exposure);
  const estP99 = Math.min(1.5, srgbToLinear(p99) * expGain);
  const estP95 = Math.min(1.3, srgbToLinear(p95) * expGain);
  const estP05 = Math.max(0, srgbToLinear(p05) * expGain);

  // 2. Highlights & Shadows recovery
  let highlights = 0;
  if (estP99 > 0.85 || isBacklit) {
    highlights = -clamp(Math.round((estP99 - 0.62) * 78 + (isBacklit ? 18 : 0)), 10, 72);
  } else if (estP95 < 0.42 && !isNight) {
    highlights = Math.round((0.52 - estP95) * 40);
  }

  let shadows = 0;
  if (p25 < 0.28 || isBacklit) {
    shadows = clamp(Math.round((0.32 - p25) * 165 + (isBacklit ? 22 : 0)), 0, 68);
  } else if (p05 > 0.14 && !isNight) {
    shadows = -clamp(Math.round((p05 - 0.1) * 80), 0, 22);
  }
  if (isNight) {
    shadows = clamp(Math.round(shadows * 0.65), 0, 42);
  }

  // 3. Whites & Blacks (anchor true dynamic range endpoints like Lightroom Auto!)
  let whites = 0;
  if (p99 < 0.91 && !isNight) {
    whites = clamp(Math.round((0.95 - p99) * 120), 0, 48);
  } else if (estP99 > 1.05) {
    whites = -clamp(Math.round((estP99 - 1.0) * 65), 0, 32);
  }

  let blacks = 0;
  if (p01 > 0.045) {
    // Milky / faded blacks -> pull down cleanly for crisp depth
    blacks = -clamp(Math.round((p01 - 0.025) * 210), 0, 48);
  } else if (estP05 < 0.008 && !isNight) {
    blacks = clamp(Math.round((0.015 - estP05) * 1400), 0, 26);
  }

  // 4. Contrast & Dehaze & Clarity
  let contrast = 0;
  if (dynRange < 0.56) {
    contrast = clamp(Math.round((0.64 - dynRange) * 58), 4, 24);
  } else if (dynRange > 0.84) {
    contrast = -clamp(Math.round((dynRange - 0.82) * 40), 0, 14);
  }
  // Milky haze check (high floor + low dynamic range)
  const dehaze = p05 > 0.1 && dynRange < 0.62 ? clamp(Math.round((p05 - 0.08) * 140), 0, 28) : 0;
  const clarity = hasPortrait ? 4 : isNight ? 10 : clamp(Math.round((0.7 - dynRange) * 32 + 6), 4, 20);

  // 5. White Balance (Temp & Tint) — dampened on night/sunset so mood stays natural
  let warmth = 0;
  let tint = 0;
  if (wbW > 12) {
    const solved = solveWhiteBalanceFromLinear(wbR / wbW, wbG / wbW, wbB / wbW);
    const wbStrength = isNight ? 0.25 : scene.scene === 'bright_sun' ? 0.35 : hasPortrait ? 0.45 : 0.62;
    warmth = clamp(Math.round(solved.warmth * wbStrength), -55, 55);
    tint = clamp(Math.round(solved.tint * Math.max(wbStrength, 0.52)), -65, 65);
    // Avoid micro-tweaks that aren't perceptible
    if (Math.abs(warmth) <= 2) warmth = 0;
    if (Math.abs(tint) <= 2) tint = 0;
  }

  // 6. Vibrance & Saturation (protect skin tones from oversaturation)
  let vibrance = 0;
  if (avgSat < 0.38) {
    vibrance = clamp(Math.round((0.42 - avgSat) * 95), 6, hasPortrait ? 20 : 34);
  } else if (avgSat > 0.62) {
    vibrance = -clamp(Math.round((avgSat - 0.58) * 55), 0, 20);
  }
  const saturation = avgSat < 0.22 ? 6 : avgSat > 0.68 ? -8 : 0;

  // 7. Gentle optical polish
  const sharpen = 14;

  // Suppress unused variable warnings while keeping p75 available for future tone curve tuning
  void p75;

  const parts: string[] = [];
  if (Math.abs(exposure) >= 0.05) parts.push(`${exposure > 0 ? '+' : ''}${exposure.toFixed(2)} EV`);
  if (Math.abs(highlights) >= 5) parts.push(`${highlights > 0 ? '+' : ''}${highlights} Hi`);
  if (Math.abs(shadows) >= 5) parts.push(`${shadows > 0 ? '+' : ''}${shadows} Sh`);
  if (Math.abs(warmth) >= 4) parts.push(`${warmth > 0 ? '+' : ''}${warmth} Temp`);
  if (Math.abs(tint) >= 4) parts.push(`${tint > 0 ? '+' : ''}${tint} Tint`);
  if (Math.abs(vibrance) >= 5) parts.push(`${vibrance > 0 ? '+' : ''}${vibrance} Vib`);

  return {
    patch: {
      exposure,
      contrast,
      highlights,
      shadows,
      whites,
      blacks,
      warmth,
      tint,
      vibrance,
      saturation,
      clarity,
      dehaze,
      sharpen,
    },
    summary: parts.length > 0 ? `Auto balanced: ${parts.slice(0, 4).join(', ')}` : 'Already well balanced',
  };
}

function p98Safe(p95: number, p99: number): number {
  return p95 * 0.45 + p99 * 0.55;
}
