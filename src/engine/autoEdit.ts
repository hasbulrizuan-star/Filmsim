import { Adjustments, AutoBase, SceneAnalysis } from './types';
import { solveWhiteBalanceFromLinear } from './whiteBalance';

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

function isLikelySkinTone(r: number, g: number, b: number, r8: number, g8: number, b8: number): boolean {
  const x = (0.4124564 * r + 0.3575761 * g + 0.1804375 * b) / 0.95047;
  const y = 0.2126729 * r + 0.7151522 * g + 0.072175 * b;
  const z = (0.0193339 * r + 0.119192 * g + 0.9503041 * b) / 1.08883;
  const fx = labF(Math.max(0, x));
  const fy = labF(Math.max(0, y));
  const fz = labF(Math.max(0, z));
  const L = 116 * fy - 16;
  const a = 500 * (fx - fy);
  const bStar = 200 * (fy - fz);
  if (L < 11 || L > 94 || a < 1.5 || bStar < 2.5) return false;
  const hue = Math.atan2(bStar, a) * (180 / Math.PI);
  const chroma = Math.hypot(a, bStar);
  return hue >= 22 && hue <= 80 && chroma >= 3.5 && chroma <= 58 && r8 >= g8 - 4 && g8 >= b8 - 10;
}

export interface AutoEditResult {
  patch: Partial<Adjustments>;
  summary: string;
}

/**
 * Subject- and skin-tone-aware 1-click Auto Balance analyzer.
 * Uses the smart exposure engine's detected subject/skin-tone calibration (CIE L*a*b* + ITA°)
 * so dark skin retains rich natural depth, very light skin protects highlights,
 * and white balance never neutralizes warm skin undertones.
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
  let sumSat = 0;
  let wbR = 0;
  let wbG = 0;
  let wbB = 0;
  let wbW = 0;

  for (let i = 0; i < n; i++) {
    const o = i * 4;
    const r8 = data[o];
    const g8 = data[o + 1];
    const b8 = data[o + 2];

    const rRaw = srgbToLinear(r8 / 255);
    const gRaw = srgbToLinear(g8 / 255);
    const bRaw = srgbToLinear(b8 / 255);

    const r = rRaw * gR;
    const g = gRaw * gG;
    const b = bRaw * gB;

    const lLin = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    hist[Math.min(255, Math.max(0, Math.round(linearToSrgb(lLin) * 255)))]++;

    const maxC = Math.max(r, g, b);
    const minC = Math.min(r, g, b);
    const chroma = maxC > 0.005 ? (maxC - minC) / maxC : 0;
    sumSat += chroma;

    // Exclude skin pixels from neutral-patch WB so rich skin tones are preserved
    if (lLin > 0.04 && lLin < 0.85 && !isLikelySkinTone(rRaw, gRaw, bRaw, r8, g8, b8)) {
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
  const p95 = percentile(0.95);
  const p99 = percentile(0.99);

  const avgSat = sumSat / n;
  const skinTone = scene.skinTone ?? null;
  const hasPortrait = scene.scene === 'portrait' || scene.subjectType === 'human' || Boolean(skinTone);
  const isNight = scene.scene === 'night_lights' || scene.scene === 'low_key' || (p50 < 0.24 && p95 < 0.65);
  const isHighKey = scene.scene === 'high_key';
  const isBacklit = scene.scene === 'backlit' || (scene.sceneLabel.toLowerCase().includes('backlit'));
  const dynRange = p95 - p05;

  // 1. Exposure: respect Smart Exposure target when already calibrated for subject/skin tone
  const skinTargetSrgb = skinTone ? linearToSrgb(scene.targetLuma) : 0.48;
  const targetMid = isNight
    ? 0.28
    : isHighKey
      ? clamp(p50, 0.56, 0.72)
      : skinTone
        ? clamp(skinTargetSrgb, 0.36, 0.68)
        : hasPortrait
          ? 0.49
          : isBacklit
            ? 0.48
            : 0.46;

  // When smart exposure base is ON and already calibrated by subject/skin tone, apply only a gentle refinement
  const measuredSrgb = autoBaseEnabled && skinTone ? linearToSrgb(scene.subjectLuma * evMul) : p50;
  const rawEv = Math.log2(
    Math.max(0.02, srgbToLinear(targetMid)) / Math.max(0.015, srgbToLinear(measuredSrgb)),
  );
  const maxSafeEv = Math.log2(
    (skinTone?.category === 'very-light' ? 0.88 : 0.92) / Math.max(0.18, srgbToLinear(p98Safe(p95, p99))),
  );
  const evBlend = autoBaseEnabled && skinTone ? 0.32 : isNight ? 0.45 : 0.62;
  const evFloor = isNight ? -0.45 : skinTone && (skinTone.category === 'deep' || skinTone.category === 'dark') ? -0.65 : -1.25;
  const evCeiling = isNight ? 0.9 : skinTone && (skinTone.category === 'deep' || skinTone.category === 'dark') ? 1.15 : 1.45;
  const exposure = Number(clamp(Math.min(rawEv * evBlend, maxSafeEv + 0.22), evFloor, evCeiling).toFixed(2));

  const expGain = Math.pow(2, exposure);
  const estP99 = Math.min(1.5, srgbToLinear(p99) * expGain);
  const estP95 = Math.min(1.3, srgbToLinear(p95) * expGain);
  const estP05 = Math.max(0, srgbToLinear(p05) * expGain);

  // 2. Highlights & Shadows (protect very-light skin highlights, preserve deep-skin richness)
  let highlights = 0;
  if (estP99 > 0.84 || isBacklit || skinTone?.category === 'very-light') {
    highlights = -clamp(
      Math.round((estP99 - 0.6) * 76 + (isBacklit ? 18 : 0) + (skinTone?.category === 'very-light' ? 10 : 0)),
      8,
      72,
    );
  } else if (estP95 < 0.42 && !isNight) {
    highlights = Math.round((0.52 - estP95) * 38);
  }

  let shadows = 0;
  if (p25 < 0.28 || isBacklit) {
    const deepBoost = skinTone && (skinTone.category === 'deep' || skinTone.category === 'dark') ? 10 : 0;
    shadows = clamp(Math.round((0.32 - p25) * 155 + (isBacklit ? 22 : 0) + deepBoost), 0, 66);
  } else if (p05 > 0.14 && !isNight && !isHighKey) {
    shadows = -clamp(Math.round((p05 - 0.1) * 75), 0, 20);
  }
  if (isNight) {
    shadows = clamp(Math.round(shadows * 0.65), 0, 42);
  }

  // 3. Whites & Blacks
  let whites = 0;
  if (p99 < 0.91 && !isNight) {
    whites = clamp(Math.round((0.94 - p99) * 110), 0, skinTone?.category === 'very-light' ? 24 : 44);
  } else if (estP99 > 1.05) {
    whites = -clamp(Math.round((estP99 - 1.0) * 65), 0, 32);
  }

  let blacks = 0;
  if (p01 > 0.045) {
    blacks = -clamp(Math.round((p01 - 0.025) * 200), 0, skinTone?.category === 'deep' ? 28 : 46);
  } else if (estP05 < 0.008 && !isNight) {
    blacks = clamp(Math.round((0.015 - estP05) * 1300), 0, 26);
  }

  // 4. Contrast, Dehaze & Clarity (keep portraits smooth & flattering)
  let contrast = 0;
  if (dynRange < 0.56) {
    contrast = clamp(Math.round((0.64 - dynRange) * 54), 4, 22);
  } else if (dynRange > 0.84) {
    contrast = -clamp(Math.round((dynRange - 0.82) * 38), 0, 14);
  }
  const dehaze = p05 > 0.1 && dynRange < 0.62 ? clamp(Math.round((p05 - 0.08) * 135), 0, 26) : 0;
  const clarity = hasPortrait ? 2 : isNight ? 10 : clamp(Math.round((0.7 - dynRange) * 30 + 6), 4, 18);

  // 5. Skin-safe White Balance
  let warmth = 0;
  let tint = 0;
  if (wbW > 14) {
    const solved = solveWhiteBalanceFromLinear(wbR / wbW, wbG / wbW, wbB / wbW);
    const wbStrength = skinTone ? 0.28 : isNight ? 0.24 : scene.scene === 'bright_sun' ? 0.32 : hasPortrait ? 0.38 : 0.58;
    warmth = clamp(Math.round(solved.warmth * wbStrength), -48, 48);
    tint = clamp(Math.round(solved.tint * Math.max(wbStrength, 0.45)), -55, 55);
    if (Math.abs(warmth) <= 2) warmth = 0;
    if (Math.abs(tint) <= 2) tint = 0;
  }

  // 6. Vibrance & Saturation
  let vibrance = 0;
  if (avgSat < 0.38) {
    vibrance = clamp(Math.round((0.42 - avgSat) * 90), 5, hasPortrait ? 16 : 32);
  } else if (avgSat > 0.62) {
    vibrance = -clamp(Math.round((avgSat - 0.58) * 52), 0, 18);
  }
  const saturation = avgSat < 0.22 ? 5 : avgSat > 0.68 ? -8 : 0;
  const sharpen = hasPortrait ? 10 : 14;

  const parts: string[] = [];
  if (skinTone) parts.push(`${skinTone.label} skin`);
  if (Math.abs(exposure) >= 0.05) parts.push(`${exposure > 0 ? '+' : ''}${exposure.toFixed(2)} EV`);
  if (Math.abs(highlights) >= 5) parts.push(`${highlights > 0 ? '+' : ''}${highlights} Hi`);
  if (Math.abs(shadows) >= 5) parts.push(`${shadows > 0 ? '+' : ''}${shadows} Sh`);
  if (Math.abs(warmth) >= 4) parts.push(`${warmth > 0 ? '+' : ''}${warmth} Temp`);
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
