export const MAX_EDGE_PX = 4096;
export const PREVIEW_MAX_EDGE_PX = 1600;
export const THUMB_MAX_EDGE_PX = 180;

export interface FilmsimNativeBridge {
  isNative: boolean;
  isDesktop: boolean;
  platform: string;
  maxEdgePx?: number;
  saveFile?: (filename: string, data: Uint8Array, mimeType?: string) => Promise<{ saved: boolean; path?: string }>;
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
 * - Electron desktop (.exe): up to 12288px (capped by GPU MAX_TEXTURE_SIZE)
 * - Capacitor Android (.apk with largeHeap): up to 6144px
 * - Web desktop with >= 8 GB RAM: up to 8192px
 * - Mobile web browsers: safe 4096px cap to avoid tab kills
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
    desired = 6144;
  } else {
    const isMobile =
      typeof navigator !== 'undefined' &&
      /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent);
    const devMem =
      typeof navigator !== 'undefined'
        ? (navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 0
        : 0;
    if (!isMobile && devMem >= 8) {
      desired = 8192;
    }
  }

  // Respect hardware WebGL texture limit so exports never silently fail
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
  /** 3x3 row-major emulsion crosstalk matrix applied in linear light */
  matrix: Mat3;
  /** Hurter-Driffield per-channel toe softness / lift (0..0.35) */
  toe: Vec3;
  /** Hurter-Driffield per-channel midtone gamma slope (0.7..1.45) */
  gamma: Vec3;
  /** Hurter-Driffield per-channel highlight shoulder roll-off (0.1..1.2) */
  shoulder: Vec3;
  /** Film base minimum density / shadow tint (linear 0..0.04) */
  dMin: Vec3;
  /** Highlight white tint multiplier (around 0.92..1.05) */
  dMax: Vec3;
  /** Saturation multiplier after emulsion matrix */
  saturation: number;
  /** Whether profile converts to monochrome */
  isMono: boolean;
  /** Linear channel weights for monochrome conversion */
  monoWeights: Vec3;
  /** Default halation intensity (0..100) */
  defaultHalation: number;
  /** Default silver halide grain intensity (0..100) */
  defaultGrain: number;
  /** Grain softness / size scale */
  grainScale: number;
  /** Subtle two-color visual swatch representing emulsion palette */
  swatch: [string, string];
}

export interface Adjustments {
  /** Film & LUT blend strength (0..100) */
  strength: number;
  /** Exposure compensation in EV stops (-3.0..+3.0) */
  exposure: number;
  /** Contrast gamma adjustment (-50..+50) */
  contrast: number;
  /** Highlight recovery / boost (-100..+100) */
  highlights: number;
  /** Shadow lift / crush (-100..+100) */
  shadows: number;
  /** White balance temperature warm/cool (-100..+100 -> 2500K..10500K) */
  warmth: number;
  /** White balance tint green/magenta (-100..+100) */
  tint: number;
  /** Silver halide grain amount (0..100) */
  grain: number;
  /** Physical red-orange halation (0..100) */
  halation: number;
  /** Optical vignette (0..100) */
  vignette: number;
  /** Luminance-only optical sharpening (0..100) */
  sharpen: number;
}

export interface AutoBase {
  /** Automatic EV compensation */
  ev: number;
  /** Automatic grey-world RGB linear gain */
  wbGain: Vec3;
  /** Automatic warm/cool hint */
  warmth: number;
  /** Automatic shadow lift (0..1) */
  shadowLift: number;
  /** Automatic highlight recovery (0..1) */
  highlightRecovery: number;
}

export type SceneKind =
  | 'portrait'
  | 'backlit'
  | 'night_lights'
  | 'bright_sun'
  | 'landscape'
  | 'balanced';

export interface LightSourceMark {
  /** Normalized center X (0..1) */
  x: number;
  /** Normalized center Y (0..1) */
  y: number;
  /** Normalized radius (0..1, relative to image width) */
  r: number;
  kind: 'sun' | 'lamp' | 'sky';
}

export interface SubjectBox {
  /** Normalized top-left X (0..1) */
  x: number;
  /** Normalized top-left Y (0..1) */
  y: number;
  /** Normalized width (0..1) */
  w: number;
  /** Normalized height (0..1) */
  h: number;
}

export interface SceneAnalysis {
  scene: SceneKind;
  sceneLabel: string;
  explanation: string;
  subjectBox: SubjectBox | null;
  lightSources: LightSourceMark[];
  subjectLuma: number;
  targetLuma: number;
  ignoredLightPercent: number;
}

export interface LutData {
  id: string;
  title: string;
  fileName: string;
  size: number;
  sourceType: '1D' | '3D';
  /** Normalized RGB Float32Array (size^3 * 3) */
  data: Float32Array;
  /** Packed RGBA Uint8Array (size^3 * 4) for WebGL2 TEXTURE_3D */
  rgba3d: Uint8Array;
  /** Packed tiled 2D RGBA atlas for WebGL1 compatibility */
  atlas: Uint8Array;
  atlasCols: number;
  atlasRows: number;
  atlasWidth: number;
  atlasHeight: number;
}

export interface Recipe {
  profileId: FilmProfileId;
  lutId: string | null;
  lutStrength: number;
  adjustments: Adjustments;
}

export type PhotoStatus =
  | 'queued'
  | 'auto-adjusted'
  | 'processing'
  | 'done'
  | 'error';

export type RawSourceKind = 'none' | 'decoded' | 'embedded';

export interface PhotoItem {
  id: string;
  name: string;
  file: File;
  /** Cached extracted JPEG blob for RAW embedded previews so export is fast */
  exportBlob?: Blob;
  /** Whether the source file is a camera RAW format */
  isRaw: boolean;
  rawSource: RawSourceKind;
  /** Original pixel dimensions before 4096px clamp */
  originalWidth: number;
  originalHeight: number;
  /** Export pixel dimensions (clamped to MAX_EDGE_PX) */
  width: number;
  height: number;
  wasClamped: boolean;
  isBelowHd: boolean;
  /** Compact thumbnail data URL for the filmstrip */
  thumbUrl: string;
  /** Preview-sized canvas (<= 1600px longest edge) for smooth WebGL scrubbing */
  previewCanvas: HTMLCanvasElement;
  /** Non-destructive auto-develop base computed on load (scene & subject-aware) */
  autoBase: AutoBase;
  autoBaseEnabled: boolean;
  /** On-device scene, subject & bright light-source analysis */
  sceneAnalysis: SceneAnalysis;
  /** Current per-photo film recipe */
  recipe: Recipe;
  /** Undo/redo stacks per photo */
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
  cancelled: boolean;
}

export interface ToastMessage {
  id: string;
  text: string;
  tone: 'info' | 'success' | 'warning' | 'error';
}

export const DEFAULT_ADJUSTMENTS: Adjustments = {
  strength: 100,
  exposure: 0,
  contrast: 0,
  highlights: 0,
  shadows: 0,
  warmth: 0,
  tint: 0,
  grain: 0,
  halation: 0,
  vignette: 0,
  sharpen: 0,
};

export const DEFAULT_AUTO_BASE: AutoBase = {
  ev: 0,
  wbGain: [1, 1, 1],
  warmth: 0,
  shadowLift: 0,
  highlightRecovery: 0,
};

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
      ...DEFAULT_ADJUSTMENTS,
      grain: defaultGrain,
      halation: defaultHalation,
    },
  };
}

export function cloneRecipe(recipe: Recipe): Recipe {
  return {
    profileId: recipe.profileId,
    lutId: recipe.lutId,
    lutStrength: recipe.lutStrength,
    adjustments: { ...recipe.adjustments },
  };
}
