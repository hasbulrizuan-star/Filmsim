import { detectSubjectAndSkinMasks, SubjectAndSkinMasks } from './smartMasking';
import {
  AutoBase,
  DEFAULT_AUTO_BASE,
  LightSourceMark,
  SceneAnalysis,
  SceneKind,
  SkinToneAnalysis,
  SkinToneCategory,
  SubjectBox,
  SubjectCategory,
} from './types';

export interface SceneMeterResult {
  autoBase: AutoBase;
  sceneAnalysis: SceneAnalysis;
}

const DEFAULT_SCENE: SceneAnalysis = {
  scene: 'balanced',
  sceneLabel: 'Balanced',
  explanation: 'Subject-aware exposure metering',
  subjectBox: null,
  skinBox: null,
  lightSources: [],
  subjectLuma: 0.18,
  targetLuma: 0.18,
  ignoredLightPercent: 0,
  subjectType: 'scenery',
  skinTone: null,
  meterEngine: 'local',
};

// ============================================================================
// Exact CIE D65 Colorimetry (sRGB <-> Linear <-> XYZ <-> L*a*b* & ITA°)
// ============================================================================

function srgbToLinear(c: number): number {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

function labF(t: number): number {
  return t > 0.008856451679035631
    ? Math.cbrt(t)
    : t / 0.12841854934601665 + 4 / 29;
}

function linearRgbToLab(r: number, g: number, b: number): [number, number, number] {
  // Rec.709 / sRGB linear -> CIE XYZ (D65 normalized to white = 1)
  const x = (0.4124564 * r + 0.3575761 * g + 0.1804375 * b) / 0.95047;
  const y = 0.2126729 * r + 0.7151522 * g + 0.072175 * b;
  const z = (0.0193339 * r + 0.119192 * g + 0.9503041 * b) / 1.08883;

  const fx = labF(Math.max(0, x));
  const fy = labF(Math.max(0, y));
  const fz = labF(Math.max(0, z));

  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

/** Converts perceptual CIE L* (0..100) to relative linear luminance Y (0..1). */
function lstarToLinearY(lstar: number): number {
  const clamped = Math.max(0, Math.min(100, lstar));
  if (clamped <= 8) return clamped / 903.3;
  const f = (clamped + 16) / 116;
  return f * f * f;
}

/**
 * Individual Typology Angle (ITA°) — the standard dermatological & imaging metric
 * for objectively characterizing human skin tone across the full spectrum.
 */
function computeItaDeg(lstar: number, bstar: number): number {
  return Math.atan2(lstar - 50, Math.max(0.5, bstar)) * (180 / Math.PI);
}

/**
 * Wide-gamut luminance-invariant CIE L*a*b* skin probability detector.
 * Designed specifically NOT to drop deep/very dark skin tones (unlike naive Y>42
 * YCbCr thresholds) while also recognizing very light/porcelain skin cleanly.
 */
function skinProbabilityLab(
  lstar: number,
  astar: number,
  bstar: number,
  r8: number,
  g8: number,
  b8: number,
): number {
  // Accept full perceptual lightness span from deep dark skin (L* ~ 11) to very fair skin (L* ~ 94)
  if (lstar < 11 || lstar > 94) return 0;

  // Hue angle in a*-b* plane: human skin across all ethnicities lies strictly in warm-red/yellow quadrant
  // Wait: deep skin has lower absolute chroma (a*, b*), so normalize with a relative ratio too!
  const chroma = Math.hypot(astar, bstar);
  if (chroma < 3.5 || chroma > 62) return 0;
  if (astar < 1.5 || bstar < 2.5) return 0;

  const hueDeg = Math.atan2(bstar, astar) * (180 / Math.PI);
  // Natural skin hue spans ~24° (cool/rosy fair or deep plum-brown) to ~78° (golden/olive/warm tan)
  if (hueDeg < 22 || hueDeg > 80) return 0;

  // Warmth check in sRGB space avoids red fabric/magenta walls while staying inclusive for deep skin
  if (r8 < g8 - 4 || g8 < b8 - 10) return 0;

  // Soft Gaussian around typical skin hue (~54°) and lightness-scaled chroma
  const targetHue = lstar < 38 ? 50 : lstar > 72 ? 48 : 56;
  const hueScore = Math.exp(-Math.pow((hueDeg - targetHue) / 21, 2));

  // Scale expected chroma slightly with lightness (very dark & very light skin naturally carry less chroma)
  const expectedChroma = lstar < 35 ? 16 : lstar > 75 ? 18 : 26;
  const chromaSpread = lstar < 35 ? 15 : 18;
  const chromaScore = Math.exp(-Math.pow((chroma - expectedChroma) / chromaSpread, 2));

  // Suppress extreme near-white paper/sky glare and pure saturated orange/red neon
  const highSatPenalty = chroma > 46 ? Math.max(0, 1 - (chroma - 46) / 16) : 1;

  return Math.max(0, Math.min(1, hueScore * (0.45 + 0.55 * chromaScore) * highSatPenalty));
}

interface SkinBand {
  category: SkinToneCategory;
  label: string;
  targetL: number;
  minL: number;
  maxL: number;
}

/**
 * Maps ITA° (with slight ambient-light awareness so backlit dark-exposed fair skin
 * is never misclassified) to an honest perceptual target L* that preserves the
 * natural depth of dark skin and protects highlights on very light skin.
 */
function classifySkinTone(itaDeg: number): SkinBand {
  if (itaDeg < -30) {
    return { category: 'deep', label: 'Deep', targetL: 38, minL: 34, maxL: 42 };
  }
  if (itaDeg < 10) {
    return { category: 'dark', label: 'Dark', targetL: 48, minL: 44, maxL: 52 };
  }
  if (itaDeg < 28) {
    return { category: 'tan', label: 'Tan', targetL: 58, minL: 54, maxL: 62 };
  }
  if (itaDeg < 41) {
    return { category: 'light-medium', label: 'Light-Med', targetL: 65, minL: 62, maxL: 68 };
  }
  if (itaDeg < 55) {
    return { category: 'light', label: 'Light', targetL: 71, minL: 68, maxL: 73 };
  }
  return { category: 'very-light', label: 'Very Light', targetL: 74, minL: 72, maxL: 77 };
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function percentileSorted(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.max(0, Math.min(sorted.length - 1, Math.floor(sorted.length * p)));
  return sorted[idx];
}

function computeTightBox(xs: number[], ys: number[], minSpan = 0.06): SubjectBox | null {
  if (xs.length < 18) return null;
  xs.sort((a, b) => a - b);
  ys.sort((a, b) => a - b);
  const x0 = percentileSorted(xs, 0.06);
  const x1 = percentileSorted(xs, 0.94);
  const y0 = percentileSorted(ys, 0.06);
  const y1 = percentileSorted(ys, 0.94);
  if (x1 - x0 < minSpan || y1 - y0 < minSpan) return null;
  return {
    x: clamp(x0, 0, 0.94),
    y: clamp(y0, 0, 0.94),
    w: clamp(x1 - x0, minSpan, 1 - x0),
    h: clamp(y1 - y0, minSpan, 1 - y0),
  };
}

// ============================================================================
// Core Metering Solver (shared by sync local baseline & async AI neural pass)
// ============================================================================

function solveExposure(
  canvas: HTMLCanvasElement,
  aiMasks: SubjectAndSkinMasks | null,
): SceneMeterResult {
  if (canvas.width < 8 || canvas.height < 8) {
    return {
      autoBase: { ...DEFAULT_AUTO_BASE, wbGain: [1, 1, 1] },
      sceneAnalysis: DEFAULT_SCENE,
    };
  }

  const maxDim = aiMasks ? Math.max(aiMasks.w, aiMasks.h) : 128;
  const scale = Math.min(1, maxDim / Math.max(canvas.width, canvas.height));
  const w = aiMasks ? aiMasks.w : Math.max(16, Math.round(canvas.width * scale));
  const h = aiMasks ? aiMasks.h : Math.max(16, Math.round(canvas.height * scale));
  const n = w * h;

  const tmp = document.createElement('canvas');
  tmp.width = w;
  tmp.height = h;
  const ctx = tmp.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    return {
      autoBase: { ...DEFAULT_AUTO_BASE, wbGain: [1, 1, 1] },
      sceneAnalysis: DEFAULT_SCENE,
    };
  }
  ctx.drawImage(canvas, 0, 0, w, h);
  const data = ctx.getImageData(0, 0, w, h).data;
  tmp.width = 0;
  tmp.height = 0;

  // Per-pixel linear RGB, relative luminance, CIE L*a*b*, and unbiased skin likelihood
  const linR = new Float32Array(n);
  const linG = new Float32Array(n);
  const linB = new Float32Array(n);
  const luma = new Float32Array(n);
  const peak = new Float32Array(n);
  const lstarArr = new Float32Array(n);
  const astarArr = new Float32Array(n);
  const bstarArr = new Float32Array(n);
  const skinProb = new Float32Array(n);
  const lumaSample: number[] = [];
  const lstarSample: number[] = [];

  for (let i = 0; i < n; i++) {
    const o = i * 4;
    const r8 = data[o];
    const g8 = data[o + 1];
    const b8 = data[o + 2];
    const r = srgbToLinear(r8 / 255);
    const g = srgbToLinear(g8 / 255);
    const b = srgbToLinear(b8 / 255);
    linR[i] = r;
    linG[i] = g;
    linB[i] = b;
    const y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    luma[i] = y;
    peak[i] = Math.max(y, r, g, b);

    const [L, A, B] = linearRgbToLab(r, g, b);
    lstarArr[i] = L;
    astarArr[i] = A;
    bstarArr[i] = B;
    skinProb[i] = skinProbabilityLab(L, A, B, r8, g8, b8);

    if ((i & 3) === 0) {
      lumaSample.push(y);
      lstarSample.push(L);
    }
  }

  lumaSample.sort((a, b) => a - b);
  lstarSample.sort((a, b) => a - b);

  const globalP05 = percentileSorted(lumaSample, 0.05);
  const globalP50 = percentileSorted(lumaSample, 0.5);
  const globalP95 = percentileSorted(lumaSample, 0.95);
  const globalP98 = percentileSorted(lumaSample, 0.98);
  const globalP50L = percentileSorted(lstarSample, 0.5);
  const globalP90L = percentileSorted(lstarSample, 0.9);

  // Sobel edge focus map (used for sharp foreground saliency and sky flatness check)
  const grad = new Float32Array(n);
  let maxGrad = 0.001;
  for (let y = 1; y < h - 1; y++) {
    const row = y * w;
    for (let x = 1; x < w - 1; x++) {
      const idx = row + x;
      const gx =
        luma[idx - w + 1] + 2 * luma[idx + 1] + luma[idx + w + 1] -
        (luma[idx - w - 1] + 2 * luma[idx - 1] + luma[idx + w - 1]);
      const gy =
        luma[idx + w - 1] + 2 * luma[idx + w] + luma[idx + w + 1] -
        (luma[idx - w - 1] + 2 * luma[idx - w] + luma[idx - w + 1]);
      const m = Math.hypot(gx, gy);
      grad[idx] = m;
      if (m > maxGrad) maxGrad = m;
    }
  }

  // Border background reference (fallback when no AI background mask is provided)
  let bgR = 0;
  let bgG = 0;
  let bgB = 0;
  let bgL = 0;
  let bgCount = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (x < 6 || x >= w - 6 || y < 6 || y >= h - 6) {
        const idx = y * w + x;
        bgR += linR[idx];
        bgG += linG[idx];
        bgB += linB[idx];
        bgL += luma[idx];
        bgCount++;
      }
    }
  }
  if (bgCount > 0) {
    bgR /= bgCount;
    bgG /= bgCount;
    bgB /= bgCount;
    bgL /= bgCount;
  }

  // Connected-component bright light source & sky exclusion
  const brightMask = new Uint8Array(n);
  const visited = new Uint8Array(n);
  const lightMask = new Uint8Array(n);
  const brightThreshold = globalP50 < 0.14 ? 0.54 : 0.74;
  const lightSources: LightSourceMark[] = [];
  let sunCount = 0;
  let lampCount = 0;
  let skyAreaFrac = 0;
  let ignoredLightPixels = 0;

  for (let i = 0; i < n; i++) {
    if (peak[i] >= brightThreshold) brightMask[i] = 1;
  }

  const stack: number[] = [];
  for (let i = 0; i < n; i++) {
    if (!brightMask[i] || visited[i]) continue;
    visited[i] = 1;
    stack.length = 0;
    stack.push(i);

    const members: number[] = [];
    let minX = w;
    let maxX = 0;
    let minY = h;
    let maxY = 0;
    let sumX = 0;
    let sumY = 0;
    let sumL = 0;
    let sumR = 0;
    let sumB = 0;
    let sumGrad = 0;

    while (stack.length > 0) {
      const cur = stack.pop()!;
      const cx = cur % w;
      const cy = (cur - cx) / w;
      members.push(cur);
      sumX += cx;
      sumY += cy;
      sumL += luma[cur];
      sumR += linR[cur];
      sumB += linB[cur];
      sumGrad += grad[cur];
      if (cx < minX) minX = cx;
      if (cx > maxX) maxX = cx;
      if (cy < minY) minY = cy;
      if (cy > maxY) maxY = cy;

      const neighbors = [cur - 1, cur + 1, cur - w, cur + w];
      for (const nb of neighbors) {
        if (nb < 0 || nb >= n || visited[nb] || !brightMask[nb]) continue;
        if (Math.abs((nb % w) - cx) > 1) continue;
        visited[nb] = 1;
        stack.push(nb);
      }
    }

    const area = members.length;
    if (area < 6) continue;
    const areaFrac = area / n;
    const avgL = sumL / area;
    const avgR = sumR / area;
    const avgB = sumB / area;
    const avgG = sumGrad / area;
    const blueRatio = avgB / Math.max(0.01, avgR);
    const centroidX = sumX / area / w;
    const centroidY = sumY / area / h;

    // Sample surrounding ring to separate true glare/lamps from bright clothing/walls
    let ringSum = 0;
    let ringCount = 0;
    const rx0 = Math.max(0, minX - 4);
    const rx1 = Math.min(w - 1, maxX + 4);
    const ry0 = Math.max(0, minY - 4);
    const ry1 = Math.min(h - 1, maxY + 4);
    for (let y = ry0; y <= ry1; y += 2) {
      for (let x = rx0; x <= rx1; x += 2) {
        if (x >= minX && x <= maxX && y >= minY && y <= maxY) continue;
        ringSum += luma[y * w + x];
        ringCount++;
      }
    }
    const outerL = ringCount > 0 ? ringSum / ringCount : globalP50;
    const contrastRatio = avgL / Math.max(0.015, outerL);

    let kind: 'sun' | 'lamp' | 'sky' | null = null;
    if (
      areaFrac >= 0.055 &&
      centroidY < 0.48 &&
      (avgG < maxGrad * 0.14 || blueRatio >= 0.92)
    ) {
      kind = 'sky';
      skyAreaFrac += areaFrac;
    } else if (
      areaFrac <= 0.14 &&
      avgL >= 0.72 &&
      blueRatio <= 1.18 &&
      centroidY < 0.65 &&
      globalP50 >= 0.12 &&
      contrastRatio >= 1.75
    ) {
      kind = 'sun';
      sunCount++;
    } else if (
      areaFrac <= 0.14 &&
      avgL >= 0.56 &&
      (globalP50 < 0.2 || contrastRatio >= 2.35)
    ) {
      kind = 'lamp';
      lampCount++;
    }

    if (kind) {
      for (const m of members) {
        lightMask[m] = 1;
        ignoredLightPixels++;
      }
      if (kind !== 'sky') {
        const bw = (maxX - minX + 1) / w;
        const bh = (maxY - minY + 1) / h;
        const r = clamp(Math.hypot(bw, bh) * 0.52, 0.03, 0.22);
        lightSources.push({ x: centroidX, y: centroidY, r, kind });
      }
    }
  }

  lightSources.sort((a, b) => b.r - a.r);
  const visibleLightSources = lightSources.slice(0, 6);

  // Upper bright frame luminance for backlight/sky detection
  let upperBrightCount = 0;
  let upperTotal = 0;
  let upperSumL = 0;
  for (let y = 0; y < Math.floor(h * 0.42); y++) {
    for (let x = 0; x < w; x++) {
      const idx = y * w + x;
      upperTotal++;
      upperSumL += luma[idx];
      if (luma[idx] >= 0.48) upperBrightCount++;
    }
  }
  const upperAvgL = upperTotal > 0 ? upperSumL / upperTotal : globalP50;
  const upperBrightFrac = upperTotal > 0 ? upperBrightCount / upperTotal : 0;
  if (skyAreaFrac < 0.055 && upperBrightFrac > 0.38) {
    skyAreaFrac = upperBrightFrac * 0.55;
  }

  // ============================================================================
  // Determine Subject Region & Skin Region (AI neural mask first, CV fallback)
  // ============================================================================
  let subjectType: SubjectCategory = 'scenery';
  let subjectDetail = '';
  let subjectBox: SubjectBox | null = null;
  let skinBox: SubjectBox | null = null;
  let meterEngine: 'ai' | 'local' = 'local';

  const subjectLumas: number[] = [];
  const subjectLstars: number[] = [];
  const bgLumas: number[] = [];
  const skinLumas: number[] = [];
  const skinLstars: number[] = [];
  const skinBstars: number[] = [];
  const skinXs: number[] = [];
  const skinYs: number[] = [];
  const subjXs: number[] = [];
  const subjYs: number[] = [];

  if (aiMasks && aiMasks.subjectMask && aiMasks.kind !== 'none') {
    meterEngine = 'ai';
    subjectType = aiMasks.kind;
    subjectDetail = aiMasks.label;

    const sMask = aiMasks.subjectMask;
    const faceMask = aiMasks.faceSkinMask;
    const bodyMask = aiMasks.bodySkinMask;
    const bgMask = aiMasks.backgroundMask;

    // Prioritize face skin over body skin when measuring facial exposure & skin tone
    const useFaceOnly = Boolean(faceMask);

    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const idx = y * w + x;
        if (sMask[idx] >= 0.45 && !lightMask[idx]) {
          subjectLumas.push(luma[idx]);
          subjectLstars.push(lstarArr[idx]);
          if (subjXs.length < 3600) {
            subjXs.push(x / (w - 1));
            subjYs.push(y / (h - 1));
          }
        }
        if (bgMask && bgMask[idx] >= 0.65 && !lightMask[idx]) {
          bgLumas.push(luma[idx]);
        }

        if (aiMasks.kind === 'human') {
          const skinW = useFaceOnly
            ? (faceMask![idx] >= 0.45 ? 1 : 0)
            : bodyMask && bodyMask[idx] >= 0.45
              ? 1
              : 0;
          // Reject saturated non-skin glare spots (specular highlights / glasses flash)
          if (skinW > 0 && luma[idx] > 0.008 && luma[idx] < 0.94 && !lightMask[idx]) {
            skinLumas.push(luma[idx]);
            skinLstars.push(lstarArr[idx]);
            skinBstars.push(bstarArr[idx]);
            if (skinXs.length < 2400) {
              skinXs.push(x / (w - 1));
              skinYs.push(y / (h - 1));
            }
          }
        }
      }
    }

    // If AI found a human via DeepLab fallback without multiclass skin masks, sample Lab skin inside the person box
    if (aiMasks.kind === 'human' && skinLstars.length < 20) {
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const idx = y * w + x;
          if (sMask[idx] < 0.5 || lightMask[idx]) continue;
          if (skinProb[idx] >= 0.42) {
            skinLumas.push(luma[idx]);
            skinLstars.push(lstarArr[idx]);
            skinBstars.push(bstarArr[idx]);
            if (skinXs.length < 2400) {
              skinXs.push(x / (w - 1));
              skinYs.push(y / (h - 1));
            }
          }
        }
      }
    }

    subjectBox = computeTightBox(subjXs, subjYs, 0.07);
    if (skinXs.length >= 16) {
      skinBox = computeTightBox(skinXs, skinYs, 0.04);
    }
  } else {
    // Fast synchronous local CV baseline (unbiased Lab skin + focus detail + foreground saliency)
    const saliency = new Float32Array(n);
    let maxSal = 0.001;

    for (let y = 0; y < h; y++) {
      const ny = (y / (h - 1) - 0.48) / 0.36;
      for (let x = 0; x < w; x++) {
        const idx = y * w + x;
        if (lightMask[idx]) continue;
        const nx = (x / (w - 1) - 0.5) / 0.38;
        const centerPrior = Math.exp(-(nx * nx + ny * ny) * 0.85);
        const edgeScore = Math.min(1, (grad[idx] / maxGrad) * 2.4);
        const fgDiff = Math.min(
          1,
          (Math.abs(linR[idx] - bgR) +
            Math.abs(linG[idx] - bgG) +
            Math.abs(linB[idx] - bgB)) *
            1.4 +
            Math.abs(luma[idx] - bgL) * 0.8,
        );
        // Stronger skin prior so portraits across ALL skin depths become the hero subject
        const score = skinProb[idx] * 1.65 + edgeScore * 0.5 + fgDiff * 0.45 + centerPrior * 0.38;
        saliency[idx] = score;
        if (score > maxSal) maxSal = score;
      }
    }

    const salThresh = maxSal * 0.58;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const idx = y * w + x;
        if (lightMask[idx]) continue;
        if (skinProb[idx] >= 0.48) {
          skinLumas.push(luma[idx]);
          skinLstars.push(lstarArr[idx]);
          skinBstars.push(bstarArr[idx]);
          if (skinXs.length < 2400) {
            skinXs.push(x / (w - 1));
            skinYs.push(y / (h - 1));
          }
        }
        if (saliency[idx] >= salThresh) {
          subjectLumas.push(luma[idx]);
          subjectLstars.push(lstarArr[idx]);
          if (subjXs.length < 3600) {
            subjXs.push(x / (w - 1));
            subjYs.push(y / (h - 1));
          }
        } else {
          bgLumas.push(luma[idx]);
        }
      }
    }

    subjectBox = computeTightBox(subjXs, subjYs, 0.08);
    if (skinLstars.length / n >= 0.024) {
      subjectType = 'human';
      subjectDetail = 'Portrait';
      skinBox = computeTightBox(skinXs, skinYs, 0.05);
    }
  }

  subjectLumas.sort((a, b) => a - b);
  subjectLstars.sort((a, b) => a - b);
  bgLumas.sort((a, b) => a - b);
  skinLumas.sort((a, b) => a - b);
  skinLstars.sort((a, b) => a - b);
  skinBstars.sort((a, b) => a - b);

  const subjectLuma = Math.max(0.01, subjectLumas.length >= 16 ? percentileSorted(subjectLumas, 0.5) : globalP50);
  const bgLuma = bgLumas.length >= 24 ? percentileSorted(bgLumas, 0.5) : upperAvgL;
  const skinCov = skinLstars.length / n;
  const hasReliableSkin =
    skinLstars.length >= 18 && (meterEngine === 'ai' ? skinCov >= 0.002 : skinCov >= 0.024);

  // Measure actual human skin tone using CIE L*a*b* + ITA°
  let skinTone: SkinToneAnalysis | null = null;
  let skinMeasuredL = 0;
  let skinMeasuredY = 0;

  if (hasReliableSkin) {
    skinMeasuredL = percentileSorted(skinLstars, 0.5);
    const skinMedianB = percentileSorted(skinBstars, 0.5);
    skinMeasuredY = Math.max(0.008, percentileSorted(skinLumas, 0.5));

    // When a portrait is severely backlit (background much brighter than subject),
    // the camera's auto-exposure may have pulled ALL skin tones downward into shadow.
    // Slightly offset ITA° classification upward so underexposed light skin is not
    // mistaken for deep dark skin, while still honoring true deep skin tones in even light.
    const severeBacklight =
      (upperBrightFrac > 0.25 && upperAvgL > skinMeasuredY * 2.8) ||
      (bgLuma > skinMeasuredY * 3.0 && globalP90L > 72);
    const ambientCorrection = severeBacklight ? clamp((bgLuma - skinMeasuredY) * 18, 0, 14) : 0;

    const itaDeg = computeItaDeg(skinMeasuredL, skinMedianB);
    const classificationIta = computeItaDeg(
      Math.min(88, skinMeasuredL + ambientCorrection),
      skinMedianB,
    );
    const band = classifySkinTone(classificationIta);

    // Choose a respectful target L* inside this tone's natural band (never pushing deep skin to middle gray!)
    const targetL = clamp(
      band.targetL + (globalP50L > 68 ? 2 : globalP50L < 28 ? -2 : 0),
      band.minL,
      band.maxL,
    );

    skinTone = {
      category: band.category,
      label: band.label,
      itaDeg: Math.round(itaDeg),
      measuredL: Math.round(skinMeasuredL),
      targetL: Math.round(targetL),
      coverage: Number((skinCov * 100).toFixed(1)),
    };
  }

  // ============================================================================
  // Scene Classification & Intelligent Subject-Aware Exposure Targets
  // ============================================================================
  const isNight = globalP50 < 0.12 && subjectLuma < 0.15;
  const isHighKey = globalP50 > 0.5 && globalP05 > 0.18 && !hasReliableSkin;
  const isLowKey = globalP50 < 0.1 && globalP95 < 0.45 && lampCount === 0;
  const isBacklit =
    (upperBrightFrac > 0.24 && upperAvgL > subjectLuma * 2.4 && subjectLuma < 0.22) ||
    (bgLuma > subjectLuma * 2.7 && subjectLuma < 0.22 && meterEngine === 'ai');

  let scene: SceneKind = 'balanced';
  let sceneLabel = 'Balanced';
  let targetLuma = 0.18;
  let meterLuma = subjectLuma;
  let shadowLift = 0.08;
  let highlightRecovery = 0.1;
  let explanation = 'Subject-weighted exposure metering';

  if (skinTone && (subjectType === 'human' || meterEngine === 'local')) {
    scene = 'portrait';
    sceneLabel = isBacklit ? 'Backlit Portrait' : `${skinTone.label} Skin`;
    targetLuma = lstarToLinearY(skinTone.targetL);
    meterLuma = Math.max(0.01, skinMeasuredY);
    const lDelta = skinTone.targetL - skinMeasuredL;
    shadowLift = isBacklit
      ? 0.34
      : skinTone.category === 'deep' || skinTone.category === 'dark'
        ? lDelta > 4
          ? 0.26
          : 0.16
        : 0.12;
    highlightRecovery = isBacklit
      ? 0.42
      : skinTone.category === 'light' || skinTone.category === 'very-light'
        ? 0.26
        : 0.16;
    explanation =
      meterEngine === 'ai'
        ? `${skinTone.label} skin tone (ITA ${skinTone.itaDeg}°) · L* ${skinTone.measuredL} → ${skinTone.targetL}`
        : `${skinTone.label} skin (ITA ${skinTone.itaDeg}°) · local tone target`;
  } else if (subjectType === 'human') {
    scene = 'portrait';
    sceneLabel = isBacklit ? 'Backlit Person' : 'Person';
    // Clothing/full-body fallback when no skin is visible (e.g. silhouette or jacket from behind)
    targetLuma = isBacklit ? 0.21 : isNight ? Math.min(0.14, subjectLuma * 1.25) : 0.19;
    shadowLift = isBacklit ? 0.34 : 0.16;
    highlightRecovery = isBacklit ? 0.4 : 0.18;
    explanation = isBacklit
      ? 'Lifted detected person against bright background'
      : 'Exposed for detected person silhouette';
  } else if (subjectType === 'animal') {
    scene = 'animal';
    sceneLabel = subjectDetail || 'Animal';
    // Protect light fur/feathers and lift dark fur gently without washing out texture
    const subjL = subjectLstars.length >= 16 ? percentileSorted(subjectLstars, 0.5) : 48;
    const isDarkFur = subjL < 34;
    const isBrightFur = subjL > 68;
    targetLuma = isDarkFur
      ? lstarToLinearY(40)
      : isBrightFur
        ? lstarToLinearY(69)
        : lstarToLinearY(52);
    shadowLift = isDarkFur ? 0.28 : 0.16;
    highlightRecovery = isBrightFur ? 0.32 : isBacklit ? 0.38 : 0.18;
    explanation = isDarkFur
      ? `Protected dark ${subjectDetail.toLowerCase()} coat detail`
      : isBrightFur
        ? `Protected bright ${subjectDetail.toLowerCase()} highlights`
        : `Exposed for detected ${subjectDetail.toLowerCase()}`;
  } else if (subjectType === 'object') {
    scene = 'object';
    sceneLabel = subjectDetail || 'Subject';
    targetLuma = isBacklit ? 0.22 : 0.19;
    shadowLift = isBacklit ? 0.3 : 0.14;
    highlightRecovery = isBacklit ? 0.38 : 0.2;
    explanation = `Metered on detected ${subjectDetail.toLowerCase()}`;
  } else if (isBacklit) {
    scene = 'backlit';
    sceneLabel = 'Backlit';
    targetLuma = 0.21;
    shadowLift = 0.34;
    highlightRecovery = 0.44;
    explanation = 'Protected bright background · lifted subject shadows';
  } else if (isNight && (lampCount > 0 || globalP98 > 0.55)) {
    scene = 'night_lights';
    sceneLabel = lampCount > 0 ? 'Night + Lamps' : 'Night Scene';
    targetLuma = clamp(subjectLuma * 1.15, 0.06, 0.12);
    shadowLift = 0.16;
    highlightRecovery = 0.28;
    explanation =
      lampCount > 0
        ? `Ignored ${lampCount} bright lamp${lampCount > 1 ? 's' : ''} · preserved night mood`
        : 'Preserved night contrast without over-brightening';
  } else if (isLowKey) {
    scene = 'low_key';
    sceneLabel = 'Low Key';
    targetLuma = clamp(subjectLuma * 1.12, 0.065, 0.13);
    shadowLift = 0.12;
    highlightRecovery = 0.16;
    explanation = 'Preserved intentional low-key shadows';
  } else if (isHighKey) {
    scene = 'high_key';
    sceneLabel = 'High Key';
    targetLuma = clamp(subjectLuma * 0.96, 0.28, 0.44);
    shadowLift = 0.04;
    highlightRecovery = 0.22;
    explanation = 'Preserved airy high-key brightness';
  } else if (sunCount > 0) {
    scene = 'bright_sun';
    sceneLabel = 'Sun / Glare';
    targetLuma = 0.19;
    shadowLift = 0.22;
    highlightRecovery = 0.38;
    explanation = `Excluded ${sunCount === 1 ? 'sun / glare' : `${sunCount} bright sources`} from metering`;
  } else if (skyAreaFrac >= 0.12) {
    scene = 'landscape';
    sceneLabel = 'Landscape';
    targetLuma = 0.18;
    shadowLift = 0.16;
    highlightRecovery = 0.3;
    explanation = 'Excluded bright sky · metered foreground';
  } else if (lampCount > 0) {
    scene = 'bright_sun';
    sceneLabel = 'Mixed Lights';
    targetLuma = 0.18;
    shadowLift = 0.18;
    highlightRecovery = 0.26;
    explanation = `Ignored ${lampCount} lamp${lampCount > 1 ? 's' : ''} · metered subject`;
  }

  // Solve EV from metered subject vs calibrated target luminance
  const rawEv = Math.log2(Math.max(0.015, targetLuma) / Math.max(0.01, meterLuma));
  const evBlend = skinTone ? 0.78 : isNight || isLowKey ? 0.52 : 0.72;
  let ev = rawEv * evBlend;

  // Soft highlight safety margin (stricter on very light skin so cheeks/forehead never clip)
  const nonLightP95 = Math.max(0.12, globalP95 * (ignoredLightPixels / n > 0.04 ? 0.78 : 1));
  const highlightHeadroom = skinTone?.category === 'very-light' ? 0.88 : 0.94;
  const maxSafeEv = Math.log2(highlightHeadroom / nonLightP95);

  const evCeiling = isBacklit
    ? 1.45
    : skinTone && (skinTone.category === 'deep' || skinTone.category === 'dark')
      ? 1.15
      : isNight || isLowKey
        ? 0.85
        : 1.25;
  const evFloor = isNight || isLowKey
    ? -0.45
    : skinTone && (skinTone.category === 'deep' || skinTone.category === 'dark')
      ? -0.65
      : -1.0;

  ev = clamp(Math.min(ev, maxSafeEv + (isBacklit ? 0.45 : 0.28)), evFloor, evCeiling);

  // Fine-tune shadow/highlight protection based on predicted post-EV bounds
  if (globalP05 < 0.015) shadowLift = Math.min(0.42, shadowLift + 0.08);
  if (globalP98 * Math.pow(2, ev) > 0.88) {
    highlightRecovery = Math.min(0.5, highlightRecovery + 0.12);
  }

  // Skin-safe neutral-patch White Balance: explicitly EXCLUDES skin pixels, sun, lamps, and sky
  // so rich warm/golden/olive skin undertones are never neutralized to gray!
  let sumWbR = 0;
  let sumWbG = 0;
  let sumWbB = 0;
  let wbWeightSum = 0;
  for (let i = 0; i < n; i++) {
    if (lightMask[i]) continue;
    if (skinTone && skinProb[i] > 0.35) continue;
    if (aiMasks?.faceSkinMask && aiMasks.faceSkinMask[i] > 0.3) continue;
    if (aiMasks?.bodySkinMask && aiMasks.bodySkinMask[i] > 0.3) continue;

    const r = linR[i];
    const g = linG[i];
    const b = linB[i];
    const l = luma[i];
    if (l > 0.04 && l < 0.82) {
      const maxC = Math.max(r, g, b);
      const minC = Math.min(r, g, b);
      const chroma = maxC > 0 ? (maxC - minC) / maxC : 0;
      const wgt = 1 / (1 + chroma * 7.5);
      sumWbR += r * wgt;
      sumWbG += g * wgt;
      sumWbB += b * wgt;
      wbWeightSum += wgt;
    }
  }

  let wbGain: [number, number, number] = [1, 1, 1];
  if (wbWeightSum > 14) {
    const avgR = sumWbR / wbWeightSum;
    const avgG = sumWbG / wbWeightSum;
    const avgB = sumWbB / wbWeightSum;
    const avgL = (avgR + avgG + avgB) / 3;
    const rawR = clamp(avgL / Math.max(0.005, avgR), 0.78, 1.26);
    const rawG = clamp(avgL / Math.max(0.005, avgG), 0.88, 1.12);
    const rawB = clamp(avgL / Math.max(0.005, avgB), 0.78, 1.26);
    // Keep WB even gentler on portraits, night scenes, and warm sunlit shots
    const wbStrength = skinTone ? 0.24 : isNight ? 0.22 : sunCount > 0 ? 0.26 : 0.4;
    wbGain = [
      1 + (rawR - 1) * wbStrength,
      1 + (rawG - 1) * wbStrength,
      1 + (rawB - 1) * wbStrength,
    ];
  }

  return {
    autoBase: {
      ev: Number(ev.toFixed(2)),
      wbGain,
      warmth: 0,
      shadowLift: Number(shadowLift.toFixed(2)),
      highlightRecovery: Number(highlightRecovery.toFixed(2)),
    },
    sceneAnalysis: {
      scene,
      sceneLabel,
      explanation,
      subjectBox,
      skinBox,
      lightSources: visibleLightSources,
      subjectLuma: Number(subjectLuma.toFixed(3)),
      targetLuma: Number(targetLuma.toFixed(3)),
      ignoredLightPercent: Math.round((ignoredLightPixels / n) * 100),
      subjectType,
      subjectDetail: subjectDetail || undefined,
      skinTone,
      meterEngine,
    },
  };
}

/**
 * Synchronous baseline subject & skin-tone metering used immediately during photo import.
 * Never blocks ingest and handles deep-to-very-light skin tones accurately via CIE L*a*b* + ITA°.
 */
export function analyzeSceneAndExposure(canvas: HTMLCanvasElement): SceneMeterResult {
  return solveExposure(canvas, null);
}

/**
 * Asynchronous AI refinement using MediaPipe human multiclass segmentation (face skin,
 * body skin, person, background) and DeepLab v3 (animals & foreground objects).
 * Returns null if no AI model is available or no distinct subject was detected.
 */
export async function analyzeSceneWithAi(
  canvas: HTMLCanvasElement,
): Promise<SceneMeterResult | null> {
  if (canvas.width < 16 || canvas.height < 16) return null;
  const masks = await detectSubjectAndSkinMasks(canvas, 160);
  if (!masks) return null;
  return solveExposure(canvas, masks);
}
