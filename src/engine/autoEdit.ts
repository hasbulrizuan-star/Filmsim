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

interface LabColor {
  L: number;
  a: number;
  b: number;
}

function linearRgbToLab(r: number, g: number, b: number): LabColor {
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

function rgbToHueSat(r: number, g: number, b: number): { hue: number; sat: number; val: number } {
  const maxC = Math.max(r, g, b);
  const minC = Math.min(r, g, b);
  const delta = maxC - minC;
  const sat = maxC > 0.004 ? delta / maxC : 0;
  let hue = 0;
  if (delta > 1e-5) {
    if (maxC === r) {
      hue = ((g - b) / delta) % 6;
    } else if (maxC === g) {
      hue = (b - r) / delta + 2;
    } else {
      hue = (r - g) / delta + 4;
    }
    hue *= 60;
    if (hue < 0) hue += 360;
  }
  return { hue, sat, val: maxC };
}

function isLikelySkinTone(
  lab: LabColor,
  r8: number,
  g8: number,
  b8: number,
): boolean {
  if (lab.L < 12 || lab.L > 93 || lab.a < 2.0 || lab.b < 3.0) return false;
  const hue = Math.atan2(lab.b, lab.a) * (180 / Math.PI);
  const chroma = Math.hypot(lab.a, lab.b);
  return (
    hue >= 24 &&
    hue <= 76 &&
    chroma >= 4.5 &&
    chroma <= 54 &&
    r8 >= g8 - 3 &&
    g8 >= b8 - 8 &&
    r8 - b8 >= 8
  );
}

function medianOf(arr: number[], fallback: number): number {
  if (arr.length === 0) return fallback;
  const s = arr.slice().sort((a, b) => a - b);
  return s[Math.floor(s.length * 0.5)];
}

export interface AutoEditResult {
  patch: Partial<Adjustments>;
  summary: string;
}

/**
 * Color- and salient-object-aware 1-click Auto Exposure & Balance analyzer.
 * Runs 100% locally in milliseconds per image (ideal for single & batch edits):
 *  - Isolates foreground objects via 16x16 edge + CIE Delta-E background-contrast saliency
 *    (plus detected scene subject boxes when available).
 *  - Recognizes sky, foliage/grass, snow/high-key backdrops, warm golden/sunset scenes,
 *    vivid colored subjects, and human skin tones calibrated by Individual Typology Angle (ITA°).
 *  - Ignores dead-clipped highlights (sun/windows/blown white sky) and protects blue skies
 *    & light skin from clipping while keeping deep skin, foliage, and night shadows rich.
 */
export function computeAutoEdit(
  canvas: HTMLCanvasElement,
  autoBase: AutoBase,
  autoBaseEnabled: boolean,
  scene: SceneAnalysis,
): AutoEditResult {
  const sampleEdge = 160;
  const scale = Math.min(1, sampleEdge / Math.max(canvas.width || 1, canvas.height || 1));
  const w = Math.max(16, Math.round((canvas.width || 16) * scale));
  const h = Math.max(16, Math.round((canvas.height || 16) * scale));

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
  const lSrgbArr = new Float32Array(n);
  const labLArr = new Float32Array(n);
  const labAArr = new Float32Array(n);
  const labBArr = new Float32Array(n);
  // Per-pixel flags: bit 0=skin, bit 1=sky, bit 2=foliage, bit 3=deadClip, bit 4=brightWhiteBg, bit 5=warmGolden
  const flags = new Uint8Array(n);

  const hist = new Uint32Array(256);
  const skinLumas: number[] = [];
  const skinITAs: number[] = [];
  const skyLumas: number[] = [];
  const vividLumas: number[] = [];

  let sumSat = 0;
  let wbR = 0;
  let wbG = 0;
  let wbB = 0;
  let wbW = 0;

  let skinPixels = 0;
  let skyPixels = 0;
  let foliagePixels = 0;
  let warmGoldenPixels = 0;
  let brightWhitePixels = 0;
  let vividColorPixels = 0;
  let deadClippedCount = 0;

  const subjectBoxes = scene.subjects?.map((s) => s.box) ?? (scene.subjectBox ? [scene.subjectBox] : []);
  const lights = scene.lightSources ?? [];

  for (let y = 0; y < h; y++) {
    const ny = (y + 0.5) / h;
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const nx = (x + 0.5) / w;
      const i = row + x;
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
      const lSrgb = linearToSrgb(lLin);
      lSrgbArr[i] = lSrgb;
      hist[Math.min(255, Math.max(0, Math.round(lSrgb * 255)))]++;

      const labRaw = linearRgbToLab(rRaw, gRaw, bRaw);
      const lab = linearRgbToLab(Math.min(1.5, r), Math.min(1.5, g), Math.min(1.5, b));
      labLArr[i] = lab.L;
      labAArr[i] = lab.a;
      labBArr[i] = lab.b;

      const { hue, sat } = rgbToHueSat(
        clamp(r, 0, 1.5),
        clamp(g, 0, 1.5),
        clamp(b, 0, 1.5),
      );
      sumSat += sat;

      let f = 0;
      const inLight = lights.some((l) => (nx - l.x) ** 2 + (ny - l.y) ** 2 <= l.r * l.r);
      const isDeadClipped =
        inLight || (r8 >= 249 && g8 >= 249 && b8 >= 249) || lSrgb >= 0.965;
      if (isDeadClipped) {
        f |= 8;
        deadClippedCount++;
      }

      const skinLike = !isDeadClipped && isLikelySkinTone(labRaw, r8, g8, b8);
      if (skinLike && lSrgb > 0.1 && lSrgb < 0.92) {
        f |= 1;
        skinPixels++;
        skinLumas.push(lSrgb);
        const ita = Math.atan2(labRaw.L - 50, Math.max(0.5, labRaw.b)) * (180 / Math.PI);
        skinITAs.push(ita);
      }

      // Sky detection: blue/cyan upper region OR bright low-sat overcast upper sky
      const isBlueSky =
        ny < 0.64 && hue >= 182 && hue <= 258 && sat >= 0.13 && lSrgb >= 0.24;
      const isOvercastSky =
        ny < 0.44 && sat <= 0.11 && lSrgb >= 0.68;
      if ((isBlueSky || isOvercastSky) && !skinLike) {
        f |= 2;
        skyPixels++;
        if (!isDeadClipped) skyLumas.push(lSrgb);
      }

      // Foliage / grass / vegetation detection
      const isFoliage =
        hue >= 66 && hue <= 168 && sat >= 0.15 && lSrgb >= 0.06 && lSrgb <= 0.8 && !skinLike;
      if (isFoliage) {
        f |= 4;
        foliagePixels++;
      }

      // Bright white wall / snow / high-key backdrop
      const isBrightWhite = sat <= 0.1 && lSrgb >= 0.72 && !isDeadClipped;
      if (isBrightWhite) {
        f |= 16;
        brightWhitePixels++;
      }

      // Warm golden hour / sunset / amber food glow
      const isWarmGolden =
        hue >= 10 && hue <= 54 && sat >= 0.3 && lSrgb >= 0.18 && lSrgb <= 0.92;
      if (isWarmGolden && !skinLike) {
        f |= 32;
        warmGoldenPixels++;
      }

      if (sat >= 0.42 && lSrgb >= 0.08 && lSrgb <= 0.88 && (f & 2) === 0) {
        vividColorPixels++;
        vividLumas.push(lSrgb);
      }

      flags[i] = f;

      // Exclude skin, sky, warm golden light, and clipped whites from neutral WB grey-world anchor
      if (lLin > 0.04 && lLin < 0.85 && !skinLike && (f & 2) === 0 && !isDeadClipped) {
        const weight = 1 / (1 + sat * 7.5);
        wbR += r * weight;
        wbG += g * weight;
        wbB += b * weight;
        wbW += weight;
      }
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
  const skyPct = (skyPixels / n) * 100;
  const foliagePct = (foliagePixels / n) * 100;
  const warmPct = (warmGoldenPixels / n) * 100;
  const whiteBgPct = (brightWhitePixels / n) * 100;
  const vividPct = (vividColorPixels / n) * 100;
  const deadClippedPct = (deadClippedCount / n) * 100;
  const hasUnrecoverableBlown = deadClippedPct >= 1.5 || lights.length > 0;

  // --- 16x16 Grid Salient Object & Background Separation ---
  const G = 16;
  const cellCount = G * G;
  const cellL = new Float32Array(cellCount);
  const cellA = new Float32Array(cellCount);
  const cellB = new Float32Array(cellCount);
  const cellEdge = new Float32Array(cellCount);
  const cellSkinFrac = new Float32Array(cellCount);
  const cellSkyFrac = new Float32Array(cellCount);
  const cellWhiteFrac = new Float32Array(cellCount);
  const cellSrgb = new Float32Array(cellCount);
  const cellN = new Uint16Array(cellCount);

  for (let y = 0; y < h; y++) {
    const gy = Math.min(G - 1, Math.floor((y * G) / h));
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const gx = Math.min(G - 1, Math.floor((x * G) / w));
      const ci = gy * G + gx;
      const i = row + x;
      const f = flags[i];
      if ((f & 8) !== 0) continue; // skip dead-clipped highlights
      cellL[ci] += labLArr[i];
      cellA[ci] += labAArr[i];
      cellB[ci] += labBArr[i];
      cellSrgb[ci] += lSrgbArr[i];
      if ((f & 1) !== 0) cellSkinFrac[ci] += 1;
      if ((f & 2) !== 0) cellSkyFrac[ci] += 1;
      if ((f & 16) !== 0) cellWhiteFrac[ci] += 1;
      if (x + 1 < w && y + 1 < h) {
        const dRight = Math.abs(lSrgbArr[i + 1] - lSrgbArr[i]);
        const dDown = Math.abs(lSrgbArr[i + w] - lSrgbArr[i]);
        const dChroma =
          Math.abs(labAArr[i + 1] - labAArr[i]) * 0.012 +
          Math.abs(labBArr[i + w] - labBArr[i]) * 0.012;
        cellEdge[ci] += dRight + dDown + dChroma;
      }
      cellN[ci]++;
    }
  }

  const borderL: number[] = [];
  const borderA: number[] = [];
  const borderB: number[] = [];
  for (let gy = 0; gy < G; gy++) {
    for (let gx = 0; gx < G; gx++) {
      const ci = gy * G + gx;
      const cnt = cellN[ci];
      if (cnt === 0) continue;
      cellL[ci] /= cnt;
      cellA[ci] /= cnt;
      cellB[ci] /= cnt;
      cellSrgb[ci] /= cnt;
      cellEdge[ci] /= cnt;
      cellSkinFrac[ci] /= cnt;
      cellSkyFrac[ci] /= cnt;
      cellWhiteFrac[ci] /= cnt;
      if (gx === 0 || gx === G - 1 || gy === 0 || gy === G - 1) {
        borderL.push(cellL[ci]);
        borderA.push(cellA[ci]);
        borderB.push(cellB[ci]);
      }
    }
  }

  const bgLabL = medianOf(borderL, 50);
  const bgLabA = medianOf(borderA, 0);
  const bgLabB = medianOf(borderB, 0);

  const cellSaliency = new Float32Array(cellCount);
  const salSamples: number[] = [];
  for (let gy = 0; gy < G; gy++) {
    const ny = (gy + 0.5) / G;
    for (let gx = 0; gx < G; gx++) {
      const nx = (gx + 0.5) / G;
      const ci = gy * G + gx;
      if (cellN[ci] < 4) continue;
      const dE = Math.hypot(
        (cellL[ci] - bgLabL) * 0.85,
        (cellA[ci] - bgLabA) * 1.4,
        (cellB[ci] - bgLabB) * 1.4,
      );
      const colorContrast = clamp(dE / 42, 0, 1.5);
      const edgeScore = clamp(cellEdge[ci] * 9.5, 0, 1.6);
      const dist = Math.hypot((nx - 0.5) * 1.1, (ny - 0.52) * 1.0);
      const centerPrior = Math.exp(-(dist * dist) / 0.38);
      const skinBoost = cellSkinFrac[ci] * 1.1;
      const skyPenalty = cellSkyFrac[ci] * 0.85;
      const flatWhitePenalty = cellWhiteFrac[ci] > 0.65 && edgeScore < 0.25 ? 0.55 : 0;

      const score = Math.max(
        0,
        (edgeScore * 0.48 + colorContrast * 0.42 + skinBoost * 0.38) * (0.45 + 0.55 * centerPrior) -
          skyPenalty -
          flatWhitePenalty,
      );
      cellSaliency[ci] = score;
      salSamples.push(score);
    }
  }

  salSamples.sort((a, b) => a - b);
  const salThresh =
    salSamples.length >= 24 ? salSamples[Math.floor(salSamples.length * 0.72)] : 0.2;

  // Gather salient object pixels & low-saliency background pixels
  const explicitObjLumas: number[] = [];
  const salientObjLumas: number[] = [];
  const bgLumas: number[] = [];
  let salWeightSum = 0;
  let salLumaWeighted = 0;
  let salCount = 0;

  for (let gy = 0; gy < G; gy++) {
    for (let gx = 0; gx < G; gx++) {
      const ci = gy * G + gx;
      if (cellN[ci] < 4) continue;
      if (cellSaliency[ci] >= salThresh && cellSkyFrac[ci] < 0.55 && salThresh > 0.08) {
        salCount++;
        const wgt = cellSaliency[ci];
        salLumaWeighted += cellSrgb[ci] * wgt;
        salWeightSum += wgt;
      } else {
        bgLumas.push(cellSrgb[ci]);
      }
    }
  }

  for (let y = 0; y < h; y++) {
    const ny = (y + 0.5) / h;
    const gy = Math.min(G - 1, Math.floor((y * G) / h));
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const nx = (x + 0.5) / w;
      const gx = Math.min(G - 1, Math.floor((x * G) / w));
      const i = row + x;
      const f = flags[i];
      if ((f & 8) !== 0) continue; // skip dead-clipped highlights
      const lSrgb = lSrgbArr[i];
      const inExplicit =
        subjectBoxes.length > 0 &&
        subjectBoxes.some((bx) => nx >= bx.x && nx <= bx.x + bx.w && ny >= bx.y && ny <= bx.y + bx.h);
      if (inExplicit) {
        explicitObjLumas.push(lSrgb);
      } else {
        const ci = gy * G + gx;
        if (cellN[ci] >= 4 && cellSaliency[ci] >= salThresh && cellSkyFrac[ci] < 0.55 && (f & 2) === 0) {
          salientObjLumas.push(lSrgb);
        }
      }
    }
  }

  explicitObjLumas.sort((a, b) => a - b);
  salientObjLumas.sort((a, b) => a - b);
  bgLumas.sort((a, b) => a - b);
  skinLumas.sort((a, b) => a - b);
  skinITAs.sort((a, b) => a - b);
  skyLumas.sort((a, b) => a - b);
  vividLumas.sort((a, b) => a - b);

  const pickPct = (arr: number[], p: number, fallback: number) =>
    arr.length >= 16 ? arr[Math.floor(arr.length * p)] : fallback;

  const salMedian = pickPct(salientObjLumas, 0.5, salWeightSum > 0 ? salLumaWeighted / salWeightSum : p50);
  const bgMedian = pickPct(bgLumas, 0.5, p50);
  const skyP85 = pickPct(skyLumas, 0.85, p95);
  const skinMedian = pickPct(skinLumas, 0.5, p50);
  const skinITA = skinITAs.length >= 24 ? skinITAs[Math.floor(skinITAs.length * 0.5)] : 32;

  // Classify dominant color & scene attributes
  const hasPortrait =
    scene.scene === 'portrait' ||
    scene.subjectType === 'human' ||
    Boolean(scene.skinTone) ||
    (skinPct >= 3.2 && skinLumas.length >= 28);
  const hasBlueSky = skyPct >= 10 && skyLumas.length >= 40;
  const hasFoliage = foliagePct >= 18;
  const isSnowOrHighKey = scene.scene === 'high_key' || (whiteBgPct >= 28 && p50 >= 0.54 && !hasPortrait);
  const isWarmScene = warmPct >= 16 && !hasPortrait;
  const isVividObject = vividPct >= 18 && !hasPortrait && !hasFoliage && !hasBlueSky;
  const isNight =
    scene.scene === 'night_lights' ||
    scene.scene === 'low_key' ||
    (p50 < 0.23 && p95 < 0.68 && whiteBgPct < 10);
  const isBacklit =
    scene.scene === 'backlit' ||
    scene.sceneLabel.toLowerCase().includes('backlit') ||
    (salCount >= 6 && bgMedian > salMedian + 0.16 && salMedian < 0.43 && (hasBlueSky || whiteBgPct >= 8 || p95 > 0.78));

  // Skin-tone aware target luminance using ITA° (Individual Typology Angle)
  const skinTargetSrgb = hasPortrait
    ? skinITA > 41
      ? 0.63 // light / very light skin: bright & crisp without blowing highlights
      : skinITA > 10
        ? 0.56 // medium / olive / tan skin: natural luminous glow
        : 0.48 // deep / dark skin: rich melanin depth, never washed grey
    : 0.55;

  // Object- & color-aware metered luminance + target luminance
  let meteredSubjectSrgb = salMedian;
  let targetMid = 0.5;
  let meterSourceTag = 'object';

  if (explicitObjLumas.length >= 24) {
    meteredSubjectSrgb = pickPct(explicitObjLumas, 0.5, salMedian);
    targetMid = hasPortrait ? skinTargetSrgb : isBacklit ? 0.52 : 0.5;
    meterSourceTag = 'subject';
  } else if (hasPortrait && skinLumas.length >= 28) {
    // Anchor heavily on detected skin pixels so background color/sky never fools portrait exposure
    meteredSubjectSrgb = skinMedian * 0.72 + salMedian * 0.28;
    targetMid = skinTargetSrgb;
    meterSourceTag = skinITA > 41 ? 'light skin' : skinITA > 10 ? 'skin' : 'deep skin';
  } else if (isSnowOrHighKey) {
    // Keep snow, clouds, and white studio backdrops cleanly bright white instead of muddy grey
    meteredSubjectSrgb = p50 * 0.55 + salMedian * 0.45;
    targetMid = clamp(Math.max(0.62, p50 * 0.98), 0.6, 0.74);
    meterSourceTag = 'high-key';
  } else if (isNight) {
    meteredSubjectSrgb = salCount >= 6 ? salMedian * 0.65 + p50 * 0.35 : p50;
    targetMid = isBacklit ? 0.38 : 0.32;
    meterSourceTag = 'night';
  } else if (hasFoliage && !isBacklit) {
    // Foliage belongs slightly below middle grey so greens stay deep, lush, and natural
    meteredSubjectSrgb = salMedian * 0.6 + p50 * 0.4;
    targetMid = 0.46;
    meterSourceTag = 'foliage';
  } else if (isWarmScene && !isBacklit) {
    meteredSubjectSrgb = salMedian * 0.7 + p50 * 0.3;
    targetMid = 0.48;
    meterSourceTag = 'warm scene';
  } else if (isVividObject) {
    const vividMed = pickPct(vividLumas, 0.5, salMedian);
    meteredSubjectSrgb = salMedian * 0.6 + vividMed * 0.4;
    targetMid = 0.5;
    meterSourceTag = 'color object';
  } else if (hasBlueSky && salCount >= 4) {
    // Expose for the non-sky object instead of letting bright sky drag foreground dark
    meteredSubjectSrgb = salMedian;
    targetMid = isBacklit ? 0.52 : 0.49;
    meterSourceTag = 'sky + object';
  } else {
    meteredSubjectSrgb = salCount >= 4 ? salMedian * 0.72 + p50 * 0.28 : p50;
    targetMid = isBacklit ? 0.52 : 0.5;
  }

  const dynRange = p95 - p05;
  const rawEv = Math.log2(
    Math.max(0.02, srgbToLinear(targetMid)) / Math.max(0.015, srgbToLinear(meteredSubjectSrgb)),
  );
  // Protect bright skies and light skin, but DO NOT let dead-clipped windows/sun drag exposure down
  const protectP = hasBlueSky ? Math.max(skyP85, p95) : p98Safe(p95, p99);
  const maxSafeEv = hasUnrecoverableBlown
    ? 1.5
    : Math.log2((hasBlueSky ? 0.93 : 0.96) / Math.max(0.18, srgbToLinear(protectP)));
  const evBlend = isNight ? 0.5 : hasPortrait ? 0.78 : isBacklit ? 0.76 : 0.72;
  const evFloor = isNight ? -0.35 : -1.0;
  const evCeiling = isNight ? 0.95 : isSnowOrHighKey ? 1.1 : 1.65;
  const exposure = Number(
    clamp(Math.min(rawEv * evBlend, maxSafeEv + (isBacklit || hasUnrecoverableBlown ? 0.34 : 0.22)), evFloor, evCeiling).toFixed(2),
  );

  const expGain = Math.pow(2, exposure);
  const estP99 = Math.min(1.5, srgbToLinear(p99) * expGain);
  const estP95 = Math.min(1.3, srgbToLinear(p95) * expGain);
  const estP05 = Math.max(0, srgbToLinear(p05) * expGain);

  // 2. Highlights & Shadows: protect blue sky & skin edges, open backlit foreground objects
  let highlights = 0;
  if (hasUnrecoverableBlown) {
    highlights = isBacklit ? -46 : -34;
  } else if (hasBlueSky && skyP85 * Math.pow(2, exposure * 0.5) > 0.68) {
    highlights = -clamp(Math.round((estP99 - 0.55) * 76), 18, 56);
  } else if (estP99 > 0.78) {
    highlights = -clamp(Math.round((estP99 - 0.6) * 76), 14, 60);
  } else if (estP95 < 0.52 && !isNight) {
    highlights = clamp(Math.round((0.58 - estP95) * 34), 4, 16);
  }

  let shadows = 0;
  if (p25 < 0.3 || isBacklit || (hasUnrecoverableBlown && meteredSubjectSrgb < 0.5)) {
    shadows = clamp(
      Math.round((0.35 - Math.min(p25, meteredSubjectSrgb)) * 88 + (isBacklit ? 14 : 0)),
      8,
      hasPortrait ? 36 : 42,
    );
  } else if (p05 > 0.16 && !isNight && !isSnowOrHighKey) {
    shadows = -clamp(Math.round((p05 - 0.12) * 50), 2, 12);
  }
  if (isNight) {
    shadows = clamp(Math.round(shadows * 0.6), 0, 24);
  }

  // 3. Whites & Blacks
  let whites = hasPortrait ? 8 : isSnowOrHighKey ? 16 : 12;
  if (hasUnrecoverableBlown) {
    whites = 4;
  } else if (hasBlueSky && estP99 > 0.92) {
    whites = 2;
  } else if (p99 < 0.94 && !isNight) {
    whites = clamp(Math.round((0.96 - p99) * 100 + 8), 8, hasPortrait ? 22 : 30);
  } else if (estP99 > 1.12) {
    whites = -4;
  } else if (isNight) {
    whites = 4;
  }

  let blacks = hasPortrait ? -4 : hasFoliage ? -8 : -6;
  if (p01 > 0.04) {
    blacks = -clamp(Math.round((p01 - 0.025) * 110 + 4), 4, hasPortrait ? 10 : 14);
  } else if (estP05 < 0.008 && !isNight) {
    blacks = clamp(Math.round((0.014 - estP05) * 650), 4, 12);
  }

  // 4. Contrast, Dehaze & Clarity
  let contrast = hasPortrait ? 2 : hasFoliage ? 6 : 4;
  if (dynRange < 0.56) {
    contrast = clamp(Math.round((0.64 - dynRange) * 28 + 2), 2, hasPortrait ? 6 : 10);
  } else if (dynRange > 0.8) {
    contrast = hasPortrait ? 0 : 2;
  }

  const dehaze =
    hasBlueSky && p05 > 0.08 && dynRange < 0.68
      ? clamp(Math.round((p05 - 0.06) * 85 + 4), 4, 16)
      : p05 > 0.1 && dynRange < 0.62
        ? clamp(Math.round((p05 - 0.08) * 90), 2, hasPortrait ? 8 : 14)
        : 0;
  const clarity = hasPortrait ? 2 : isNight ? 8 : clamp(Math.round((0.7 - dynRange) * 16 + 4), 4, 10);

  // 5. Color- & Skin-Safe White Balance (keeps warm sunsets, golden hour, and skin rich)
  let warmth = 0;
  let tint = 0;
  if (wbW > 14) {
    const solved = solveWhiteBalanceFromLinear(wbR / wbW, wbG / wbW, wbB / wbW);
    const wbStrength = isWarmScene ? 0.18 : hasPortrait ? 0.24 : isNight ? 0.22 : hasFoliage ? 0.36 : 0.42;
    warmth = clamp(Math.round(solved.warmth * wbStrength), -28, 28);
    tint = clamp(Math.round(solved.tint * Math.max(wbStrength, 0.3)), -26, 26);
    if (Math.abs(warmth) <= 2) warmth = 0;
    if (Math.abs(tint) <= 2) tint = 0;
  }

  // 6. Vibrance & Saturation: color-aware so vivid blues/greens/skin never clip or overcook
  let vibrance = hasPortrait ? 8 : hasFoliage || isVividObject ? 6 : 12;
  if (avgSat < 0.34) {
    vibrance = clamp(Math.round((0.38 - avgSat) * 68 + 4), 6, hasPortrait ? 14 : 22);
  } else if (avgSat > 0.54) {
    vibrance = -clamp(Math.round((avgSat - 0.5) * 32), 0, 12);
  }
  const saturation = hasPortrait
    ? avgSat > 0.56
      ? -4
      : 0
    : avgSat < 0.24
      ? 5
      : avgSat > 0.62
        ? -6
        : 0;
  const sharpen = hasPortrait ? 10 : hasFoliage ? 16 : 14;

  const tags: string[] = [meterSourceTag];
  if (hasBlueSky && !meterSourceTag.includes('sky')) tags.push('blue sky');
  if (isBacklit) tags.push('backlit');
  if (hasUnrecoverableBlown && !tags.includes('backlit')) tags.push('hdr recover');
  if (Math.abs(exposure) >= 0.05) tags.push(`${exposure > 0 ? '+' : ''}${exposure.toFixed(2)} EV`);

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
    summary: `Auto (${tags.slice(0, 3).join(' · ')})`,
  };
}

function p98Safe(p95: number, p99: number): number {
  return p95 * 0.45 + p99 * 0.55;
}
