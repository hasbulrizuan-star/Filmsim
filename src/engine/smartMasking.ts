import {
  ColorRangeParams,
  createDefaultMaskAdjustments,
  LinearMaskParams,
  LuminanceRangeParams,
  MaskItem,
  MaskSourceEngine,
  MaskTarget,
  RadialMaskParams,
} from './types';

// ============================================================================
// Catalog of Lightroom-grade Mask Targets
// ============================================================================

export type MaskCategoryId = 'people' | 'animals' | 'scenery' | 'surroundings' | 'manual';

export interface MaskTargetSpec {
  id: MaskTarget;
  label: string;
  shortLabel: string;
  category: MaskCategoryId;
  description: string;
  smart: boolean;
}

export const MASK_CATEGORIES: Array<{ id: MaskCategoryId; label: string }> = [
  { id: 'people', label: 'People' },
  { id: 'animals', label: 'Animals' },
  { id: 'scenery', label: 'Scenery' },
  { id: 'surroundings', label: 'Objects' },
  { id: 'manual', label: 'Manual' },
];

export const MASK_TARGET_SPECS: MaskTargetSpec[] = [
  // People & Human Parts
  { id: 'person', label: 'Entire Person', shortLabel: 'Person', category: 'people', description: 'All people and clothing', smart: true },
  { id: 'face_skin', label: 'Face Skin', shortLabel: 'Face Skin', category: 'people', description: 'Smooth facial skin tones', smart: true },
  { id: 'body_skin', label: 'Body Skin', shortLabel: 'Body Skin', category: 'people', description: 'Arms, hands, neck & legs', smart: true },
  { id: 'hair', label: 'Hair', shortLabel: 'Hair', category: 'people', description: 'Head & facial hair strands', smart: true },
  { id: 'eyes', label: 'Eyes & Iris', shortLabel: 'Eyes', category: 'people', description: 'Left and right eye regions', smart: true },
  { id: 'eyebrows', label: 'Eyebrows', shortLabel: 'Brows', category: 'people', description: 'Left and right eyebrows', smart: true },
  { id: 'lips', label: 'Lips', shortLabel: 'Lips', category: 'people', description: 'Outer lip contours', smart: true },
  { id: 'teeth', label: 'Teeth', shortLabel: 'Teeth', category: 'people', description: 'Inner bright teeth area', smart: true },
  { id: 'clothes', label: 'Clothes', shortLabel: 'Clothes', category: 'people', description: 'Shirts, jackets & apparel', smart: true },
  { id: 'accessories', label: 'Accessories', shortLabel: 'Extras', category: 'people', description: 'Hats, glasses & bags', smart: true },

  // Animals
  { id: 'animal', label: 'Any Animal', shortLabel: 'Animal', category: 'animals', description: 'Pets and wildlife', smart: true },
  { id: 'cat', label: 'Cat', shortLabel: 'Cat', category: 'animals', description: 'Cats & kittens', smart: true },
  { id: 'dog', label: 'Dog', shortLabel: 'Dog', category: 'animals', description: 'Dogs & puppies', smart: true },
  { id: 'bird', label: 'Bird', shortLabel: 'Bird', category: 'animals', description: 'Birds in scene', smart: true },
  { id: 'horse', label: 'Horse', shortLabel: 'Horse', category: 'animals', description: 'Horses & ponies', smart: true },
  { id: 'sheep', label: 'Sheep', shortLabel: 'Sheep', category: 'animals', description: 'Sheep & lambs', smart: true },
  { id: 'cow', label: 'Cow', shortLabel: 'Cow', category: 'animals', description: 'Cattle & cows', smart: true },

  // Scenery
  { id: 'sky', label: 'Sky', shortLabel: 'Sky', category: 'scenery', description: 'Clear, cloudy & sunset skies', smart: true },
  { id: 'water', label: 'Water', shortLabel: 'Water', category: 'scenery', description: 'Lakes, oceans & reflections', smart: true },
  { id: 'foliage', label: 'Foliage', shortLabel: 'Foliage', category: 'scenery', description: 'Trees, leaves & plants', smart: true },
  { id: 'ground', label: 'Ground', shortLabel: 'Ground', category: 'scenery', description: 'Terrain, roads & floors', smart: true },
  { id: 'architecture', label: 'Architecture', shortLabel: 'Buildings', category: 'scenery', description: 'Walls, streets & structures', smart: true },
  { id: 'background', label: 'Background', shortLabel: 'Background', category: 'scenery', description: 'Area behind the subject', smart: true },

  // Surroundings / Objects
  { id: 'subject', label: 'Main Subject', shortLabel: 'Subject', category: 'surroundings', description: 'Hero person, animal or object', smart: true },
  { id: 'vehicle', label: 'Vehicles', shortLabel: 'Vehicles', category: 'surroundings', description: 'Cars, bikes, boats & planes', smart: true },
  { id: 'furniture', label: 'Furniture', shortLabel: 'Furniture', category: 'surroundings', description: 'Chairs, sofas & tables', smart: true },
  { id: 'indoor_objects', label: 'Indoor Props', shortLabel: 'Props', category: 'surroundings', description: 'Plants, screens & bottles', smart: true },

  // Manual & Parametric Ranges
  { id: 'brush', label: 'Brush', shortLabel: 'Brush', category: 'manual', description: 'Paint or erase freehand', smart: false },
  { id: 'linear', label: 'Linear Gradient', shortLabel: 'Linear', category: 'manual', description: 'Directional smooth fade', smart: false },
  { id: 'radial', label: 'Radial Gradient', shortLabel: 'Radial', category: 'manual', description: 'Oval spotlight or vignette', smart: false },
  { id: 'luminance_range', label: 'Luminance Range', shortLabel: 'Luma', category: 'manual', description: 'Target shadows or highlights', smart: false },
  { id: 'color_range', label: 'Color Range', shortLabel: 'Color', category: 'manual', description: 'Pick & target specific hue', smart: false },
];

export const MASK_TARGET_MAP: Record<MaskTarget, MaskTargetSpec> = MASK_TARGET_SPECS.reduce(
  (acc, item) => {
    acc[item.id] = item;
    return acc;
  },
  {} as Record<MaskTarget, MaskTargetSpec>,
);

export function createMaskItem(target: MaskTarget, customName?: string): MaskItem {
  const spec = MASK_TARGET_MAP[target];
  const id = `mask-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const item: MaskItem = {
    id,
    name: customName?.trim() || spec.shortLabel,
    target,
    enabled: true,
    inverted: false,
    amount: 100,
    feather: target === 'eyes' || target === 'lips' || target === 'teeth' ? 14 : 24,
    adjustments: createDefaultMaskAdjustments(),
  };

  if (target === 'linear') {
    item.linear = { x0: 0.5, y0: 0.08, x1: 0.5, y1: 0.62 };
  } else if (target === 'radial') {
    item.radial = { cx: 0.5, cy: 0.45, rx: 0.28, ry: 0.34, angle: 0, feather: 55 };
  } else if (target === 'luminance_range') {
    item.lumaRange = { min: 55, max: 100, feather: 18 };
  } else if (target === 'color_range') {
    item.colorRange = { r: 96, g: 148, b: 205, tolerance: 28, feather: 20 };
  } else if (target === 'brush') {
    item.feather = 0;
  }
  return item;
}

// ============================================================================
// In-Memory Alpha Raster Cache (keeps React state & undo history lightweight)
// ============================================================================

export interface CachedRaster {
  w: number;
  h: number;
  data: Uint8Array;
}

const rasterCache = new Map<string, CachedRaster>();
const brushLoadingKeys = new Set<string>();

function cacheKey(photoId: string, maskId: string): string {
  return `${photoId}::${maskId}`;
}

export function setCachedMaskRaster(
  photoId: string,
  maskId: string,
  w: number,
  h: number,
  data: Uint8Array,
): void {
  rasterCache.set(cacheKey(photoId, maskId), { w, h, data });
}

export function getCachedMaskRaster(photoId: string, maskId: string): CachedRaster | null {
  return rasterCache.get(cacheKey(photoId, maskId)) ?? null;
}

export function copyCachedMaskRaster(
  photoId: string,
  srcMaskId: string,
  dstMaskId: string,
): void {
  const existing = rasterCache.get(cacheKey(photoId, srcMaskId));
  if (existing) {
    rasterCache.set(cacheKey(photoId, dstMaskId), {
      w: existing.w,
      h: existing.h,
      data: new Uint8Array(existing.data),
    });
  }
}

export function deleteCachedMaskRaster(photoId: string, maskId: string): void {
  rasterCache.delete(cacheKey(photoId, maskId));
}

export function clearPhotoMaskCache(photoId: string): void {
  const prefix = `${photoId}::`;
  for (const key of Array.from(rasterCache.keys())) {
    if (key.startsWith(prefix)) rasterCache.delete(key);
  }
}

export function hydrateBrushDataUrl(
  photoId: string,
  maskId: string,
  dataUrl: string,
  onReady: () => void,
): void {
  const key = cacheKey(photoId, maskId);
  if (brushLoadingKeys.has(key)) return;
  brushLoadingKeys.add(key);

  const img = new Image();
  img.onload = () => {
    brushLoadingKeys.delete(key);
    const c = document.createElement('canvas');
    c.width = img.width || 256;
    c.height = img.height || 256;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    if (ctx) {
      ctx.drawImage(img, 0, 0, c.width, c.height);
      const px = ctx.getImageData(0, 0, c.width, c.height).data;
      const out = new Uint8Array(c.width * c.height);
      for (let i = 0; i < out.length; i++) {
        out[i] = px[i * 4 + 3] > 0 ? px[i * 4 + 3] : px[i * 4];
      }
      setCachedMaskRaster(photoId, maskId, c.width, c.height, out);
      onReady();
    }
    c.width = 0;
    c.height = 0;
  };
  img.onerror = () => {
    brushLoadingKeys.delete(key);
  };
  img.src = dataUrl;
}

// ============================================================================
// Lazy MediaPipe Tasks-Vision Loaders (with clean offline fallback)
// ============================================================================

const MEDIAPIPE_WASM_URL = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.5.0/wasm';
const HUMAN_MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_multiclass_256x256/float32/latest/selfie_multiclass_256x256.tflite';
const DEEPLAB_MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/image_segmenter/deeplab_v3/float32/latest/deeplab_v3.tflite';
const FACE_LANDMARKER_URL =
  'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/latest/face_landmarker.task';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type MpModule = any;

let visionFilesetPromise: Promise<MpModule> | null = null;
let humanSegmenterPromise: Promise<MpModule | null> | null = null;
let sceneSegmenterPromise: Promise<MpModule | null> | null = null;
let faceLandmarkerPromise: Promise<MpModule | null> | null = null;

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => reject(new Error('timeout')), ms);
    promise.then(
      (v) => {
        window.clearTimeout(timer);
        resolve(v);
      },
      (err) => {
        window.clearTimeout(timer);
        reject(err);
      },
    );
  });
}

async function getVisionFileset(): Promise<MpModule> {
  if (!visionFilesetPromise) {
    visionFilesetPromise = (async () => {
      const mp = await import('@mediapipe/tasks-vision');
      const fileset = await withTimeout(
        mp.FilesetResolver.forVisionTasks(MEDIAPIPE_WASM_URL),
        12000,
      );
      return { mp, fileset };
    })().catch((err) => {
      visionFilesetPromise = null;
      throw err;
    });
  }
  return visionFilesetPromise;
}

async function getHumanSegmenter(): Promise<MpModule | null> {
  if (!humanSegmenterPromise) {
    humanSegmenterPromise = (async () => {
      try {
        const { mp, fileset } = await getVisionFileset();
        return await withTimeout(
          mp.ImageSegmenter.createFromOptions(fileset, {
            baseOptions: { modelAssetPath: HUMAN_MODEL_URL },
            runningMode: 'IMAGE',
            outputCategoryMask: true,
            outputConfidenceMasks: true,
          }),
          20000,
        );
      } catch {
        humanSegmenterPromise = null;
        return null;
      }
    })();
  }
  return humanSegmenterPromise;
}

async function getSceneSegmenter(): Promise<MpModule | null> {
  if (!sceneSegmenterPromise) {
    sceneSegmenterPromise = (async () => {
      try {
        const { mp, fileset } = await getVisionFileset();
        return await withTimeout(
          mp.ImageSegmenter.createFromOptions(fileset, {
            baseOptions: { modelAssetPath: DEEPLAB_MODEL_URL },
            runningMode: 'IMAGE',
            outputCategoryMask: true,
            outputConfidenceMasks: false,
          }),
          20000,
        );
      } catch {
        sceneSegmenterPromise = null;
        return null;
      }
    })();
  }
  return sceneSegmenterPromise;
}

async function getFaceLandmarker(): Promise<MpModule | null> {
  if (!faceLandmarkerPromise) {
    faceLandmarkerPromise = (async () => {
      try {
        const { mp, fileset } = await getVisionFileset();
        return await withTimeout(
          mp.FaceLandmarker.createFromOptions(fileset, {
            baseOptions: { modelAssetPath: FACE_LANDMARKER_URL },
            runningMode: 'IMAGE',
            numFaces: 4,
            minFaceDetectionConfidence: 0.35,
            minFacePresenceConfidence: 0.35,
          }),
          20000,
        );
      } catch {
        faceLandmarkerPromise = null;
        return null;
      }
    })();
  }
  return faceLandmarkerPromise;
}

// ============================================================================
// Image Sampling & Edge-Aware Refinement Helpers
// ============================================================================

function clamp01(v: number): number {
  return v <= 0 ? 0 : v >= 1 ? 1 : v;
}

function smoothstep(e0: number, e1: number, x: number): number {
  const t = clamp01((x - e0) / Math.max(1e-5, e1 - e0));
  return t * t * (3 - 2 * t);
}

function rgbToHslQuick(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const mx = Math.max(rn, gn, bn);
  const mn = Math.min(rn, gn, bn);
  const d = mx - mn;
  const l = (mx + mn) * 0.5;
  if (d < 1e-4) return [0, 0, l];
  const s = d / Math.max(1e-4, 1 - Math.abs(2 * l - 1));
  let h = 0;
  if (mx === rn) h = ((gn - bn) / d + 6) % 6;
  else if (mx === gn) h = (bn - rn) / d + 2;
  else h = (rn - gn) / d + 4;
  return [h * 60, s, l];
}

function getWorkImage(
  source: HTMLCanvasElement,
  maxDim = 320,
): { w: number; h: number; rgba: Uint8ClampedArray; luma: Float32Array; canvas: HTMLCanvasElement } {
  const sw = Math.max(1, source.width);
  const sh = Math.max(1, source.height);
  const scale = Math.min(1, maxDim / Math.max(sw, sh));
  const w = Math.max(16, Math.round(sw * scale));
  const h = Math.max(16, Math.round(sh * scale));

  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(source, 0, 0, w, h);
  const rgba = ctx.getImageData(0, 0, w, h).data;
  const luma = new Float32Array(w * h);
  for (let i = 0; i < luma.length; i++) {
    luma[i] = (0.2126 * rgba[i * 4] + 0.7152 * rgba[i * 4 + 1] + 0.0722 * rgba[i * 4 + 2]) / 255;
  }
  return { w, h, rgba, luma, canvas: c };
}

/**
 * Fast separable joint-bilateral / edge-preserving smoothing that snaps soft
 * segmentation probabilities cleanly onto luminance edges (hair, skylines, trees, fur).
 */
function refineMaskEdgeAware(
  src: Float32Array,
  guideLuma: Float32Array,
  w: number,
  h: number,
  radius = 3,
  sigmaLuma = 0.09,
): Float32Array {
  const tmp = new Float32Array(w * h);
  const out = new Float32Array(w * h);
  const inv2Sigma2 = 1 / Math.max(1e-4, 2 * sigmaLuma * sigmaLuma);

  // Horizontal pass
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const idx = row + x;
      const g0 = guideLuma[idx];
      let sum = 0;
      let wt = 0;
      const xMin = Math.max(0, x - radius);
      const xMax = Math.min(w - 1, x + radius);
      for (let xx = xMin; xx <= xMax; xx++) {
        const j = row + xx;
        const dl = guideLuma[j] - g0;
        const k = Math.exp(-(dl * dl) * inv2Sigma2);
        sum += src[j] * k;
        wt += k;
      }
      tmp[idx] = wt > 1e-5 ? sum / wt : src[idx];
    }
  }

  // Vertical pass
  for (let y = 0; y < h; y++) {
    const row = y * w;
    const yMin = Math.max(0, y - radius);
    const yMax = Math.min(h - 1, y + radius);
    for (let x = 0; x < w; x++) {
      const idx = row + x;
      const g0 = guideLuma[idx];
      let sum = 0;
      let wt = 0;
      for (let yy = yMin; yy <= yMax; yy++) {
        const j = yy * w + x;
        const dl = guideLuma[j] - g0;
        const k = Math.exp(-(dl * dl) * inv2Sigma2);
        sum += tmp[j] * k;
        wt += k;
      }
      out[idx] = wt > 1e-5 ? sum / wt : tmp[idx];
    }
  }

  return out;
}

/** Fast box blur for user-configurable Feather slider (0..100). */
function boxBlurAlpha(src: Uint8Array, w: number, h: number, radius: number): Uint8Array {
  const r = Math.max(0, Math.min(18, Math.round(radius)));
  if (r <= 0) return src;
  const tmp = new Float32Array(w * h);
  const out = new Uint8Array(w * h);

  for (let y = 0; y < h; y++) {
    const row = y * w;
    let sum = 0;
    let count = 0;
    for (let x = 0; x < Math.min(w, r); x++) {
      sum += src[row + x];
      count++;
    }
    for (let x = 0; x < w; x++) {
      if (x + r < w) {
        sum += src[row + x + r];
        count++;
      }
      if (x - r - 1 >= 0) {
        sum -= src[row + x - r - 1];
        count--;
      }
      tmp[row + x] = sum / Math.max(1, count);
    }
  }

  for (let x = 0; x < w; x++) {
    let sum = 0;
    let count = 0;
    for (let y = 0; y < Math.min(h, r); y++) {
      sum += tmp[y * w + x];
      count++;
    }
    for (let y = 0; y < h; y++) {
      if (y + r < h) {
        sum += tmp[(y + r) * w + x];
        count++;
      }
      if (y - r - 1 >= 0) {
        sum -= tmp[(y - r - 1) * w + x];
        count--;
      }
      out[y * w + x] = Math.max(0, Math.min(255, Math.round(sum / Math.max(1, count))));
    }
  }
  return out;
}

function floatMaskToBytes(mask: Float32Array): Uint8Array {
  const out = new Uint8Array(mask.length);
  for (let i = 0; i < mask.length; i++) {
    out[i] = Math.max(0, Math.min(255, Math.round(mask[i] * 255)));
  }
  return out;
}

function resampleFloatMask(
  src: Float32Array | Uint8Array,
  sw: number,
  sh: number,
  dw: number,
  dh: number,
  normalizeByte = false,
): Float32Array {
  const out = new Float32Array(dw * dh);
  const inv = normalizeByte ? 1 / 255 : 1;
  for (let y = 0; y < dh; y++) {
    const sy = ((y + 0.5) / dh) * sh - 0.5;
    const y0 = Math.max(0, Math.min(sh - 1, Math.floor(sy)));
    const y1 = Math.max(0, Math.min(sh - 1, y0 + 1));
    const fy = Math.max(0, Math.min(1, sy - y0));
    for (let x = 0; x < dw; x++) {
      const sx = ((x + 0.5) / dw) * sw - 0.5;
      const x0 = Math.max(0, Math.min(sw - 1, Math.floor(sx)));
      const x1 = Math.max(0, Math.min(sw - 1, x0 + 1));
      const fx = Math.max(0, Math.min(1, sx - x0));
      const a = src[y0 * sw + x0] * inv;
      const b = src[y0 * sw + x1] * inv;
      const c = src[y1 * sw + x0] * inv;
      const d = src[y1 * sw + x1] * inv;
      out[y * dw + x] = (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy;
    }
  }
  return out;
}

function computeGradientMag(luma: Float32Array, w: number, h: number): Float32Array {
  const mag = new Float32Array(w * h);
  for (let y = 1; y < h - 1; y++) {
    const row = y * w;
    for (let x = 1; x < w - 1; x++) {
      const gx = luma[row + x + 1] - luma[row + x - 1];
      const gy = luma[row + w + x] - luma[row - w + x];
      mag[row + x] = Math.hypot(gx, gy);
    }
  }
  return mag;
}

function maskCoverage(data: Uint8Array): number {
  let sum = 0;
  for (let i = 0; i < data.length; i++) sum += data[i];
  return sum / Math.max(1, data.length * 255);
}

// ============================================================================
// Offline Edge-Aware Computer-Vision Scenery & Fallback Engine
// ============================================================================

function computeOfflineCvMask(
  target: MaskTarget,
  rgba: Uint8ClampedArray,
  luma: Float32Array,
  w: number,
  h: number,
): Float32Array {
  const n = w * h;
  const prob = new Float32Array(n);
  const grad = computeGradientMag(luma, w, h);

  if (target === 'sky') {
    // Score every pixel for sky likelihood (blue/cyan, golden sunset, or smooth overcast)
    const raw = new Float32Array(n);
    for (let y = 0; y < h; y++) {
      const yn = y / Math.max(1, h - 1);
      const topPrior = smoothstep(0.92, 0.12, yn);
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        const r = rgba[i * 4];
        const g = rgba[i * 4 + 1];
        const b = rgba[i * 4 + 2];
        const l = luma[i];
        const [hue, sat] = rgbToHslQuick(r, g, b);
        const smoothScore = smoothstep(0.18, 0.015, grad[i]);
        const isBlue = hue >= 182 && hue <= 248 ? smoothstep(0.06, 0.25, sat) : 0;
        const isSunset =
          (hue >= 12 && hue <= 56) && l > 0.45 && yn < 0.65
            ? smoothstep(0.12, 0.45, sat) * 0.85
            : 0;
        const isOvercast = sat < 0.18 && l > 0.52 ? smoothstep(0.5, 0.78, l) * 0.9 : 0;
        const skyColor = Math.max(isBlue, isSunset, isOvercast);
        raw[i] = clamp01(topPrior * (0.25 + 0.75 * smoothScore) * (0.18 + 0.95 * skyColor));
      }
    }
    // Keep only region connected downward from top edge so bright walls/shirts stay excluded
    const visited = new Uint8Array(n);
    const stack: number[] = [];
    for (let x = 0; x < w; x++) {
      if (raw[x] > 0.34) {
        visited[x] = 1;
        stack.push(x);
      }
    }
    while (stack.length > 0) {
      const idx = stack.pop()!;
      prob[idx] = raw[idx];
      const cx = idx % w;
      const cy = (idx / w) | 0;
      const neighbors = [
        cx > 0 ? idx - 1 : -1,
        cx < w - 1 ? idx + 1 : -1,
        cy > 0 ? idx - w : -1,
        cy < h - 1 ? idx + w : -1,
      ];
      for (const nb of neighbors) {
        if (nb >= 0 && !visited[nb] && raw[nb] > 0.26) {
          visited[nb] = 1;
          stack.push(nb);
        }
      }
    }
    // Soft fallback if no top edge matched (e.g. tight sky crop)
    let activeCount = 0;
    for (let i = 0; i < n; i++) if (prob[i] > 0.2) activeCount++;
    if (activeCount < n * 0.015) {
      for (let i = 0; i < n; i++) prob[i] = raw[i];
    }
    return refineMaskEdgeAware(prob, luma, w, h, 3, 0.08);
  }

  if (target === 'foliage') {
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        const r = rgba[i * 4] / 255;
        const g = rgba[i * 4 + 1] / 255;
        const b = rgba[i * 4 + 2] / 255;
        const exg = 2 * g - r - b;
        const [hue, sat, l] = rgbToHslQuick(rgba[i * 4], rgba[i * 4 + 1], rgba[i * 4 + 2]);
        const isGreen = hue >= 62 && hue <= 165 ? smoothstep(0.08, 0.28, sat) : 0;
        const isAutumn = hue >= 28 && hue <= 62 && l < 0.68 ? smoothstep(0.24, 0.52, sat) * 0.65 : 0;
        const tex = smoothstep(0.01, 0.14, grad[i]);
        const score = Math.max(smoothstep(0.04, 0.22, exg), isGreen, isAutumn) * (0.55 + 0.45 * tex);
        prob[i] = clamp01(score);
      }
    }
    return refineMaskEdgeAware(prob, luma, w, h, 2, 0.08);
  }

  if (target === 'water') {
    for (let y = 0; y < h; y++) {
      const yn = y / Math.max(1, h - 1);
      const lowPrior = smoothstep(0.2, 0.58, yn);
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        const [hue, sat, l] = rgbToHslQuick(rgba[i * 4], rgba[i * 4 + 1], rgba[i * 4 + 2]);
        const isAquaBlue = hue >= 165 && hue <= 240 ? smoothstep(0.06, 0.26, sat) : 0;
        const isReflect = l > 0.35 && l < 0.9 && sat < 0.22 ? 0.55 : 0;
        // Water ripples tend to be horizontally layered (|gy| > |gx|)
        const gx = x > 0 && x < w - 1 ? Math.abs(luma[i + 1] - luma[i - 1]) : 0;
        const gy = y > 0 && y < h - 1 ? Math.abs(luma[i + w] - luma[i - w]) : 0;
        const horizScore = smoothstep(-0.02, 0.05, gy - gx * 0.8);
        const calm = smoothstep(0.22, 0.02, grad[i]);
        prob[i] = clamp01(lowPrior * Math.max(isAquaBlue, isReflect) * (0.55 * horizScore + 0.45 * calm));
      }
    }
    return refineMaskEdgeAware(prob, luma, w, h, 3, 0.07);
  }

  if (target === 'ground') {
    const sky = computeOfflineCvMask('sky', rgba, luma, w, h);
    for (let y = 0; y < h; y++) {
      const yn = y / Math.max(1, h - 1);
      const lowPrior = smoothstep(0.36, 0.78, yn);
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        prob[i] = clamp01(lowPrior * (1 - sky[i] * 0.95));
      }
    }
    return refineMaskEdgeAware(prob, luma, w, h, 3, 0.09);
  }

  if (target === 'architecture') {
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        const [, sat, l] = rgbToHslQuick(rgba[i * 4], rgba[i * 4 + 1], rgba[i * 4 + 2]);
        const neutral = smoothstep(0.38, 0.08, sat);
        const structure = smoothstep(0.03, 0.2, grad[i]);
        const midTone = l > 0.08 && l < 0.94 ? 1 : 0.35;
        // Favor vertical/horizontal rectilinear edges typical of walls & windows
        const gx = x > 0 && x < w - 1 ? Math.abs(luma[i + 1] - luma[i - 1]) : 0;
        const gy = y > 0 && y < h - 1 ? Math.abs(luma[i + w] - luma[i - w]) : 0;
        const ortho = Math.abs(gx - gy) / Math.max(0.02, gx + gy);
        prob[i] = clamp01(neutral * midTone * (0.35 + 0.45 * structure + 0.2 * ortho));
      }
    }
    return refineMaskEdgeAware(prob, luma, w, h, 3, 0.075);
  }

  if (
    target === 'face_skin' ||
    target === 'body_skin' ||
    target === 'lips' ||
    target === 'teeth' ||
    target === 'eyes' ||
    target === 'eyebrows'
  ) {
    for (let y = 0; y < h; y++) {
      const yn = y / Math.max(1, h - 1);
      for (let x = 0; x < w; x++) {
        const xn = x / Math.max(1, w - 1);
        const i = y * w + x;
        const r = rgba[i * 4];
        const g = rgba[i * 4 + 1];
        const b = rgba[i * 4 + 2];
        const yCbCrY = 0.299 * r + 0.587 * g + 0.114 * b;
        const cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
        const cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;
        const skinCb = 1 - smoothstep(10, 26, Math.abs(cb - 104));
        const skinCr = 1 - smoothstep(10, 26, Math.abs(cr - 152));
        const skinL = smoothstep(35, 72, yCbCrY) * (1 - smoothstep(238, 255, yCbCrY));
        const skin = skinCb * skinCr * skinL;

        if (target === 'lips') {
          const [hue, sat, l] = rgbToHslQuick(r, g, b);
          const redLip = (hue < 24 || hue > 335) ? smoothstep(0.24, 0.55, sat) : 0;
          prob[i] = clamp01(redLip * smoothstep(0.18, 0.38, l) * smoothstep(0.85, 0.55, l));
        } else if (target === 'teeth') {
          const [, sat, l] = rgbToHslQuick(r, g, b);
          const centerBias = Math.exp(-(((xn - 0.5) * 3.0) ** 2 + ((yn - 0.5) * 3.0) ** 2));
          prob[i] = clamp01(centerBias * smoothstep(0.62, 0.85, l) * smoothstep(0.24, 0.06, sat));
        } else if (target === 'eyes' || target === 'eyebrows') {
          const centerBias = Math.exp(-(((xn - 0.5) * 3.2) ** 2 + ((yn - 0.38) * 3.4) ** 2));
          prob[i] = clamp01(centerBias * smoothstep(0.45, 0.14, luma[i]) * smoothstep(0.02, 0.15, grad[i]));
        } else if (target === 'face_skin') {
          const faceBias = smoothstep(0.82, 0.25, yn);
          prob[i] = clamp01(skin * (0.35 + 0.65 * faceBias));
        } else {
          prob[i] = clamp01(skin);
        }
      }
    }
    return refineMaskEdgeAware(prob, luma, w, h, 2, 0.065);
  }

  if (target === 'hair') {
    for (let y = 0; y < h; y++) {
      const yn = y / Math.max(1, h - 1);
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        const l = luma[i];
        const tex = smoothstep(0.02, 0.14, grad[i]);
        const dark = smoothstep(0.42, 0.12, l);
        const topBias = smoothstep(0.78, 0.12, yn);
        prob[i] = clamp01(dark * topBias * (0.45 + 0.55 * tex));
      }
    }
    return refineMaskEdgeAware(prob, luma, w, h, 2, 0.065);
  }

  // Saliency-based Subject / Background / Person / Animal / Object offline fallback
  // Compute average border color as background reference
  let br = 0;
  let bg = 0;
  let bb = 0;
  let bCount = 0;
  for (let x = 0; x < w; x++) {
    const t = x * 4;
    const bt = ((h - 1) * w + x) * 4;
    br += rgba[t] + rgba[bt];
    bg += rgba[t + 1] + rgba[bt + 1];
    bb += rgba[t + 2] + rgba[bt + 2];
    bCount += 2;
  }
  for (let y = 0; y < h; y++) {
    const lt = y * w * 4;
    const rt = (y * w + (w - 1)) * 4;
    br += rgba[lt] + rgba[rt];
    bg += rgba[lt + 1] + rgba[rt + 1];
    bb += rgba[lt + 2] + rgba[rt + 2];
    bCount += 2;
  }
  br /= Math.max(1, bCount);
  bg /= Math.max(1, bCount);
  bb /= Math.max(1, bCount);

  for (let y = 0; y < h; y++) {
    const dy = (y / Math.max(1, h - 1) - 0.52) / 0.42;
    for (let x = 0; x < w; x++) {
      const dx = (x / Math.max(1, w - 1) - 0.5) / 0.36;
      const i = y * w + x;
      const r = rgba[i * 4];
      const g = rgba[i * 4 + 1];
      const b = rgba[i * 4 + 2];
      const distBg = Math.hypot(r - br, g - bg, b - bb) / 220;
      const center = Math.exp(-0.5 * (dx * dx + dy * dy));
      const detail = smoothstep(0.015, 0.14, grad[i]);
      const subjectScore = clamp01(center * (0.45 + 0.75 * distBg + 0.35 * detail));
      prob[i] =
        target === 'background'
          ? 1 - smoothstep(0.22, 0.62, subjectScore)
          : smoothstep(0.28, 0.65, subjectScore);
    }
  }
  return refineMaskEdgeAware(prob, luma, w, h, 3, 0.08);
}

// ============================================================================
// Polygon Rasterization for MediaPipe Face Landmarks
// ============================================================================

function buildOrderedPolygon(connections: Array<{ start: number; end: number }>): number[] {
  if (!connections.length) return [];
  const adj = new Map<number, number[]>();
  for (const c of connections) {
    const a = adj.get(c.start) ?? [];
    a.push(c.end);
    adj.set(c.start, a);
    const b = adj.get(c.end) ?? [];
    b.push(c.start);
    adj.set(c.end, b);
  }
  const start = connections[0].start;
  const poly: number[] = [start];
  const visited = new Set<number>([start]);
  let curr = start;
  while (poly.length < adj.size) {
    const nexts = (adj.get(curr) ?? []).filter((n) => !visited.has(n));
    if (nexts.length === 0) break;
    curr = nexts[0];
    visited.add(curr);
    poly.push(curr);
  }
  return poly;
}

function fillLandmarkPolygons(
  w: number,
  h: number,
  faces: Array<Array<{ x: number; y: number }>>,
  contours: Array<Array<{ start: number; end: number }>>,
  growPx = 0,
): Float32Array {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = '#fff';
  ctx.strokeStyle = '#fff';
  ctx.lineWidth = Math.max(0, growPx * 2);
  ctx.lineJoin = 'round';

  for (const lm of faces) {
    for (const conn of contours) {
      const order = buildOrderedPolygon(conn);
      if (order.length < 3) continue;
      ctx.beginPath();
      order.forEach((idx, pos) => {
        const pt = lm[idx];
        if (!pt) return;
        const px = pt.x * w;
        const py = pt.y * h;
        if (pos === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      });
      ctx.closePath();
      ctx.fill();
      if (growPx > 0) ctx.stroke();
    }
  }

  const rgba = ctx.getImageData(0, 0, w, h).data;
  const out = new Float32Array(w * h);
  for (let i = 0; i < out.length; i++) out[i] = rgba[i * 4] / 255;
  c.width = 0;
  c.height = 0;
  return out;
}

// ============================================================================
// Main Smart Masking Entry Point (MediaPipe + Offline CV Hybrid)
// ============================================================================

export interface SmartMaskResult {
  w: number;
  h: number;
  data: Uint8Array;
  engine: MaskSourceEngine;
  coverage: number;
  fallbackUsed: boolean;
}

const HUMAN_MULTICLASS_TARGETS = new Set<MaskTarget>([
  'person',
  'face_skin',
  'body_skin',
  'hair',
  'clothes',
  'accessories',
  'background',
  'subject',
]);

const FACE_LANDMARK_TARGETS = new Set<MaskTarget>(['eyes', 'eyebrows', 'lips', 'teeth']);

const DEEPLAB_CLASS_IDS: Partial<Record<MaskTarget, number[]>> = {
  animal: [3, 8, 10, 12, 13, 17],
  bird: [3],
  cat: [8],
  cow: [10],
  dog: [12],
  horse: [13],
  sheep: [17],
  vehicle: [1, 2, 4, 6, 7, 14, 19],
  furniture: [9, 11, 18],
  indoor_objects: [5, 16, 20],
  subject: [1, 2, 3, 4, 6, 7, 8, 10, 12, 13, 14, 15, 16, 17, 19],
  person: [15],
};

export async function computeSmartMask(
  target: MaskTarget,
  sourceCanvas: HTMLCanvasElement,
  maxDim = 320,
): Promise<SmartMaskResult> {
  const work = getWorkImage(sourceCanvas, maxDim);
  const { w, h, rgba, luma, canvas } = work;

  try {
    // 1. Facial landmark precision masks (Eyes, Eyebrows, Lips, Teeth)
    if (FACE_LANDMARK_TARGETS.has(target)) {
      const landmarker = await getFaceLandmarker();
      if (landmarker) {
        const { mp } = await getVisionFileset();
        const res = landmarker.detect(canvas);
        const faces = res?.faceLandmarks ?? [];
        if (faces.length > 0) {
          let prob: Float32Array;
          if (target === 'eyes') {
            prob = fillLandmarkPolygons(
              w,
              h,
              faces,
              [mp.FaceLandmarker.FACE_LANDMARKS_LEFT_EYE, mp.FaceLandmarker.FACE_LANDMARKS_RIGHT_EYE],
              1.5,
            );
          } else if (target === 'eyebrows') {
            prob = fillLandmarkPolygons(
              w,
              h,
              faces,
              [
                mp.FaceLandmarker.FACE_LANDMARKS_LEFT_EYEBROW,
                mp.FaceLandmarker.FACE_LANDMARKS_RIGHT_EYEBROW,
              ],
              1.2,
            );
          } else if (target === 'lips') {
            prob = fillLandmarkPolygons(w, h, faces, [mp.FaceLandmarker.FACE_LANDMARKS_LIPS], 0.8);
          } else {
            // Teeth: inner mouth region modulated by bright low-saturation pixels
            const mouth = fillLandmarkPolygons(
              w,
              h,
              faces,
              [mp.FaceLandmarker.FACE_LANDMARKS_LIPS],
              0,
            );
            prob = new Float32Array(w * h);
            for (let i = 0; i < prob.length; i++) {
              if (mouth[i] < 0.2) continue;
              const [, sat, l] = rgbToHslQuick(rgba[i * 4], rgba[i * 4 + 1], rgba[i * 4 + 2]);
              prob[i] = mouth[i] * smoothstep(0.45, 0.72, l) * smoothstep(0.32, 0.08, sat);
            }
          }
          const refined = refineMaskEdgeAware(prob, luma, w, h, 1, 0.08);
          const bytes = floatMaskToBytes(refined);
          const cov = maskCoverage(bytes);
          if (cov > 0.0005) {
            return { w, h, data: bytes, engine: 'mediapipe-face', coverage: cov, fallbackUsed: false };
          }
        }
      }
    }

    // 2. Human multiclass parsing (Face skin, Body skin, Hair, Clothes, Accessories, Person, Background)
    if (HUMAN_MULTICLASS_TARGETS.has(target)) {
      const seg = await getHumanSegmenter();
      if (seg) {
        const res = seg.segment(canvas);
        const catMask = res?.categoryMask;
        const confMasks = res?.confidenceMasks;
        if (confMasks && confMasks.length >= 6) {
          // 0=bg, 1=hair, 2=body-skin, 3=face-skin, 4=clothes, 5=accessories
          const mw = confMasks[0].width;
          const mh = confMasks[0].height;
          const combined = new Float32Array(mw * mh);
          const getC = (idx: number) => confMasks[idx].getAsFloat32Array();
          if (target === 'hair') {
            combined.set(getC(1));
          } else if (target === 'body_skin') {
            combined.set(getC(2));
          } else if (target === 'face_skin') {
            combined.set(getC(3));
          } else if (target === 'clothes') {
            combined.set(getC(4));
          } else if (target === 'accessories') {
            combined.set(getC(5));
          } else if (target === 'person' || target === 'subject') {
            const bg = getC(0);
            for (let i = 0; i < combined.length; i++) combined[i] = clamp01(1 - bg[i]);
          } else if (target === 'background') {
            combined.set(getC(0));
          }
          const upscaled = resampleFloatMask(combined, mw, mh, w, h, false);
          catMask?.close?.();
          for (const cm of confMasks) cm.close?.();

          const refined = refineMaskEdgeAware(upscaled, luma, w, h, 3, 0.075);
          const bytes = floatMaskToBytes(refined);
          const cov = maskCoverage(bytes);
          // For 'subject' or 'background', accept if human found; otherwise try DeepLab for animals/objects
          const isHumanDetected =
            target === 'background' ? cov < 0.985 : cov > 0.015;
          if (isHumanDetected) {
            return { w, h, data: bytes, engine: 'mediapipe-human', coverage: cov, fallbackUsed: false };
          }
        } else if (catMask) {
          catMask.close?.();
        }
      }
    }

    // 3. DeepLab v3 21-class scene, animal & surroundings segmentation
    const classIds = DEEPLAB_CLASS_IDS[target];
    if (classIds && classIds.length > 0) {
      const seg = await getSceneSegmenter();
      if (seg) {
        const res = seg.segment(canvas);
        const catMask = res?.categoryMask;
        if (catMask) {
          const mw = catMask.width;
          const mh = catMask.height;
          const raw = catMask.getAsUint8Array();
          const idSet = new Set(classIds);
          const bin = new Float32Array(mw * mh);
          for (let i = 0; i < raw.length; i++) {
            bin[i] = idSet.has(raw[i]) ? 1 : 0;
          }
          catMask.close?.();
          const upscaled = resampleFloatMask(bin, mw, mh, w, h, false);
          const refined = refineMaskEdgeAware(upscaled, luma, w, h, 3, 0.075);
          const bytes = floatMaskToBytes(refined);
          const cov = maskCoverage(bytes);
          if (cov > 0.008) {
            return { w, h, data: bytes, engine: 'mediapipe-scene', coverage: cov, fallbackUsed: false };
          }
        }
      }
    }

    // Also allow 'background' to invert DeepLab scene objects if no person was found
    if (target === 'background') {
      const seg = await getSceneSegmenter();
      if (seg) {
        const res = seg.segment(canvas);
        const catMask = res?.categoryMask;
        if (catMask) {
          const mw = catMask.width;
          const mh = catMask.height;
          const raw = catMask.getAsUint8Array();
          const bin = new Float32Array(mw * mh);
          for (let i = 0; i < raw.length; i++) {
            bin[i] = raw[i] === 0 ? 1 : 0;
          }
          catMask.close?.();
          const upscaled = resampleFloatMask(bin, mw, mh, w, h, false);
          const refined = refineMaskEdgeAware(upscaled, luma, w, h, 3, 0.075);
          const bytes = floatMaskToBytes(refined);
          const cov = maskCoverage(bytes);
          if (cov < 0.985) {
            return { w, h, data: bytes, engine: 'mediapipe-scene', coverage: cov, fallbackUsed: false };
          }
        }
      }
    }

    // 4. Instant 100% offline edge-aware CV engine (scenery + fallback)
    const cvProb = computeOfflineCvMask(target, rgba, luma, w, h);
    const bytes = floatMaskToBytes(cvProb);
    return {
      w,
      h,
      data: bytes,
      engine: 'cv-local',
      coverage: maskCoverage(bytes),
      fallbackUsed:
        HUMAN_MULTICLASS_TARGETS.has(target) ||
        FACE_LANDMARK_TARGETS.has(target) ||
        Boolean(DEEPLAB_CLASS_IDS[target]),
    };
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

// ============================================================================
// Parametric Mask Rasterizers (Linear, Radial, Luminance Range, Color Range)
// ============================================================================

function rasterizeLinear(p: LinearMaskParams, w: number, h: number): Uint8Array {
  const out = new Uint8Array(w * h);
  const dx = p.x1 - p.x0;
  const dy = p.y1 - p.y0;
  const denom = Math.max(1e-5, dx * dx + dy * dy);
  for (let y = 0; y < h; y++) {
    const yn = (y + 0.5) / h;
    for (let x = 0; x < w; x++) {
      const xn = (x + 0.5) / w;
      const t = clamp01(((xn - p.x0) * dx + (yn - p.y0) * dy) / denom);
      // Smooth cubic falloff from 1 at (x0,y0) to 0 at (x1,y1)
      const val = 1 - t * t * (3 - 2 * t);
      out[y * w + x] = Math.round(val * 255);
    }
  }
  return out;
}

function rasterizeRadial(p: RadialMaskParams, w: number, h: number): Uint8Array {
  const out = new Uint8Array(w * h);
  const rad = (p.angle * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const rx = Math.max(0.02, p.rx);
  const ry = Math.max(0.02, p.ry);
  const inner = Math.max(0, 1 - clamp01(p.feather / 100));
  for (let y = 0; y < h; y++) {
    const yn = (y + 0.5) / h;
    const dy = yn - p.cy;
    for (let x = 0; x < w; x++) {
      const xn = (x + 0.5) / w;
      const dx = xn - p.cx;
      const ux = (dx * cos + dy * sin) / rx;
      const uy = (-dx * sin + dy * cos) / ry;
      const d = Math.hypot(ux, uy);
      const v = 1 - smoothstep(inner, 1.0, d);
      out[y * w + x] = Math.round(v * 255);
    }
  }
  return out;
}

function rasterizeLuminanceRange(
  p: LuminanceRangeParams,
  luma: Float32Array,
  w: number,
  h: number,
): Uint8Array {
  const out = new Uint8Array(w * h);
  const lo = Math.min(p.min, p.max) / 100;
  const hi = Math.max(p.min, p.max) / 100;
  const f = Math.max(0.01, p.feather / 100);
  for (let i = 0; i < out.length; i++) {
    const l = luma[i];
    const up = lo <= 0.001 ? 1 : smoothstep(lo - f, lo + f * 0.25, l);
    const dn = hi >= 0.999 ? 1 : 1 - smoothstep(hi - f * 0.25, hi + f, l);
    out[i] = Math.round(clamp01(up * dn) * 255);
  }
  return out;
}

function rasterizeColorRange(
  p: ColorRangeParams,
  rgba: Uint8ClampedArray,
  w: number,
  h: number,
): Uint8Array {
  const out = new Uint8Array(w * h);
  const [th, ts, tl] = rgbToHslQuick(p.r, p.g, p.b);
  const tolHue = (p.tolerance / 100) * 65 + 4;
  const featHue = (p.feather / 100) * 45 + 3;
  const targetIsNeutral = ts < 0.14;

  for (let i = 0; i < out.length; i++) {
    const r = rgba[i * 4];
    const g = rgba[i * 4 + 1];
    const b = rgba[i * 4 + 2];
    if (targetIsNeutral) {
      const dist = Math.hypot(r - p.r, g - p.g, b - p.b) / 255;
      const t = (p.tolerance / 100) * 0.45 + 0.04;
      const f = (p.feather / 100) * 0.3 + 0.02;
      out[i] = Math.round((1 - smoothstep(t, t + f, dist)) * 255);
    } else {
      const [hue, sat, l] = rgbToHslQuick(r, g, b);
      let dh = Math.abs(hue - th);
      if (dh > 180) dh = 360 - dh;
      const hueW = 1 - smoothstep(tolHue, tolHue + featHue, dh);
      const satW = smoothstep(0.05, 0.22, sat);
      const lumaDiff = Math.abs(l - tl);
      const lumaW = 1 - smoothstep(0.45 + (p.tolerance / 100) * 0.4, 0.95, lumaDiff);
      out[i] = Math.round(clamp01(hueW * satW * lumaW) * 255);
    }
  }
  return out;
}

export function sampleImageColorAt(
  canvas: HTMLCanvasElement,
  normX: number,
  normY: number,
): { r: number; g: number; b: number } {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx || canvas.width === 0 || canvas.height === 0) {
    return { r: 128, g: 128, b: 128 };
  }
  const x = Math.max(0, Math.min(canvas.width - 1, Math.round(normX * (canvas.width - 1))));
  const y = Math.max(0, Math.min(canvas.height - 1, Math.round(normY * (canvas.height - 1))));
  const rad = 2;
  const x0 = Math.max(0, x - rad);
  const y0 = Math.max(0, y - rad);
  const sw = Math.min(canvas.width - x0, rad * 2 + 1);
  const sh = Math.min(canvas.height - y0, rad * 2 + 1);
  const data = ctx.getImageData(x0, y0, sw, sh).data;
  let r = 0;
  let g = 0;
  let b = 0;
  const count = Math.max(1, sw * sh);
  for (let i = 0; i < data.length; i += 4) {
    r += data[i];
    g += data[i + 1];
    b += data[i + 2];
  }
  return { r: Math.round(r / count), g: Math.round(g / count), b: Math.round(b / count) };
}

// ============================================================================
// Pack up to 8 Enabled Masks into 2 RGBA Textures (GPU-ready!)
// ============================================================================

export interface PackedMaskTextures {
  tex0: { w: number; h: number; data: Uint8Array } | null;
  tex1: { w: number; h: number; data: Uint8Array } | null;
  count: number;
}

export function packMasksToRgba(
  masks: MaskItem[],
  sourceCanvas: HTMLCanvasElement,
  photoId: string,
  maxDim = 384,
): PackedMaskTextures {
  const active = masks.filter((m) => m.enabled).slice(0, 8);
  if (active.length === 0 || sourceCanvas.width === 0 || sourceCanvas.height === 0) {
    return { tex0: null, tex1: null, count: 0 };
  }

  const sw = sourceCanvas.width;
  const sh = sourceCanvas.height;
  const scale = Math.min(1, maxDim / Math.max(sw, sh));
  const w = Math.max(32, Math.round(sw * scale));
  const h = Math.max(32, Math.round(sh * scale));

  // Lazily grab downscaled rgba/luma only if any parametric range mask is enabled
  const needPixels = active.some(
    (m) => m.target === 'luminance_range' || m.target === 'color_range',
  );
  let rgba: Uint8ClampedArray | null = null;
  let luma: Float32Array | null = null;
  if (needPixels) {
    const work = getWorkImage(sourceCanvas, maxDim);
    rgba = work.rgba;
    luma = work.luma;
    work.canvas.width = 0;
    work.canvas.height = 0;
  }

  const tex0Data = new Uint8Array(w * h * 4);
  const tex1Data = active.length > 4 ? new Uint8Array(w * h * 4) : null;

  active.forEach((mask, idx) => {
    let alpha: Uint8Array;
    if (mask.target === 'linear' && mask.linear) {
      alpha = rasterizeLinear(mask.linear, w, h);
    } else if (mask.target === 'radial' && mask.radial) {
      alpha = rasterizeRadial(mask.radial, w, h);
    } else if (mask.target === 'luminance_range' && mask.lumaRange && luma) {
      alpha = rasterizeLuminanceRange(mask.lumaRange, luma, w, h);
    } else if (mask.target === 'color_range' && mask.colorRange && rgba) {
      alpha = rasterizeColorRange(mask.colorRange, rgba, w, h);
    } else {
      const cached = getCachedMaskRaster(photoId, mask.id);
      if (cached && cached.w > 0 && cached.h > 0) {
        if (cached.w === w && cached.h === h) {
          alpha = cached.data;
        } else {
          const rs = resampleFloatMask(cached.data, cached.w, cached.h, w, h, true);
          alpha = floatMaskToBytes(rs);
        }
      } else {
        alpha = new Uint8Array(w * h);
      }
    }

    // Apply feather blur on AI/CV/range masks (radial & linear already encode smooth feather)
    if (
      mask.target !== 'linear' &&
      mask.target !== 'radial' &&
      mask.feather > 2
    ) {
      const blurR = Math.round((mask.feather / 100) * (Math.max(w, h) / 42));
      if (blurR >= 1) alpha = boxBlurAlpha(alpha, w, h, blurR);
    }

    const dst = idx < 4 ? tex0Data : tex1Data!;
    const ch = idx % 4;
    for (let i = 0; i < w * h; i++) {
      dst[i * 4 + ch] = alpha[i];
    }
  });

  return {
    tex0: { w, h, data: tex0Data },
    tex1: tex1Data ? { w, h, data: tex1Data } : null,
    count: active.length,
  };
}

// ============================================================================
// Single-Pass Subject & Skin Detection for Smart Exposure Metering
// ============================================================================

export interface SubjectAndSkinMasks {
  w: number;
  h: number;
  kind: 'human' | 'animal' | 'object' | 'none';
  label: string;
  subjectMask: Float32Array | null;
  faceSkinMask: Float32Array | null;
  bodySkinMask: Float32Array | null;
  backgroundMask: Float32Array | null;
  engine: 'ai';
}

const DEEPLAB_LABELS: Record<number, { kind: 'animal' | 'object'; label: string }> = {
  1: { kind: 'object', label: 'Plane' },
  2: { kind: 'object', label: 'Bicycle' },
  3: { kind: 'animal', label: 'Bird' },
  4: { kind: 'object', label: 'Boat' },
  5: { kind: 'object', label: 'Bottle' },
  6: { kind: 'object', label: 'Bus' },
  7: { kind: 'object', label: 'Car' },
  8: { kind: 'animal', label: 'Cat' },
  9: { kind: 'object', label: 'Chair' },
  10: { kind: 'animal', label: 'Cow' },
  11: { kind: 'object', label: 'Table' },
  12: { kind: 'animal', label: 'Dog' },
  13: { kind: 'animal', label: 'Horse' },
  14: { kind: 'object', label: 'Motorbike' },
  16: { kind: 'object', label: 'Plant' },
  17: { kind: 'animal', label: 'Sheep' },
  18: { kind: 'object', label: 'Sofa' },
  19: { kind: 'object', label: 'Train' },
  20: { kind: 'object', label: 'Screen' },
};

function meanCoverage(mask: Float32Array): number {
  let sum = 0;
  for (let i = 0; i < mask.length; i++) sum += mask[i];
  return mask.length > 0 ? sum / mask.length : 0;
}

/**
 * Runs MediaPipe human multiclass segmentation once (returning person, face_skin,
 * body_skin, and background together). If no person is present, falls back to a
 * single DeepLab v3 pass to detect animals or prominent foreground objects.
 */
export async function detectSubjectAndSkinMasks(
  sourceCanvas: HTMLCanvasElement,
  maxDim = 160,
): Promise<SubjectAndSkinMasks | null> {
  const work = getWorkImage(sourceCanvas, maxDim);
  const { w, h, canvas } = work;

  try {
    // 1. Human multiclass pass (0=bg, 1=hair, 2=body-skin, 3=face-skin, 4=clothes, 5=accessories)
    const humanSeg = await getHumanSegmenter();
    if (humanSeg) {
      const res = humanSeg.segment(canvas);
      const catMask = res?.categoryMask;
      const confMasks = res?.confidenceMasks;
      if (confMasks && confMasks.length >= 6) {
        const mw = confMasks[0].width;
        const mh = confMasks[0].height;
        const bgRaw = confMasks[0].getAsFloat32Array();
        const bodyRaw = confMasks[2].getAsFloat32Array();
        const faceRaw = confMasks[3].getAsFloat32Array();

        const personRaw = new Float32Array(mw * mh);
        for (let i = 0; i < personRaw.length; i++) personRaw[i] = clamp01(1 - bgRaw[i]);

        const bgCopy = new Float32Array(bgRaw);
        const bodyCopy = new Float32Array(bodyRaw);
        const faceCopy = new Float32Array(faceRaw);

        catMask?.close?.();
        for (const cm of confMasks) cm.close?.();

        const personMask = resampleFloatMask(personRaw, mw, mh, w, h, false);
        const personCov = meanCoverage(personMask);

        if (personCov >= 0.025 && personCov <= 0.98) {
          const faceSkinMask = resampleFloatMask(faceCopy, mw, mh, w, h, false);
          const bodySkinMask = resampleFloatMask(bodyCopy, mw, mh, w, h, false);
          const backgroundMask = resampleFloatMask(bgCopy, mw, mh, w, h, false);
          return {
            w,
            h,
            kind: 'human',
            label: meanCoverage(faceSkinMask) >= 0.004 ? 'Portrait' : 'Person',
            subjectMask: personMask,
            faceSkinMask: meanCoverage(faceSkinMask) >= 0.002 ? faceSkinMask : null,
            bodySkinMask: meanCoverage(bodySkinMask) >= 0.004 ? bodySkinMask : null,
            backgroundMask,
            engine: 'ai',
          };
        }
      } else {
        catMask?.close?.();
      }
    }

    // 2. DeepLab v3 pass for animals and foreground objects
    const sceneSeg = await getSceneSegmenter();
    if (sceneSeg) {
      const res = sceneSeg.segment(canvas);
      const catMask = res?.categoryMask;
      if (catMask) {
        const mw = catMask.width;
        const mh = catMask.height;
        const raw = catMask.getAsUint8Array();
        const counts = new Int32Array(21);
        for (let i = 0; i < raw.length; i++) {
          const id = raw[i];
          if (id >= 0 && id < 21) counts[id]++;
        }

        // Check if DeepLab found a person (class 15) missed by the selfie model
        let bestId = 0;
        let bestCount = 0;
        for (let id = 1; id < 21; id++) {
          if (counts[id] > bestCount) {
            bestCount = counts[id];
            bestId = id;
          }
        }

        if (bestId === 15 && bestCount / raw.length >= 0.02) {
          const bin = new Float32Array(mw * mh);
          const bg = new Float32Array(mw * mh);
          for (let i = 0; i < raw.length; i++) {
            bin[i] = raw[i] === 15 ? 1 : 0;
            bg[i] = raw[i] === 0 ? 1 : 0;
          }
          catMask.close?.();
          return {
            w,
            h,
            kind: 'human',
            label: 'Person',
            subjectMask: resampleFloatMask(bin, mw, mh, w, h, false),
            faceSkinMask: null,
            bodySkinMask: null,
            backgroundMask: resampleFloatMask(bg, mw, mh, w, h, false),
            engine: 'ai',
          };
        }

        const meta = DEEPLAB_LABELS[bestId];
        if (meta && bestCount / raw.length >= 0.015) {
          const targetIds = new Set<number>();
          if (meta.kind === 'animal') {
            [3, 8, 10, 12, 13, 17].forEach((id) => {
              if (counts[id] / raw.length >= 0.008) targetIds.add(id);
            });
          } else {
            targetIds.add(bestId);
          }
          const bin = new Float32Array(mw * mh);
          const bg = new Float32Array(mw * mh);
          for (let i = 0; i < raw.length; i++) {
            bin[i] = targetIds.has(raw[i]) ? 1 : 0;
            bg[i] = raw[i] === 0 ? 1 : 0;
          }
          catMask.close?.();
          return {
            w,
            h,
            kind: meta.kind,
            label: meta.label,
            subjectMask: resampleFloatMask(bin, mw, mh, w, h, false),
            faceSkinMask: null,
            bodySkinMask: null,
            backgroundMask: resampleFloatMask(bg, mw, mh, w, h, false),
            engine: 'ai',
          };
        }

        catMask.close?.();
      }
    }

    return null;
  } catch {
    return null;
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}
