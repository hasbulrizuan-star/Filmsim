import {
  AutoBase,
  DEFAULT_AUTO_BASE,
  LightSourceMark,
  SceneAnalysis,
  SceneKind,
  SubjectBox,
} from './types';

function srgbToLinear(c: number): number {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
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

function percentileFromSorted(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0.18;
  const idx = Math.max(0, Math.min(sorted.length - 1, Math.floor(sorted.length * p)));
  return sorted[idx];
}

export interface SceneMeterResult {
  autoBase: AutoBase;
  sceneAnalysis: SceneAnalysis;
}

const DEFAULT_SCENE: SceneAnalysis = {
  scene: 'balanced',
  sceneLabel: 'Balanced',
  explanation: 'Subject-weighted matrix metering',
  subjectBox: null,
  lightSources: [],
  subjectLuma: 0.18,
  targetLuma: 0.18,
  ignoredLightPercent: 0,
};

/**
 * 100% on-device multi-zone scene, subject, and bright light-source metering engine.
 * Detects sun, lamps/neon, bright skies, skin tones, focus/edge detail, and backlit silhouettes
 * so exposure targets the actual subject instead of blindly averaging middle gray.
 */
export function analyzeSceneAndExposure(canvas: HTMLCanvasElement): SceneMeterResult {
  if (canvas.width < 8 || canvas.height < 8) {
    return {
      autoBase: { ...DEFAULT_AUTO_BASE, wbGain: [1, 1, 1] },
      sceneAnalysis: DEFAULT_SCENE,
    };
  }

  const maxDim = 128;
  const scale = Math.min(1, maxDim / Math.max(canvas.width, canvas.height));
  const w = Math.max(16, Math.round(canvas.width * scale));
  const h = Math.max(16, Math.round(canvas.height * scale));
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

  const linR = new Float32Array(n);
  const linG = new Float32Array(n);
  const linB = new Float32Array(n);
  const luma = new Float32Array(n);
  const peak = new Float32Array(n);
  const skin = new Float32Array(n);
  const lumaSample: number[] = [];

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
    const l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    luma[i] = l;
    peak[i] = Math.max(l, r, g, b);
    skin[i] = skinLikelihood(r8, g8, b8);
    if ((i & 3) === 0) lumaSample.push(l);
  }
  lumaSample.sort((a, b) => a - b);

  const globalP05 = percentileFromSorted(lumaSample, 0.05);
  const globalP50 = percentileFromSorted(lumaSample, 0.5);
  const globalP95 = percentileFromSorted(lumaSample, 0.95);
  const globalP98 = percentileFromSorted(lumaSample, 0.98);

  // Sobel gradient magnitude (focus/detail energy separates sharp subjects from smooth sky/bokeh)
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

  // Border background color/luma reference for foreground saliency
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

  // Connected-component bright light source & sky detection
  const brightMask = new Uint8Array(n);
  const visited = new Uint8Array(n);
  const lightMask = new Uint8Array(n); // 1 = ignored sun/lamp/sky
  const brightThreshold = globalP50 < 0.14 ? 0.52 : 0.72;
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
        const nx = nb % w;
        if (Math.abs(nx - cx) > 1) continue;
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

    // Sample surrounding ring luminance to distinguish isolated sun/lamps from flat walls/clothing
    let ringSum = 0;
    let ringCount = 0;
    const pad = 4;
    const rx0 = Math.max(0, minX - pad);
    const rx1 = Math.min(w - 1, maxX + pad);
    const ry0 = Math.max(0, minY - pad);
    const ry1 = Math.min(h - 1, maxY + pad);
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
      contrastRatio >= 1.7
    ) {
      kind = 'sun';
      sunCount++;
    } else if (
      areaFrac <= 0.14 &&
      avgL >= 0.56 &&
      (globalP50 < 0.2 || contrastRatio >= 2.3)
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
        const r = Math.max(0.03, Math.min(0.22, Math.hypot(bw, bh) * 0.52));
        lightSources.push({ x: centroidX, y: centroidY, r, kind });
      }
    }
  }

  // Keep strongest/largest visible point sources (sun/lamps) capped at 6 markers
  lightSources.sort((a, b) => b.r - a.r);
  const visibleLightSources = lightSources.slice(0, 6);

  // Also detect upper bright sky luminance band for backlit & landscape detection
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

  // Compute Subject Confidence Map (skin + edge focus + foreground saliency + center prior)
  const saliency = new Float32Array(n);
  let totalSkinWeight = 0;
  let maxSaliency = 0.001;

  for (let y = 0; y < h; y++) {
    const ny = (y / (h - 1) - 0.52) / 0.36;
    for (let x = 0; x < w; x++) {
      const idx = y * w + x;
      if (lightMask[idx]) continue; // Exclude sun, lamps, and bright sky from subject!

      const nx = (x / (w - 1) - 0.5) / 0.38;
      const centerPrior = Math.exp(-(nx * nx + ny * ny) * 0.85);
      const edgeScore = Math.min(1, (grad[idx] / maxGrad) * 2.4);
      const skinScore = skin[idx];
      const fgDiff = Math.min(
        1,
        (Math.abs(linR[idx] - bgR) +
          Math.abs(linG[idx] - bgG) +
          Math.abs(linB[idx] - bgB)) *
          1.4 +
          Math.abs(luma[idx] - bgL) * 0.8,
      );

      // Weight skin highest when present, otherwise combine focus detail + foreground saliency + composition prior
      const score =
        skinScore * 1.4 +
        edgeScore * 0.55 +
        fgDiff * 0.45 +
        centerPrior * 0.42;

      saliency[idx] = score;
      if (score > maxSaliency) maxSaliency = score;
      if (skinScore > 0.45) totalSkinWeight += skinScore;
    }
  }

  const skinFrac = totalSkinWeight / n;

  // Select top salient pixels as the subject region & derive tight bounding box
  const salThreshold = maxSaliency * 0.58;
  const xs: number[] = [];
  const ys: number[] = [];
  const subjLumas: number[] = [];
  const skinLumas: number[] = [];
  let sumWbR = 0;
  let sumWbG = 0;
  let sumWbB = 0;
  let wbWeightSum = 0;

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = y * w + x;
      if (lightMask[idx]) continue;

      const r = linR[idx];
      const g = linG[idx];
      const b = linB[idx];
      const l = luma[idx];

      // Neutral-patch WB estimator (ignores sun/lamp/sky glare!)
      if (l > 0.035 && l < 0.82) {
        const maxC = Math.max(r, g, b);
        const minC = Math.min(r, g, b);
        const chroma = maxC > 0 ? (maxC - minC) / maxC : 0;
        const wgt = 1 / (1 + chroma * 7);
        sumWbR += r * wgt;
        sumWbG += g * wgt;
        sumWbB += b * wgt;
        wbWeightSum += wgt;
      }

      if (skin[idx] > 0.55) {
        skinLumas.push(l);
      }
      if (saliency[idx] >= salThreshold) {
        subjLumas.push(l);
        if ((xs.length + ys.length) < 4000) {
          xs.push(x / (w - 1));
          ys.push(y / (h - 1));
        }
      }
    }
  }

  subjLumas.sort((a, b) => a - b);
  skinLumas.sort((a, b) => a - b);
  xs.sort((a, b) => a - b);
  ys.sort((a, b) => a - b);

  let subjectBox: SubjectBox | null = null;
  if (xs.length >= 24) {
    const x0 = percentileFromSorted(xs, 0.1);
    const x1 = percentileFromSorted(xs, 0.9);
    const y0 = percentileFromSorted(ys, 0.1);
    const y1 = percentileFromSorted(ys, 0.9);
    if (x1 - x0 > 0.08 && y1 - y0 > 0.08) {
      subjectBox = {
        x: Math.max(0, x0),
        y: Math.max(0, y0),
        w: Math.min(1 - x0, Math.min(0.86, x1 - x0)),
        h: Math.min(1 - y0, Math.min(0.86, y1 - y0)),
      };
    }
  }

  const subjectLuma = Math.max(0.012, percentileFromSorted(subjLumas, 0.5));
  const skinLuma = skinLumas.length >= 20 ? percentileFromSorted(skinLumas, 0.5) : null;

  // Scene Classification
  const isNight = globalP50 < 0.13 && subjectLuma < 0.16;
  const isBacklit =
    upperBrightFrac > 0.25 &&
    upperAvgL > subjectLuma * 2.5 &&
    subjectLuma < 0.2;

  let scene: SceneKind = 'balanced';
  let sceneLabel = 'Balanced';
  let targetLuma = 0.18;
  let meterLuma = subjectLuma;
  let explanation = 'Subject-weighted matrix metering';
  let shadowLift = 0.08;
  let highlightRecovery = 0.1;

  if (skinFrac >= 0.03 && skinLuma !== null && !isNight) {
    scene = 'portrait';
    sceneLabel = isBacklit ? 'Backlit Portrait' : 'Portrait';
    targetLuma = 0.26; // Natural luminous skin tone (~Zone VI) rather than dark 0.18 gray
    meterLuma = Math.max(0.015, skinLuma * 0.7 + subjectLuma * 0.3);
    shadowLift = isBacklit ? 0.32 : 0.14;
    highlightRecovery = isBacklit ? 0.42 : 0.18;
    explanation = isBacklit
      ? 'Lifted skin subject against bright background'
      : 'Exposed for detected skin tones (Zone VI)';
  } else if (isBacklit) {
    scene = 'backlit';
    sceneLabel = 'Backlit';
    targetLuma = 0.2;
    shadowLift = 0.34;
    highlightRecovery = 0.44;
    explanation = `Protected sky highlights · lifted darker subject`;
  } else if (isNight && (lampCount > 0 || globalP98 > 0.55)) {
    scene = 'night_lights';
    sceneLabel = lampCount > 0 ? 'Night + Lamps' : 'Night Scene';
    // Do NOT push dark night frames to daylight gray — keep moody contrast while protecting lamps!
    targetLuma = Math.min(0.11, Math.max(0.06, subjectLuma * 1.15));
    shadowLift = 0.16;
    highlightRecovery = 0.28;
    explanation =
      lampCount > 0
        ? `Ignored ${lampCount} bright lamp${lampCount > 1 ? 's' : ''} · preserved night mood`
        : 'Preserved night contrast without over-brightening';
  } else if (sunCount > 0) {
    scene = 'bright_sun';
    sceneLabel = 'Sun / Glare';
    targetLuma = 0.19;
    shadowLift = 0.22;
    highlightRecovery = 0.38;
    explanation = `Excluded ${sunCount === 1 ? 'sun / bright glare' : `${sunCount} bright sources`} from metering`;
  } else if (skyAreaFrac >= 0.12) {
    scene = 'landscape';
    sceneLabel = 'Landscape';
    targetLuma = 0.18;
    shadowLift = 0.16;
    highlightRecovery = 0.28;
    explanation = 'Excluded bright sky · metered foreground';
  } else if (lampCount > 0) {
    scene = 'bright_sun';
    sceneLabel = 'Mixed Lights';
    targetLuma = 0.18;
    shadowLift = 0.18;
    highlightRecovery = 0.26;
    explanation = `Ignored ${lampCount} lamp${lampCount > 1 ? 's' : ''} · metered subject`;
  }

  // Solve Exposure (EV) from the metered subject vs scene-specific target (NOT naive middle gray!)
  const rawEv = Math.log2(targetLuma / Math.max(0.012, meterLuma));
  const evBlend = isNight ? 0.55 : 0.72;
  let ev = rawEv * evBlend;

  // Soft highlight protection using the 95th percentile of NON-light-source pixels
  const nonLightP95 = Math.max(0.12, globalP95 * (ignoredLightPixels / n > 0.04 ? 0.78 : 1));
  const maxSafeEv = Math.log2(0.95 / nonLightP95);
  const evCeiling = isBacklit ? 1.5 : isNight ? 0.9 : 1.35;
  const evFloor = isNight ? -0.45 : -0.95;

  ev = Math.max(evFloor, Math.min(evCeiling, Math.min(ev, maxSafeEv + 0.35)));

  // Slightly refine shadow lift if deep shadows are crushed
  if (globalP05 < 0.015) shadowLift = Math.min(0.42, shadowLift + 0.1);
  if (globalP98 * Math.pow(2, ev) > 0.88) {
    highlightRecovery = Math.min(0.5, highlightRecovery + 0.12);
  }

  // Subtle neutral-patch WB gain (excluding sun/lamps/sky!)
  let wbGain: [number, number, number] = [1, 1, 1];
  if (wbWeightSum > 10) {
    const avgR = sumWbR / wbWeightSum;
    const avgG = sumWbG / wbWeightSum;
    const avgB = sumWbB / wbWeightSum;
    const avgL = (avgR + avgG + avgB) / 3;
    const rawR = Math.max(0.75, Math.min(1.3, avgL / Math.max(0.005, avgR)));
    const rawG = Math.max(0.86, Math.min(1.14, avgL / Math.max(0.005, avgG)));
    const rawB = Math.max(0.75, Math.min(1.3, avgL / Math.max(0.005, avgB)));
    // Keep WB gentler on night scenes & sunsets so warm mood isn't wiped out
    const wbStrength = isNight ? 0.25 : sunCount > 0 ? 0.28 : 0.42;
    wbGain = [
      1 + (rawR - 1) * wbStrength,
      1 + (rawG - 1) * wbStrength,
      1 + (rawB - 1) * wbStrength,
    ];
  }

  const ignoredLightPercent = Math.round((ignoredLightPixels / n) * 100);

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
      lightSources: visibleLightSources,
      subjectLuma: Number(subjectLuma.toFixed(3)),
      targetLuma: Number(targetLuma.toFixed(3)),
      ignoredLightPercent,
    },
  };
}
