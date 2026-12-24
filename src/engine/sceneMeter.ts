import {
  AutoBase,
  DEFAULT_AUTO_BASE,
  DetectedSubject,
  LightSourceMark,
  SceneAnalysis,
  SceneKind,
  SubjectBox,
  SubjectCategory,
} from './types';

export interface SceneMeterResult {
  autoBase: AutoBase;
  sceneAnalysis: SceneAnalysis;
}

export interface LlmSubjectDetection {
  scene: SceneKind;
  sceneLabel: string;
  explanation: string;
  primaryLighting: 'even' | 'backlit' | 'night' | 'golden' | 'high_key' | 'low_key';
  subjects: DetectedSubject[];
  lightSources: LightSourceMark[];
  usedVision: boolean;
  providerLabel: string;
}

const DEFAULT_SCENE: SceneAnalysis = {
  scene: 'balanced',
  sceneLabel: 'Balanced',
  explanation: 'Photometric metering · enable LLM for subject detection',
  subjectBox: null,
  skinBox: null,
  subjects: [],
  lightSources: [],
  subjectLuma: 0.18,
  targetLuma: 0.18,
  ignoredLightPercent: 0,
  subjectType: 'scenery',
  skinTone: null,
  meterEngine: 'local',
};

function srgbToLinear(c: number): number {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function percentileSorted(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.max(0, Math.min(sorted.length - 1, Math.floor(sorted.length * p)));
  return sorted[idx];
}

function unionBoxes(boxes: SubjectBox[]): SubjectBox | null {
  if (boxes.length === 0) return null;
  let x0 = 1;
  let y0 = 1;
  let x1 = 0;
  let y1 = 0;
  for (const b of boxes) {
    x0 = Math.min(x0, b.x);
    y0 = Math.min(y0, b.y);
    x1 = Math.max(x1, b.x + b.w);
    y1 = Math.max(y1, b.y + b.h);
  }
  const w = clamp(x1 - x0, 0.04, 1 - clamp(x0, 0, 0.96));
  const h = clamp(y1 - y0, 0.04, 1 - clamp(y0, 0, 0.96));
  return { x: clamp(x0, 0, 0.96), y: clamp(y0, 0, 0.96), w, h };
}

function isInsideAnyBox(nx: number, ny: number, boxes: SubjectBox[]): boolean {
  for (const b of boxes) {
    if (nx >= b.x && nx <= b.x + b.w && ny >= b.y && ny <= b.y + b.h) return true;
  }
  return false;
}

function isInsideAnyLight(nx: number, ny: number, lights: LightSourceMark[]): boolean {
  for (const l of lights) {
    const dx = nx - l.x;
    const dy = ny - l.y;
    if (dx * dx + dy * dy <= l.r * l.r) return true;
  }
  return false;
}

interface FrameStats {
  w: number;
  h: number;
  n: number;
  linR: Float32Array;
  linG: Float32Array;
  linB: Float32Array;
  luma: Float32Array;
  p05: number;
  p50: number;
  p95: number;
  p98: number;
  upperAvgL: number;
  upperBrightFrac: number;
}

function sampleFrame(canvas: HTMLCanvasElement, maxDim = 128): FrameStats | null {
  if (canvas.width < 8 || canvas.height < 8) return null;
  const scale = Math.min(1, maxDim / Math.max(canvas.width, canvas.height));
  const w = Math.max(16, Math.round(canvas.width * scale));
  const h = Math.max(16, Math.round(canvas.height * scale));
  const n = w * h;

  const tmp = document.createElement('canvas');
  tmp.width = w;
  tmp.height = h;
  const ctx = tmp.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(canvas, 0, 0, w, h);
  const data = ctx.getImageData(0, 0, w, h).data;
  tmp.width = 0;
  tmp.height = 0;

  const linR = new Float32Array(n);
  const linG = new Float32Array(n);
  const linB = new Float32Array(n);
  const luma = new Float32Array(n);
  const lumaSample: number[] = [];

  let upperSum = 0;
  let upperBright = 0;
  let upperCount = 0;
  const upperCutY = Math.floor(h * 0.42);

  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const i = row + x;
      const o = i * 4;
      const r = srgbToLinear(data[o] / 255);
      const g = srgbToLinear(data[o + 1] / 255);
      const b = srgbToLinear(data[o + 2] / 255);
      const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      linR[i] = r;
      linG[i] = g;
      linB[i] = b;
      luma[i] = lum;
      if ((i & 3) === 0) lumaSample.push(lum);
      if (y < upperCutY) {
        upperSum += lum;
        upperCount++;
        if (lum >= 0.48) upperBright++;
      }
    }
  }

  lumaSample.sort((a, b) => a - b);
  return {
    w,
    h,
    n,
    linR,
    linG,
    linB,
    luma,
    p05: percentileSorted(lumaSample, 0.05),
    p50: percentileSorted(lumaSample, 0.5),
    p95: percentileSorted(lumaSample, 0.95),
    p98: percentileSorted(lumaSample, 0.98),
    upperAvgL: upperCount > 0 ? upperSum / upperCount : 0.18,
    upperBrightFrac: upperCount > 0 ? upperBright / upperCount : 0,
  };
}

function computeNeutralWhiteBalance(
  stats: FrameStats,
  excludeBoxes: SubjectBox[],
  excludeLights: LightSourceMark[],
  strength: number,
): [number, number, number] {
  const { w, h, linR, linG, linB, luma } = stats;
  let sumR = 0;
  let sumG = 0;
  let sumB = 0;
  let weightSum = 0;

  for (let y = 0; y < h; y++) {
    const ny = (y + 0.5) / h;
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const idx = row + x;
      const lum = luma[idx];
      if (lum <= 0.04 || lum >= 0.84) continue;
      const nx = (x + 0.5) / w;
      if (excludeLights.length > 0 && isInsideAnyLight(nx, ny, excludeLights)) continue;
      if (excludeBoxes.length > 0 && isInsideAnyBox(nx, ny, excludeBoxes)) continue;

      const r = linR[idx];
      const g = linG[idx];
      const b = linB[idx];
      const maxC = Math.max(r, g, b);
      const minC = Math.min(r, g, b);
      const chroma = maxC > 0 ? (maxC - minC) / maxC : 0;
      const wgt = 1 / (1 + chroma * 7.5);
      sumR += r * wgt;
      sumG += g * wgt;
      sumB += b * wgt;
      weightSum += wgt;
    }
  }

  if (weightSum < 14) return [1, 1, 1];
  const avgR = sumR / weightSum;
  const avgG = sumG / weightSum;
  const avgB = sumB / weightSum;
  const avgL = (avgR + avgG + avgB) / 3;
  const rawR = clamp(avgL / Math.max(0.005, avgR), 0.78, 1.26);
  const rawG = clamp(avgL / Math.max(0.005, avgG), 0.88, 1.12);
  const rawB = clamp(avgL / Math.max(0.005, avgB), 0.78, 1.26);
  return [
    1 + (rawR - 1) * strength,
    1 + (rawG - 1) * strength,
    1 + (rawB - 1) * strength,
  ];
}

/**
 * Clean synchronous photometric baseline used immediately on photo import.
 * Never runs MediaPipe, never invents fake Sun/Lamp circles from bright coffee cups
 * or reflections, and never guesses skin tones from shadowed pixels.
 */
export function analyzeSceneAndExposure(canvas: HTMLCanvasElement): SceneMeterResult {
  const stats = sampleFrame(canvas, 128);
  if (!stats) {
    return {
      autoBase: { ...DEFAULT_AUTO_BASE, wbGain: [1, 1, 1] },
      sceneAnalysis: DEFAULT_SCENE,
    };
  }

  const isNight = stats.p50 < 0.11;
  const isHighKey = stats.p50 > 0.48 && stats.p05 > 0.16;
  const isLowKey = stats.p50 < 0.095 && stats.p95 < 0.42;
  const isBacklit =
    stats.upperBrightFrac > 0.28 &&
    stats.upperAvgL > Math.max(0.02, stats.p50) * 2.5 &&
    stats.p50 < 0.22;

  let scene: SceneKind = 'balanced';
  let sceneLabel = 'Balanced';
  let targetLuma = 0.18;
  let shadowLift = 0.08;
  let highlightRecovery = 0.1;

  if (isBacklit) {
    scene = 'backlit';
    sceneLabel = 'Backlit';
    targetLuma = 0.2;
    shadowLift = 0.3;
    highlightRecovery = 0.4;
  } else if (isNight) {
    scene = 'night_lights';
    sceneLabel = 'Night';
    targetLuma = clamp(stats.p50 * 1.15, 0.06, 0.12);
    shadowLift = 0.16;
    highlightRecovery = 0.28;
  } else if (isLowKey) {
    scene = 'low_key';
    sceneLabel = 'Low Key';
    targetLuma = clamp(stats.p50 * 1.12, 0.065, 0.13);
    shadowLift = 0.12;
    highlightRecovery = 0.16;
  } else if (isHighKey) {
    scene = 'high_key';
    sceneLabel = 'High Key';
    targetLuma = clamp(stats.p50 * 0.96, 0.28, 0.44);
    shadowLift = 0.04;
    highlightRecovery = 0.22;
  }

  const rawEv = Math.log2(Math.max(0.015, targetLuma) / Math.max(0.01, stats.p50));
  const evBlend = isNight || isLowKey ? 0.5 : 0.65;
  const maxSafeEv = Math.log2(0.94 / Math.max(0.12, stats.p95));
  const ev = clamp(
    Math.min(rawEv * evBlend, maxSafeEv + (isBacklit ? 0.35 : 0.2)),
    isNight || isLowKey ? -0.45 : -0.9,
    isBacklit ? 1.3 : isNight ? 0.85 : 1.15,
  );

  if (stats.p05 < 0.015) shadowLift = Math.min(0.4, shadowLift + 0.08);
  if (stats.p98 * Math.pow(2, ev) > 0.88) {
    highlightRecovery = Math.min(0.48, highlightRecovery + 0.12);
  }

  const wbGain = computeNeutralWhiteBalance(stats, [], [], isNight ? 0.22 : 0.32);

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
      explanation: 'Photometric metering · enable LLM for subject detection',
      subjectBox: null,
      skinBox: null,
      subjects: [],
      lightSources: [],
      subjectLuma: Number(stats.p50.toFixed(3)),
      targetLuma: Number(targetLuma.toFixed(3)),
      ignoredLightPercent: 0,
      subjectType: 'scenery',
      skinTone: null,
      meterEngine: 'local',
    },
  };
}

/**
 * Computes subject-accurate exposure (`autoBase`) and `SceneAnalysis`
 * driven strictly by structured LLM subject detection results.
 * Supports multiple detected subjects (e.g., both people in a two-person selfie)
 * and only excludes real sun/lamp light sources confirmed semantically by the LLM.
 */
export function solveExposureFromLlmDetection(
  canvas: HTMLCanvasElement,
  detection: LlmSubjectDetection,
): SceneMeterResult {
  const stats = sampleFrame(canvas, 144);
  if (!stats) {
    return {
      autoBase: { ...DEFAULT_AUTO_BASE, wbGain: [1, 1, 1] },
      sceneAnalysis: DEFAULT_SCENE,
    };
  }

  const subjectBoxes = detection.subjects.map((s) => s.box);
  const lights = detection.lightSources;
  const { w, h, n, luma } = stats;

  const subjectLumas: number[] = [];
  const bgLumas: number[] = [];
  let ignoredLightPixels = 0;

  for (let y = 0; y < h; y++) {
    const ny = (y + 0.5) / h;
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const nx = (x + 0.5) / w;
      const idx = row + x;
      if (lights.length > 0 && isInsideAnyLight(nx, ny, lights)) {
        ignoredLightPixels++;
        continue;
      }
      if (subjectBoxes.length > 0 && isInsideAnyBox(nx, ny, subjectBoxes)) {
        subjectLumas.push(luma[idx]);
      } else {
        bgLumas.push(luma[idx]);
      }
    }
  }

  subjectLumas.sort((a, b) => a - b);
  bgLumas.sort((a, b) => a - b);

  const subjectLuma =
    subjectLumas.length >= 16 ? percentileSorted(subjectLumas, 0.5) : stats.p50;
  const bgLuma = bgLumas.length >= 24 ? percentileSorted(bgLumas, 0.5) : stats.upperAvgL;

  const humanCount = detection.subjects.filter((s) => s.kind === 'human').length;
  const primarySubject = detection.subjects[0];
  const subjectType: SubjectCategory =
    humanCount > 0 ? 'human' : primarySubject ? primarySubject.kind : 'scenery';

  const isBacklit =
    detection.primaryLighting === 'backlit' ||
    (subjectBoxes.length > 0 && bgLuma > Math.max(0.02, subjectLuma) * 2.5 && subjectLuma < 0.24);
  const isNight = detection.primaryLighting === 'night' || (stats.p50 < 0.11 && subjectLuma < 0.15);
  const isHighKey = detection.primaryLighting === 'high_key';
  const isLowKey = detection.primaryLighting === 'low_key';

  let targetLuma = 0.18;
  let shadowLift = 0.08;
  let highlightRecovery = 0.12;

  if (humanCount > 0) {
    targetLuma = isBacklit ? 0.21 : isNight ? Math.min(0.15, subjectLuma * 1.25) : 0.19;
    shadowLift = isBacklit ? 0.32 : isNight ? 0.18 : 0.14;
    highlightRecovery = isBacklit ? 0.42 : 0.22;
  } else if (subjectType === 'animal' || subjectType === 'object') {
    targetLuma = isBacklit ? 0.2 : 0.185;
    shadowLift = isBacklit ? 0.28 : 0.14;
    highlightRecovery = isBacklit ? 0.38 : 0.2;
  } else if (isBacklit) {
    targetLuma = 0.2;
    shadowLift = 0.3;
    highlightRecovery = 0.4;
  } else if (isNight) {
    targetLuma = clamp(subjectLuma * 1.15, 0.06, 0.12);
    shadowLift = 0.16;
    highlightRecovery = 0.28;
  } else if (isLowKey) {
    targetLuma = clamp(subjectLuma * 1.12, 0.065, 0.13);
    shadowLift = 0.12;
    highlightRecovery = 0.16;
  } else if (isHighKey) {
    targetLuma = clamp(subjectLuma * 0.96, 0.28, 0.44);
    shadowLift = 0.04;
    highlightRecovery = 0.22;
  }

  const rawEv = Math.log2(Math.max(0.015, targetLuma) / Math.max(0.01, subjectLuma));
  const evBlend = humanCount > 0 ? 0.72 : isNight || isLowKey ? 0.5 : 0.65;
  const maxSafeEv = Math.log2(0.94 / Math.max(0.12, stats.p95));
  const ev = clamp(
    Math.min(rawEv * evBlend, maxSafeEv + (isBacklit ? 0.4 : 0.24)),
    isNight || isLowKey ? -0.45 : -0.95,
    isBacklit ? 1.35 : isNight ? 0.85 : 1.2,
  );

  if (stats.p05 < 0.015) shadowLift = Math.min(0.42, shadowLift + 0.08);
  if (stats.p98 * Math.pow(2, ev) > 0.88) {
    highlightRecovery = Math.min(0.5, highlightRecovery + 0.12);
  }

  const wbStrength = humanCount > 0 ? 0.22 : isNight ? 0.22 : 0.34;
  const wbGain = computeNeutralWhiteBalance(stats, subjectBoxes, lights, wbStrength);

  const summaryPrefix = detection.usedVision
    ? `${detection.providerLabel} (vision)`
    : detection.providerLabel;

  return {
    autoBase: {
      ev: Number(ev.toFixed(2)),
      wbGain,
      warmth: 0,
      shadowLift: Number(shadowLift.toFixed(2)),
      highlightRecovery: Number(highlightRecovery.toFixed(2)),
    },
    sceneAnalysis: {
      scene: detection.scene,
      sceneLabel: detection.sceneLabel,
      explanation: `${summaryPrefix}: ${detection.explanation}`,
      subjectBox: unionBoxes(subjectBoxes),
      skinBox: null,
      subjects: detection.subjects,
      lightSources: lights,
      subjectLuma: Number(subjectLuma.toFixed(3)),
      targetLuma: Number(targetLuma.toFixed(3)),
      ignoredLightPercent: Math.round((ignoredLightPixels / n) * 100),
      subjectType,
      subjectDetail:
        humanCount > 1
          ? `${humanCount} people`
          : primarySubject?.label || undefined,
      skinTone: null,
      meterEngine: 'llm',
    },
  };
}
