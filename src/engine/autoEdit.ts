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

  let skinPixels = 0;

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

    const skinLike = isLikelySkinTone(rRaw, gRaw, bRaw, r8, g8, b8);
    if (skinLike && lLin > 0.015 && lLin < 0.92) {
      skinPixels++;
    }
    // Exclude skin pixels from neutral-patch WB so rich skin tones are preserved
    if (lLin > 0.04 && lLin < 0.85 && !skinLike) {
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
  const skinPct = (skinPixels / n) * 100;
  const skinTone = scene.skinTone ?? null;
  const hasPortrait =
    scene.scene === 'portrait' ||
    scene.subjectType === 'human' ||
    Boolean(skinTone) ||
    skinPct >= 4.5;
  const isNight = scene.scene === 'night_lights' || scene.scene === 'low_key' || (p50 < 0.24 && p95 < 0.65);
  const isHighKey = scene.scene === 'high_key';
  const isBacklit = scene.scene === 'backlit' || (scene.sceneLabel.toLowerCase().includes('backlit'));
  const dynRange = p95 - p05;

  // Track unrecoverable dead-clipped highlights (blown sun, windows, white sky/background >= 250/255)
  // AND measure non-clipped subject / skin / midtone luminance so lost highlights never pull exposure down.
  const subjectBoxes = scene.subjects?.map((s) => s.box) ?? (scene.subjectBox ? [scene.subjectBox] : []);
  const lights = scene.lightSources ?? [];
  const subjLumas: number[] = [];
  const centerLumas: number[] = [];
  const usableLumas: number[] = [];
  let deadClippedCount = 0;

  for (let y = 0; y < h; y++) {
    const ny = (y + 0.5) / h;
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const nx = (x + 0.5) / w;
      const o = (row + x) * 4;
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
      const lSrgb = linearToSrgb(lLin);

      const inLight = lights.some((l) => (nx - l.x) ** 2 + (ny - l.y) ** 2 <= l.r * l.r);
      const isDeadClipped =
        inLight || (r8 >= 249 && g8 >= 249 && b8 >= 249) || lSrgb >= 0.965;
      if (isDeadClipped) {
        deadClippedCount++;
        continue;
      }

      usableLumas.push(lSrgb);
      const inSubject =
        subjectBoxes.length > 0 &&
        subjectBoxes.some((bx) => nx >= bx.x && nx <= bx.x + bx.w && ny >= bx.y && ny <= bx.y + bx.h);
      if (inSubject) subjLumas.push(lSrgb);
      else if (nx >= 0.2 && nx <= 0.8 && ny >= 0.22 && ny <= 0.84) centerLumas.push(lSrgb);
    }
  }

  const deadClippedPct = (deadClippedCount / n) * 100;
  const hasUnrecoverableBlown = deadClippedPct >= 1.5 || lights.length > 0;
  subjLumas.sort((a, b) => a - b);
  centerLumas.sort((a, b) => a - b);
  usableLumas.sort((a, b) => a - b);

  const pickMedian = (arr: number[], fallback: number) =>
    arr.length >= 16 ? arr[Math.floor(arr.length * 0.5)] : fallback;

  // Meter strictly on the subject box (if LLM detected one), else non-clipped center subject zone,
  // else non-clipped usable midtones — NEVER letting dead-white windows/sun drag the photo dark!
  const meteredSubjectSrgb =
    subjLumas.length >= 16
      ? pickMedian(subjLumas, p50)
      : centerLumas.length >= 24
        ? pickMedian(centerLumas, p50)
        : pickMedian(usableLumas, p50);

  // 1. Exposure: expose cleanly for skin/subject brightness regardless of lost dead-white regions
  const targetMid = isNight
    ? 0.31
    : isHighKey
      ? clamp(p50, 0.58, 0.74)
      : hasPortrait
        ? 0.55
        : isBacklit || hasUnrecoverableBlown
          ? 0.53
          : 0.51;

  const rawEv = Math.log2(
    Math.max(0.02, srgbToLinear(targetMid)) / Math.max(0.015, srgbToLinear(meteredSubjectSrgb)),
  );
  // If highlights are already dead-clipped beyond saving, DO NOT hold exposure back to "save" them!
  const maxSafeEv = hasUnrecoverableBlown
    ? 1.55
    : Math.log2(0.95 / Math.max(0.18, srgbToLinear(p98Safe(p95, p99))));
  const evBlend = isNight ? 0.48 : subjLumas.length >= 16 ? 0.78 : 0.7;
  const evFloor = isNight ? -0.35 : -0.95;
  const evCeiling = isNight ? 1.0 : 1.65;
  const exposure = Number(clamp(Math.min(rawEv * evBlend, maxSafeEv + 0.3), evFloor, evCeiling).toFixed(2));

  const expGain = Math.pow(2, exposure);
  const estP99 = Math.min(1.5, srgbToLinear(p99) * expGain);
  const estP95 = Math.min(1.3, srgbToLinear(p95) * expGain);
  const estP05 = Math.max(0, srgbToLinear(p05) * expGain);

  // 2. Highlights & Shadows: strong highlight recovery for bright sky/skin edges while keeping shadows open
  let highlights = 0;
  if (hasUnrecoverableBlown) {
    // Strong roll-off to pull back surrounding bright highlight detail cleanly
    highlights = isBacklit ? -42 : -32;
  } else if (estP99 > 0.78) {
    highlights = -clamp(Math.round((estP99 - 0.6) * 78), 16, 62);
  } else if (estP95 < 0.52 && !isNight) {
    highlights = clamp(Math.round((0.58 - estP95) * 36), 4, 18);
  }

  let shadows = 0;
  if (p25 < 0.3 || isBacklit || (hasUnrecoverableBlown && meteredSubjectSrgb < 0.5)) {
    shadows = clamp(
      Math.round((0.34 - Math.min(p25, meteredSubjectSrgb)) * 88 + (isBacklit ? 12 : 0)),
      8,
      hasPortrait ? 34 : 38,
    );
  } else if (p05 > 0.16 && !isNight && !isHighKey) {
    shadows = -clamp(Math.round((p05 - 0.12) * 50), 2, 12);
  }
  if (isNight) {
    shadows = clamp(Math.round(shadows * 0.65), 0, 26);
  }

  // 3. Whites & Blacks: bright airy whites with soft, detail-rich darks (no harsh crushed blacks on skin/hair!)
  let whites = hasPortrait ? 10 : 12;
  if (hasUnrecoverableBlown) {
    whites = 4;
  } else if (p99 < 0.94 && !isNight) {
    whites = clamp(Math.round((0.96 - p99) * 105 + 8), 8, hasPortrait ? 24 : 32);
  } else if (estP99 > 1.12) {
    whites = -4;
  } else if (isNight) {
    whites = 4;
  }

  let blacks = hasPortrait ? -4 : -6;
  if (p01 > 0.04) {
    blacks = -clamp(Math.round((p01 - 0.025) * 110 + 4), 4, hasPortrait ? 10 : 14);
  } else if (estP05 < 0.008 && !isNight) {
    blacks = clamp(Math.round((0.014 - estP05) * 650), 4, 12);
  }

  // 4. Contrast, Dehaze & Clarity: MINIMAL contrast for high detail & clean, flattering skin tones
  let contrast = hasPortrait ? 2 : 4;
  if (dynRange < 0.56) {
    contrast = clamp(Math.round((0.64 - dynRange) * 28 + 2), 2, hasPortrait ? 6 : 10);
  } else if (dynRange > 0.8) {
    contrast = hasPortrait ? 0 : 2;
  }

  const dehaze = p05 > 0.1 && dynRange < 0.62 ? clamp(Math.round((p05 - 0.08) * 90), 2, hasPortrait ? 8 : 14) : 0;
  // Keep clarity very gentle on skin so pores & facial transitions stay soft and clean
  const clarity = hasPortrait ? 2 : isNight ? 8 : clamp(Math.round((0.7 - dynRange) * 16 + 4), 4, 10);

  // 5. Skin-safe White Balance (gentler when skin is present so undertones stay clean, natural, and healthy)
  let warmth = 0;
  let tint = 0;
  if (wbW > 14) {
    const solved = solveWhiteBalanceFromLinear(wbR / wbW, wbG / wbW, wbB / wbW);
    const wbStrength = hasPortrait ? 0.24 : isNight ? 0.22 : 0.44;
    warmth = clamp(Math.round(solved.warmth * wbStrength), -30, 30);
    tint = clamp(Math.round(solved.tint * Math.max(wbStrength, 0.34)), -30, 30);
    if (Math.abs(warmth) <= 2) warmth = 0;
    if (Math.abs(tint) <= 2) tint = 0;
  }

  // 6. Vibrance & Saturation: clean, bright, natural skin color (never orange, muddy, or overcooked)
  let vibrance = hasPortrait ? 8 : 12;
  if (avgSat < 0.38) {
    vibrance = clamp(Math.round((0.42 - avgSat) * 65 + 4), 6, hasPortrait ? 14 : 22);
  } else if (avgSat > 0.6) {
    vibrance = -clamp(Math.round((avgSat - 0.56) * 30), 0, 10);
  }
  const saturation = hasPortrait
    ? avgSat > 0.58
      ? -4
      : 0
    : avgSat < 0.24
      ? 5
      : avgSat > 0.66
        ? -6
        : 0;
  const sharpen = hasPortrait ? 10 : 15;

  const parts: string[] = [];
  if (hasPortrait) parts.push('clean bright skin');
  if (hasUnrecoverableBlown) parts.push('ignored blown highlights');
  if (subjLumas.length >= 16) parts.push('subject-exposed');
  if (Math.abs(exposure) >= 0.05) parts.push(`${exposure > 0 ? '+' : ''}${exposure.toFixed(2)} EV`);
  if (contrast > 0) parts.push(`+${contrast} Con`);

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
    summary: parts.length > 0 ? `Auto: ${parts.slice(0, 4).join(', ')}` : 'Clean bright detail applied',
  };
}

function p98Safe(p95: number, p99: number): number {
  return p95 * 0.45 + p99 * 0.55;
}
