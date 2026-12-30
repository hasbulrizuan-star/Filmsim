export const MAX_EDGE_PX = 4096;
export const PREVIEW_MAX_EDGE_PX = 2048;
export const THUMB_MAX_EDGE_PX = 180;

export interface LinearHdrBuffer {
  width: number;
  height: number;
  /** Linear RGBA float pixels (1.0 = sensor white clip, >1.0 = unclipped highlight headroom). */
  data: Float32Array;
  peak: number;
}

/**
 * Adaptive preview / live-edit resolution cap so zooming and slider pulls stay sharp
 * while keeping mobile WebView memory safely bounded.
 */
export function getPreviewMaxEdgePx(): number {
  if (typeof window === 'undefined') return PREVIEW_MAX_EDGE_PX;
  const native = window.filmsimNative;
  if (native?.isDesktop || native?.isNative) return 2560;
  const isMobile =
    typeof navigator !== 'undefined' &&
    /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent);
  return isMobile ? 2048 : 2560;
}

export function getEditHdrMaxEdgePx(): number {
  if (typeof window === 'undefined') return 2048;
  const native = window.filmsimNative;
  if (native?.isDesktop) return 2560;
  if (native?.isNative) return 2048;
  const isMobile =
    typeof navigator !== 'undefined' &&
    /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent);
  return isMobile ? 1800 : 2560;
}

export interface FilmsimNativeBridge {
  isNative: boolean;
  isDesktop: boolean;
  platform: string;
  maxEdgePx?: number;
  saveFile?: (
    filename: string,
    data: Uint8Array,
    mimeType?: string,
  ) => Promise<{ saved: boolean; cancelled?: boolean; path?: string; filename?: string; error?: string }>;
  chooseSaveDir?: () => Promise<string | null>;
  saveFileToDir?: (
    dir: string,
    filename: string,
    data: Uint8Array,
    mimeType?: string,
  ) => Promise<{ saved: boolean; path?: string; filename?: string; error?: string }>;
  openFiles?: () => Promise<Array<{ name: string; data: Uint8Array; mimeType: string }>>;
}

declare global {
  interface Window {
    filmsimNative?: FilmsimNativeBridge;
  }
}

let cachedMaxEdgePx: number | null = null;

/**
 * Adaptive export edge cap:
 * - Native desktop: up to 12288px (capped by GPU MAX_TEXTURE_SIZE)
 * - Capacitor Android (.apk with largeHeap): up to 8192px
 * - Web desktop (all browsers, incl. Safari/Firefox): up to 8192px
 * - Mobile web browsers: up to 6144px (preserves full 24MP 6000x4000); 4096px only on <= 2 GB RAM
 */
export function getMaxEdgePx(): number {
  if (cachedMaxEdgePx !== null) return cachedMaxEdgePx;
  if (typeof window === 'undefined') return MAX_EDGE_PX;

  const native = window.filmsimNative;
  let desired = MAX_EDGE_PX;

  if (native?.maxEdgePx && native.maxEdgePx >= MAX_EDGE_PX) {
    desired = Math.min(16384, native.maxEdgePx);
  } else if (native?.isDesktop) {
    desired = 12288;
  } else if (native?.isNative) {
    desired = 8192;
  } else {
    const isMobile =
      typeof navigator !== 'undefined' &&
      /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent);
    const devMem =
      typeof navigator !== 'undefined'
        ? (navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 0
        : 0;
    if (!isMobile) {
      desired = 8192;
    } else if (devMem === 0 || devMem > 2) {
      desired = 6144;
    }
  }

  try {
    const probe = document.createElement('canvas');
    const gl = probe.getContext('webgl2') || probe.getContext('webgl');
    if (gl) {
      const texMax = gl.getParameter(gl.MAX_TEXTURE_SIZE) as number;
      if (typeof texMax === 'number' && texMax >= 2048) {
        desired = Math.min(desired, texMax);
      }
      const lose = gl.getExtension('WEBGL_lose_context');
      lose?.loseContext();
    }
    probe.width = 0;
    probe.height = 0;
  } catch {
    // Fall back to desired value
  }

  cachedMaxEdgePx = Math.max(MAX_EDGE_PX, desired);
  return cachedMaxEdgePx;
}

export type Vec3 = [number, number, number];
export type Mat3 = [
  number, number, number,
  number, number, number,
  number, number, number,
];

export type FilmProfileId =
  | 'natural'
  | 'classic-chrome'
  | 'velvia-50'
  | 'portra-400'
  | 'gold-200'
  | 'cinestill-800t'
  | 'acros-100'
  | 'trix-400'
  | 'nostalgic-neg';

export interface FilmProfile {
  id: FilmProfileId;
  name: string;
  shortName: string;
  iso: string;
  matrix: Mat3;
  toe: Vec3;
  gamma: Vec3;
  shoulder: Vec3;
  dMin: Vec3;
  dMax: Vec3;
  saturation: number;
  isMono: boolean;
  monoWeights: Vec3;
  defaultHalation: number;
  defaultGrain: number;
  grainScale: number;
  swatch: [string, string];
}

export type CurveChannel = 'rgb' | 'r' | 'g' | 'b';
export type CurvePoint = [number, number];

export interface ToneCurveData {
  rgb: CurvePoint[];
  r: CurvePoint[];
  g: CurvePoint[];
  b: CurvePoint[];
}

export type HslChannel =
  | 'red'
  | 'orange'
  | 'yellow'
  | 'green'
  | 'aqua'
  | 'blue'
  | 'purple'
  | 'magenta';

export interface HslShift {
  h: number; // -100..+100
  s: number; // -100..+100
  l: number; // -100..+100
}

export type HslMixData = Record<HslChannel, HslShift>;

export interface GradeWheel {
  h: number; // 0..360
  s: number; // 0..100
  l: number; // -100..+100
}

export interface ColorGradingData {
  shadows: GradeWheel;
  midtones: GradeWheel;
  highlights: GradeWheel;
  balance: number; // -100..+100
}

export type AspectPreset =
  | 'original'
  | 'free'
  | '1:1'
  | '4:5'
  | '3:4'
  | '2:3'
  | '16:9'
  | '9:16';

export interface CropData {
  x: number; // 0..1 normalized left
  y: number; // 0..1 normalized top
  w: number; // 0..1 normalized width
  h: number; // 0..1 normalized height
  aspect: AspectPreset;
  rotation90: 0 | 90 | 180 | 270;
  straighten: number; // -45..+45 degrees
  flipX: boolean;
  flipY: boolean;
}

export interface Adjustments {
  /** Film & LUT blend strength (0..100) */
  strength: number;
  // Light
  exposure: number; // -4.0..+4.0 EV
  contrast: number; // -50..+50
  highlights: number; // -100..+100
  shadows: number; // -100..+100
  whites: number; // -100..+100
  blacks: number; // -100..+100
  toneCurve: ToneCurveData;
  // Color
  warmth: number; // -100..+100
  tint: number; // -100..+100
  vibrance: number; // -100..+100
  saturation: number; // -100..+100
  isBlackAndWhite: boolean;
  hsl: HslMixData;
  grading: ColorGradingData;
  // Effects
  texture: number; // -100..+100
  clarity: number; // -100..+100
  dehaze: number; // -100..+100
  grain: number; // 0..100
  halation: number; // 0..100
  bloom: number; // 0..100
  bokeh: number; // 0..100
  vignette: number; // 0..100
  vignetteMidpoint: number; // 0..100
  vignetteFeather: number; // 0..100
  // Detail
  sharpen: number; // 0..100
  noiseReduction: number; // 0..100
  colorNoiseReduction: number; // 0..100
  deepDenoise?: number; // 0..100 — PureRAW-style multi-scale patch NLM + chroma outlier denoise
  pureDetail?: number; // 0..100 — Multi-scale halo-clamped deconvolution-style sharpening
  // Optics
  lensDistortion: number; // -100..+100
  chromaticAberration: number; // 0..100
}

export interface AutoBase {
  ev: number;
  wbGain: Vec3;
  warmth: number;
  shadowLift: number;
  highlightRecovery: number;
}

export type SceneKind =
  | 'portrait'
  | 'animal'
  | 'object'
  | 'backlit'
  | 'night_lights'
  | 'low_key'
  | 'high_key'
  | 'bright_sun'
  | 'landscape'
  | 'balanced';

export type SubjectCategory = 'human' | 'animal' | 'object' | 'scenery';

export type SkinToneCategory =
  | 'deep'
  | 'dark'
  | 'tan'
  | 'light-medium'
  | 'light'
  | 'very-light';

export interface SkinToneAnalysis {
  category: SkinToneCategory;
  label: string;
  itaDeg: number;
  measuredL: number;
  targetL: number;
  coverage: number;
}

export interface LightSourceMark {
  x: number;
  y: number;
  r: number;
  kind: 'sun' | 'lamp' | 'sky';
}

export interface SubjectBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface DetectedSubject {
  label: string;
  kind: SubjectCategory;
  box: SubjectBox;
  confidence?: number;
}

export interface SceneAnalysis {
  scene: SceneKind;
  sceneLabel: string;
  explanation: string;
  subjectBox: SubjectBox | null;
  skinBox?: SubjectBox | null;
  subjects?: DetectedSubject[];
  lightSources: LightSourceMark[];
  subjectLuma: number;
  targetLuma: number;
  ignoredLightPercent: number;
  subjectType?: SubjectCategory;
  subjectDetail?: string;
  skinTone?: SkinToneAnalysis | null;
  meterEngine?: 'llm' | 'ai' | 'local';
}

export interface LutData {
  id: string;
  title: string;
  fileName: string;
  size: number;
  sourceType: '1D' | '3D';
  data: Float32Array;
  rgba3d: Uint8Array;
  atlas: Uint8Array;
  atlasCols: number;
  atlasRows: number;
  atlasWidth: number;
  atlasHeight: number;
}

export type MaskTarget =
  // Human & Parts
  | 'person'
  | 'face_skin'
  | 'body_skin'
  | 'hair'
  | 'clothes'
  | 'accessories'
  | 'eyes'
  | 'eyebrows'
  | 'lips'
  | 'teeth'
  // Animals
  | 'animal'
  | 'cat'
  | 'dog'
  | 'bird'
  | 'horse'
  | 'sheep'
  | 'cow'
  // Scenery
  | 'sky'
  | 'water'
  | 'foliage'
  | 'ground'
  | 'architecture'
  | 'background'
  // Surroundings / Objects
  | 'subject'
  | 'vehicle'
  | 'furniture'
  | 'indoor_objects'
  // Manual & Parametric Ranges
  | 'brush'
  | 'linear'
  | 'radial'
  | 'luminance_range'
  | 'color_range';

export type MaskSourceEngine =
  | 'mediapipe-human'
  | 'mediapipe-face'
  | 'mediapipe-scene'
  | 'cv-local'
  | 'parametric'
  | 'manual';

export interface MaskAdjustments {
  exposure: number; // -4..+4 EV
  contrast: number; // -100..+100
  highlights: number; // -100..+100
  shadows: number; // -100..+100
  whites: number; // -100..+100
  blacks: number; // -100..+100
  warmth: number; // -100..+100
  tint: number; // -100..+100
  saturation: number; // -100..+100
  texture: number; // -100..+100
  clarity: number; // -100..+100
  dehaze: number; // -100..+100
}

export interface LinearMaskParams {
  x0: number; // 0..1 fully selected point
  y0: number;
  x1: number; // 0..1 zero point
  y1: number;
}

export interface RadialMaskParams {
  cx: number; // 0..1
  cy: number; // 0..1
  rx: number; // 0.02..1.2
  ry: number; // 0.02..1.2
  angle: number; // degrees
  feather: number; // 0..100
}

export interface LuminanceRangeParams {
  min: number; // 0..100
  max: number; // 0..100
  feather: number; // 0..50
}

export interface ColorRangeParams {
  r: number; // 0..255
  g: number; // 0..255
  b: number; // 0..255
  tolerance: number; // 5..100
  feather: number; // 0..60
}

export interface BrushMaskData {
  width: number;
  height: number;
  dataUrl: string;
}

export interface MaskItem {
  id: string;
  name: string;
  target: MaskTarget;
  enabled: boolean;
  inverted: boolean;
  amount: number; // 0..100
  feather: number; // 0..100
  sourceEngine?: MaskSourceEngine;
  adjustments: MaskAdjustments;
  linear?: LinearMaskParams;
  radial?: RadialMaskParams;
  lumaRange?: LuminanceRangeParams;
  colorRange?: ColorRangeParams;
  brush?: BrushMaskData;
}

export interface MaskPreset {
  id: string;
  name: string;
  builtIn?: boolean;
  description?: string;
  createdAt: number;
  items: Array<Omit<MaskItem, 'id' | 'brush' | 'sourceEngine'>>;
}

export interface GradingPreset {
  id: string;
  name: string;
  builtIn?: boolean;
  createdAt: number;
  grading: ColorGradingData;
}

export interface Recipe {
  profileId: FilmProfileId;
  lutId: string | null;
  lutStrength: number;
  adjustments: Adjustments;
  crop: CropData;
  masks?: MaskItem[];
}

export interface UserPreset {
  id: string;
  name: string;
  createdAt: number;
  autoBaseEnabled?: boolean;
  recipe: Omit<Recipe, 'crop'>;
}

export type ExportResizeOption = 'original' | '4096' | '2048' | '1080';
export type ExportThreadsOption = 'auto' | 1 | 2 | 4;

export interface ExportOptions {
  format: 'image/jpeg' | 'image/png';
  quality: number; // 60..100
  resize: ExportResizeOption;
  /** 'full' (default) decodes full-resolution RAW sensor data; 'preview' exports embedded JPEG preview. */
  rawMode?: 'full' | 'preview';
  /** Number of parallel RAW decode Web Workers ('auto' adapts to device cores & memory). */
  threads?: ExportThreadsOption;
}

export type PhotoStatus =
  | 'queued'
  | 'auto-adjusted'
  | 'processing'
  | 'done'
  | 'error';

export type RawSourceKind = 'none' | 'decoded' | 'embedded';

export interface PhotoMetadata {
  camera?: string;
  lens?: string;
  focalLength?: string;
  aperture?: string;
  shutter?: string;
  iso?: string;
  dateTaken?: string;
  format?: string;
  fileSizeBytes?: number;
}

export interface PhotoItem {
  id: string;
  name: string;
  file: File;
  exportBlob?: Blob;
  isRaw: boolean;
  rawSource: RawSourceKind;
  originalWidth: number;
  originalHeight: number;
  width: number;
  height: number;
  wasClamped: boolean;
  isBelowHd: boolean;
  thumbUrl: string;
  previewCanvas: HTMLCanvasElement;
  /** Optional linear floating-point RAW edit buffer (preserves 14-bit sensor dynamic range). */
  linearPreview?: LinearHdrBuffer;
  metadata?: PhotoMetadata;
  autoBase: AutoBase;
  autoBaseEnabled: boolean;
  autoEdited: boolean;
  sceneAnalysis: SceneAnalysis;
  recipe: Recipe;
  history: Recipe[];
  historyIndex: number;
  status: PhotoStatus;
  errorMessage?: string;
}

export interface ExportProgress {
  active: boolean;
  current: number;
  total: number;
  currentName: string;
  stage: 'rendering' | 'zipping' | 'saving' | 'done';
  percent?: number;
  etaSeconds?: number;
  threads?: number;
  minimized?: boolean;
  cancelled: boolean;
}

export interface ToastMessage {
  id: string;
  text: string;
  tone: 'info' | 'success' | 'warning' | 'error';
}

export const HSL_CHANNELS: Array<{ id: HslChannel; label: string; color: string; hueCenter: number }> = [
  { id: 'red', label: 'Red', color: '#e04f4f', hueCenter: 0 },
  { id: 'orange', label: 'Orange', color: '#e58a3c', hueCenter: 30 },
  { id: 'yellow', label: 'Yellow', color: '#e0c647', hueCenter: 58 },
  { id: 'green', label: 'Green', color: '#58b368', hueCenter: 118 },
  { id: 'aqua', label: 'Aqua', color: '#45b2b8', hueCenter: 180 },
  { id: 'blue', label: 'Blue', color: '#4c84e0', hueCenter: 222 },
  { id: 'purple', label: 'Purple', color: '#8f63d6', hueCenter: 272 },
  { id: 'magenta', label: 'Magenta', color: '#cf5ba6', hueCenter: 318 },
];

export function createDefaultToneCurve(): ToneCurveData {
  return {
    rgb: [[0, 0], [1, 1]],
    r: [[0, 0], [1, 1]],
    g: [[0, 0], [1, 1]],
    b: [[0, 0], [1, 1]],
  };
}

export function createDefaultHsl(): HslMixData {
  return {
    red: { h: 0, s: 0, l: 0 },
    orange: { h: 0, s: 0, l: 0 },
    yellow: { h: 0, s: 0, l: 0 },
    green: { h: 0, s: 0, l: 0 },
    aqua: { h: 0, s: 0, l: 0 },
    blue: { h: 0, s: 0, l: 0 },
    purple: { h: 0, s: 0, l: 0 },
    magenta: { h: 0, s: 0, l: 0 },
  };
}

export function createDefaultGrading(): ColorGradingData {
  return {
    shadows: { h: 215, s: 0, l: 0 },
    midtones: { h: 40, s: 0, l: 0 },
    highlights: { h: 38, s: 0, l: 0 },
    balance: 0,
  };
}

export const DEFAULT_CROP: CropData = {
  x: 0,
  y: 0,
  w: 1,
  h: 1,
  aspect: 'original',
  rotation90: 0,
  straighten: 0,
  flipX: false,
  flipY: false,
};

export function createDefaultAdjustments(): Adjustments {
  return {
    strength: 100,
    exposure: 0,
    contrast: 0,
    highlights: 0,
    shadows: 0,
    whites: 0,
    blacks: 0,
    toneCurve: createDefaultToneCurve(),
    warmth: 0,
    tint: 0,
    vibrance: 0,
    saturation: 0,
    isBlackAndWhite: false,
    hsl: createDefaultHsl(),
    grading: createDefaultGrading(),
    texture: 0,
    clarity: 0,
    dehaze: 0,
    grain: 0,
    halation: 0,
    bloom: 0,
    bokeh: 0,
    vignette: 0,
    vignetteMidpoint: 50,
    vignetteFeather: 65,
    sharpen: 0,
    noiseReduction: 0,
    colorNoiseReduction: 0,
    deepDenoise: 0,
    pureDetail: 0,
    lensDistortion: 0,
    chromaticAberration: 0,
  };
}

export const DEFAULT_ADJUSTMENTS: Adjustments = createDefaultAdjustments();

export const DEFAULT_AUTO_BASE: AutoBase = {
  ev: 0,
  wbGain: [1, 1, 1],
  warmth: 0,
  shadowLift: 0,
  highlightRecovery: 0,
};

export function cloneCrop(crop: CropData): CropData {
  return { ...crop };
}

export function cloneToneCurve(curve: ToneCurveData): ToneCurveData {
  return {
    rgb: curve.rgb.map((p) => [p[0], p[1]]),
    r: curve.r.map((p) => [p[0], p[1]]),
    g: curve.g.map((p) => [p[0], p[1]]),
    b: curve.b.map((p) => [p[0], p[1]]),
  };
}

export function cloneHsl(hsl: HslMixData): HslMixData {
  return {
    red: { ...hsl.red },
    orange: { ...hsl.orange },
    yellow: { ...hsl.yellow },
    green: { ...hsl.green },
    aqua: { ...hsl.aqua },
    blue: { ...hsl.blue },
    purple: { ...hsl.purple },
    magenta: { ...hsl.magenta },
  };
}

export function cloneGrading(g: ColorGradingData): ColorGradingData {
  return {
    shadows: { ...g.shadows },
    midtones: { ...g.midtones },
    highlights: { ...g.highlights },
    balance: g.balance,
  };
}

export function createDefaultMaskAdjustments(): MaskAdjustments {
  return {
    exposure: 0,
    contrast: 0,
    highlights: 0,
    shadows: 0,
    whites: 0,
    blacks: 0,
    warmth: 0,
    tint: 0,
    saturation: 0,
    texture: 0,
    clarity: 0,
    dehaze: 0,
  };
}

export function cloneMaskAdjustments(a?: Partial<MaskAdjustments> | null): MaskAdjustments {
  return {
    ...createDefaultMaskAdjustments(),
    ...(a ?? {}),
  };
}

export function cloneMaskItem(m: MaskItem): MaskItem {
  return {
    ...m,
    adjustments: cloneMaskAdjustments(m.adjustments),
    linear: m.linear ? { ...m.linear } : undefined,
    radial: m.radial ? { ...m.radial } : undefined,
    lumaRange: m.lumaRange ? { ...m.lumaRange } : undefined,
    colorRange: m.colorRange ? { ...m.colorRange } : undefined,
    brush: m.brush ? { ...m.brush } : undefined,
  };
}

export function hasAnyMaskAdjustment(a?: MaskAdjustments | null): boolean {
  if (!a) return false;
  return (
    Math.abs(a.exposure) > 0.005 ||
    Math.abs(a.contrast) > 0.5 ||
    Math.abs(a.highlights) > 0.5 ||
    Math.abs(a.shadows) > 0.5 ||
    Math.abs(a.whites) > 0.5 ||
    Math.abs(a.blacks) > 0.5 ||
    Math.abs(a.warmth) > 0.5 ||
    Math.abs(a.tint) > 0.5 ||
    Math.abs(a.saturation) > 0.5 ||
    Math.abs(a.texture) > 0.5 ||
    Math.abs(a.clarity) > 0.5 ||
    Math.abs(a.dehaze) > 0.5
  );
}

export function cloneAdjustments(adj: Adjustments): Adjustments {
  return {
    ...adj,
    toneCurve: cloneToneCurve(adj.toneCurve ?? createDefaultToneCurve()),
    hsl: cloneHsl(adj.hsl ?? createDefaultHsl()),
    grading: cloneGrading(adj.grading ?? createDefaultGrading()),
  };
}

export function createDefaultRecipe(
  profileId: FilmProfileId = 'portra-400',
  defaultGrain = 16,
  defaultHalation = 0,
): Recipe {
  return {
    profileId,
    lutId: null,
    lutStrength: 100,
    adjustments: {
      ...createDefaultAdjustments(),
      grain: defaultGrain,
      halation: defaultHalation,
    },
    crop: { ...DEFAULT_CROP },
  };
}

export function cloneRecipe(recipe: Recipe): Recipe {
  return {
    profileId: recipe.profileId,
    lutId: recipe.lutId,
    lutStrength: recipe.lutStrength,
    adjustments: cloneAdjustments(recipe.adjustments),
    crop: cloneCrop(recipe.crop ?? DEFAULT_CROP),
    masks: recipe.masks ? recipe.masks.map(cloneMaskItem) : undefined,
  };
}

export function isCropModified(crop?: CropData | null): boolean {
  if (!crop) return false;
  return (
    Math.abs(crop.x) > 0.002 ||
    Math.abs(crop.y) > 0.002 ||
    Math.abs(crop.w - 1) > 0.002 ||
    Math.abs(crop.h - 1) > 0.002 ||
    crop.rotation90 !== 0 ||
    Math.abs(crop.straighten) > 0.05 ||
    crop.flipX ||
    crop.flipY
  );
}

export function isToneCurveIdentity(points: CurvePoint[]): boolean {
  if (!points || points.length === 0) return true;
  if (points.length === 2) {
    return (
      Math.abs(points[0][0]) < 0.005 &&
      Math.abs(points[0][1]) < 0.005 &&
      Math.abs(points[1][0] - 1) < 0.005 &&
      Math.abs(points[1][1] - 1) < 0.005
    );
  }
  return points.every(([x, y]) => Math.abs(x - y) < 0.008);
}

export function hasAnyToneCurveEdit(curve?: ToneCurveData | null): boolean {
  if (!curve) return false;
  return (
    !isToneCurveIdentity(curve.rgb) ||
    !isToneCurveIdentity(curve.r) ||
    !isToneCurveIdentity(curve.g) ||
    !isToneCurveIdentity(curve.b)
  );
}

export function hasAnyHslEdit(hsl?: HslMixData | null): boolean {
  if (!hsl) return false;
  return HSL_CHANNELS.some(({ id }) => {
    const ch = hsl[id];
    return Math.abs(ch.h) > 0.5 || Math.abs(ch.s) > 0.5 || Math.abs(ch.l) > 0.5;
  });
}

export function hasAnyGradingEdit(grading?: ColorGradingData | null): boolean {
  if (!grading) return false;
  return (
    grading.shadows.s > 0.5 ||
    Math.abs(grading.shadows.l) > 0.5 ||
    grading.midtones.s > 0.5 ||
    Math.abs(grading.midtones.l) > 0.5 ||
    grading.highlights.s > 0.5 ||
    Math.abs(grading.highlights.l) > 0.5
  );
}
