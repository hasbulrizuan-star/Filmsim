import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Aperture,
  Camera,
  Check,
  ChevronDown,
  Flashlight,
  FlipHorizontal2,
  FolderOpen,
  Grid3X3,
  ImagePlus,
  Images,
  Loader2,
  Maximize2,
  Minus,
  Plus,
  RefreshCw,
  RotateCcw,
  Settings2,
  SlidersHorizontal,
  Sparkles,
  Sun,
  Timer,
  Upload,
  UserRound,
  Wifi,
  X,
  Zap,
  ZapOff,
} from 'lucide-react';
import {
  applyPortraitBokeh,
  applyPreCaptureDetail,
  runComputationalPipeline,
} from '../engine/computationalPhoto';
import {
  applyNativeControls,
  BURST_COUNT_OPTIONS,
  BurstCount,
  CameraCapabilities,
  CameraWbMode,
  CaptureFormat,
  captureNativeLiveStill,
  captureNativeSensorPhoto,
  CompPhotoOptions,
  countCompEnabled,
  DEFAULT_COMP_OPTIONS,
  DEFAULT_MANUAL_SETTINGS,
  FlashMode,
  focusNativePreviewAt,
  GalleryAppOption,
  getCompCounts,
  getInstalledGalleryApps,
  getNativeCameraSensors,
  getNativeMeteredExposure,
  hasAnyCompEnabled,
  hasNativeCameraBridge,
  hasNativeCameraPermission,
  hasNativeGalleryBridge,
  hasNativeLivePreviewBridge,
  planCompBurst,
  hasNativePreviewFilterBridge,
  isNativeSceneDark,
  ManualCameraSettings,
  NativeCameraSensor,
  NativeCameraStateEvent,
  openNativeAppSettings,
  openPreferredGallery,
  requestNativeCameraPermission,
  setNativeAspectRatio,
  setNativeHardwareShutterEnabled,
  setNativeMaxResMode,
  setNativeMirrorFront,
  setNativePreviewFilter,
  setNativePreviewRect,
  setNativePreviewTorch,
  setNativePreviewZoom,
  setNativeScreenFlashBrightness,
  setNativeTorch,
  startNativeCameraPreview,
  stopNativeCameraPreview,
} from '../engine/nativeCamera';
import { FILM_PROFILES, PROFILE_MAP } from '../engine/profiles';
import { hasDesktopNativeSave } from '../engine/nativeSave';
import {
  CAMERA_ASPECT_RATIO_OPTIONS,
  CameraAspectRatio,
  CameraCaptureMode,
  loadCameraSettings,
  saveCameraSettings,
} from '../engine/settings';
import { FilmProfileId, PhotoItem, UserPreset } from '../engine/types';
import { HorizontalScroller } from './HorizontalScroller';

interface CameraViewfinderProps {
  active: boolean;
  photos: PhotoItem[];
  selectedProfileId: FilmProfileId;
  onSelectProfile: (id: FilmProfileId) => void;
  captureMode: CameraCaptureMode;
  onChangeCaptureMode: (mode: CameraCaptureMode) => void;
  userPresets: UserPreset[];
  finalPresetId: string | null;
  onChangeFinalPreset: (id: string | null) => void;
  finalAutoEdit: boolean;
  onChangeFinalAutoEdit: (enabled: boolean) => void;
  finalOutputDir: string | null;
  onPickFinalOutputDir: () => void;
  onImportPresetFile: () => void;
  finalJobStatus: { pending: number; done: number; failed: number };
  onCapture: (file: File, profileId: FilmProfileId) => void;
  onOpenGallery: () => void;
  onOpenEditor: () => void;
  onLoadSamples: () => void;
  bgPendingCount: number;
  onNativePendingChange: (count: number) => void;
  onToast: (text: string, tone?: 'info' | 'success' | 'warning' | 'error') => void;
  onOpenSony?: () => void;
  sonyState?: 'off' | 'running' | 'connected';
}

interface LensOption {
  id: string;
  deviceId: string;
  facing: 'environment' | 'user';
  focalMm: number;
  mmLabel: string;
  rawLabel: string;
  zoomTarget?: number;
  nativeSensor?: NativeCameraSensor;
}

type GridMode = 'off' | 'thirds' | 'golden';
type TimerMode = 0 | 3 | 10;
type OptionsTab = 'quick' | 'exposure' | 'compute' | 'film';

interface ConflictDetail {
  setting: string;
  action: string;
  reason: string;
}

interface PendingOverride {
  title: string;
  summary: string;
  conflicts: ConflictDetail[];
  confirmLabel?: string;
  apply: () => void;
}

const ISO_STOPS = [50, 64, 100, 125, 160, 200, 320, 400, 640, 800, 1250, 1600, 2500, 3200, 6400];
const SHUTTER_STOPS_NS = [
  250_000, // 1/4000
  500_000, // 1/2000
  1_000_000, // 1/1000
  2_000_000, // 1/500
  4_000_000, // 1/250
  8_000_000, // 1/125
  16_666_667, // 1/60
  33_333_333, // 1/30
  66_666_667, // 1/15
  125_000_000, // 1/8
  250_000_000, // 1/4
  500_000_000, // 1/2
  1_000_000_000, // 1s
  2_000_000_000, // 2s
  4_000_000_000, // 4s
  6_000_000_000, // 6s
  8_000_000_000, // 8s
  10_000_000_000, // 10s
  15_000_000_000, // 15s
  20_000_000_000, // 20s
  25_000_000_000, // 25s
  30_000_000_000, // 30s
];

const WB_OPTIONS: Array<{ id: CameraWbMode; label: string }> = [
  { id: 'auto', label: 'Auto' },
  { id: 'daylight', label: 'Day' },
  { id: 'cloudy', label: 'Cloud' },
  { id: 'shade', label: 'Shade' },
  { id: 'incandescent', label: 'Tung' },
  { id: 'fluorescent', label: 'Fluor' },
];

type CompToggleKey = Exclude<
  keyof CompPhotoOptions,
  'burstCount' | 'hdrCount' | 'denoiseCount' | 'antiBlurCount'
>;

const COMP_ITEMS: Array<{
  key: CompToggleKey;
  label: string;
  desc: string;
}> = [
  { key: 'stabilize', label: 'Stabilize', desc: 'Waits for steady hand + OIS/EIS' },
  { key: 'antiBlur', label: 'Anti-Blur', desc: 'Multi-frame burst, keeps sharpest shot' },
  { key: 'denoise', label: 'Denoise', desc: 'Multi-frame noise reduction + HQ NR' },
  { key: 'hdr', label: 'HDR', desc: 'Multi-exposure dynamic range fusion' },
  { key: 'detail', label: 'Detail', desc: 'Crisp micro-contrast + HQ edge' },
];

function formatShutterNs(ns: number): string {
  if (ns >= 950_000_000) {
    const secs = ns / 1_000_000_000;
    const rounded = Math.round(secs);
    return Math.abs(secs - rounded) < 0.08 ? `${rounded}s` : `${secs.toFixed(1)}s`;
  }
  return `1/${Math.max(1, Math.round(1_000_000_000 / ns))}`;
}

function getUsableExposureStops(caps: CameraCapabilities): {
  usableIso: number[];
  usableShutter: number[];
} {
  const isoList = ISO_STOPS.filter((v) => v >= caps.isoMin && v <= caps.isoMax);
  const usableIso = isoList.length > 0 ? isoList : [100, 200, 400, 800, 1600];

  const effectiveMaxExp = Math.min(Math.max(caps.expMaxNs, caps.expMinNs), 30_000_000_000);
  const shutterList = SHUTTER_STOPS_NS.filter(
    (ns) => ns >= caps.expMinNs && ns <= effectiveMaxExp,
  );
  const usableShutter =
    shutterList.length > 0
      ? [...shutterList]
      : [1_000_000, 4_000_000, 16_666_667, 66_666_667, 250_000_000];
  // Always expose the sensor's real maximum shutter time (up to 30s)
  if (effectiveMaxExp > usableShutter[usableShutter.length - 1] * 1.05) {
    usableShutter.push(effectiveMaxExp);
  }
  return { usableIso, usableShutter };
}

function snapToNearestStop(value: number, stops: number[]): number {
  let best = stops[0];
  let bestDist = Math.abs(Math.log(Math.max(1, value)) - Math.log(Math.max(1, best)));
  for (let i = 1; i < stops.length; i++) {
    const d = Math.abs(Math.log(Math.max(1, value)) - Math.log(Math.max(1, stops[i])));
    if (d < bestDist) {
      bestDist = d;
      best = stops[i];
    }
  }
  return best;
}

const DEFAULT_CAPS: CameraCapabilities = {
  isoMin: 50,
  isoMax: 3200,
  expMinNs: 250_000,
  expMaxNs: 30_000_000_000,
  minFocusDist: 10,
  evMin: -6,
  evMax: 6,
  evStep: 1 / 3,
  supportsRaw: false,
  supportsOis: false,
  supportsEis: false,
  supportsHdrScene: false,
  supportsTonemap: true,
  hasFlash: true,
};

const BASE_REAR_MM = 24;
const BASE_FRONT_MM = 24;
const FALLBACK_REAR_ORDER_MM = [24, 13, 70, 120, 48, 240];
const FALLBACK_FRONT_ORDER_MM = [24, 18, 32];

interface LiveColorFilterMatrices {
  svgValues: string;
  svgCurveR: string;
  svgCurveG: string;
  svgCurveB: string;
  androidMatrix: number[];
}

function srgbToLinearScalar(c: number): number {
  const cl = c < 0 ? 0 : c > 1 ? 1 : c;
  return cl <= 0.04045 ? cl / 12.92 : Math.pow((cl + 0.055) / 1.055, 2.4);
}

function linearToSrgbScalar(c: number): number {
  const cl = c < 0 ? 0 : c > 1 ? 1 : c;
  return cl <= 0.0031308 ? cl * 12.92 : 1.055 * Math.pow(cl, 1 / 2.4) - 0.055;
}

/**
 * Exact JavaScript twin of applyHDCurve() in shaderPipeline.ts so the live
 * viewfinder and final rendered photograph share the identical film curve.
 */
function applyHDCurveScalar(
  x: number,
  toe: number,
  gamma: number,
  shoulder: number,
  dMin: number,
  dMax: number,
): number {
  const v = x > 0 ? x : 0;
  const toeLifted = v + toe * 0.075 * Math.exp(-v * 6.5);
  const g = Math.max(0.2, Math.min(4.0, gamma));
  const base = toeLifted / 0.18;
  const pivoted = base <= 0.00025 ? 0 : 0.18 * Math.exp(g * Math.log(base));
  const sh = Math.max(0, Math.min(1.2, shoulder));
  let shaped = pivoted;
  if (sh >= 0.001) {
    const compressed = pivoted / (1 + sh * Math.max(pivoted - 0.18, 0) * 0.85);
    const whiteRef = 1 / (1 + sh * 0.82 * 0.85);
    const denom = 1 + (whiteRef - 1) * 0.58;
    shaped = compressed / denom;
  }
  const out = dMin + shaped * (dMax - dMin);
  return out > 0 ? out : 0;
}

/** Solves a tiny 5x5 linear system Ax = b via Gaussian elimination with partial pivoting. */
function solve5x5(A: number[][], b: number[]): number[] {
  const n = 5;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let r = col + 1; r < n; r++) {
      if (Math.abs(M[r][col]) > Math.abs(M[pivot][col])) pivot = r;
    }
    if (pivot !== col) {
      const tmp = M[col];
      M[col] = M[pivot];
      M[pivot] = tmp;
    }
    const diag = M[col][col];
    if (Math.abs(diag) < 1e-9) continue;
    for (let c = col; c <= n; c++) M[col][c] /= diag;
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const factor = M[r][col];
      for (let c = col; c <= n; c++) M[r][c] -= factor * M[col][c];
    }
  }
  return M.map((row) => row[n]);
}

/**
 * Builds an exact shader-matched live filter for Web/Electron (`linearRGB` SVG
 * `<feColorMatrix>` + 65-point `<feComponentTransfer>` H&D density table) AND a
 * least-squares optimal 4x5 sRGB matrix fitted directly against shaderPipeline.ts
 * for Android's Camera2 `ColorMatrixColorFilter`.
 */
function buildLiveFilterMatrices(
  profileId: FilmProfileId,
  evComp = 0,
  wbMode: CameraWbMode = 'auto',
): LiveColorFilterMatrices | null {
  const hasEv = Math.abs(evComp) > 0.01;
  const hasWb = wbMode !== 'auto';
  if (profileId === 'natural' && !hasEv && !hasWb) return null;

  const p = PROFILE_MAP[profileId];
  const m = p.matrix; // 3x3 row-major
  const wbGains: [number, number, number] =
    wbMode === 'daylight'
      ? [1.03, 1.0, 0.96]
      : wbMode === 'cloudy'
        ? [1.14, 1.02, 0.84]
        : wbMode === 'shade'
          ? [1.22, 1.04, 0.78]
          : wbMode === 'incandescent'
            ? [0.79, 0.95, 1.24]
            : wbMode === 'fluorescent'
              ? [0.94, 1.08, 1.06]
              : [1.0, 1.0, 1.0];

  const evGain = hasEv ? Math.pow(2, Math.max(-4, Math.min(4, evComp))) : 1.0;

  // Step 1: exact linear-RGB 3x3 matrix (emulsion matrix * wb/ev, then mono/saturation)
  const preSat: number[][] = [0, 1, 2].map((r) =>
    [0, 1, 2].map((c) => m[r * 3 + c] * evGain * wbGains[c]),
  );

  let linMat: number[][];
  if (p.isMono) {
    const mw = p.monoWeights;
    const monoRow = [0, 1, 2].map(
      (c) => mw[0] * preSat[0][c] + mw[1] * preSat[1][c] + mw[2] * preSat[2][c],
    );
    linMat = [monoRow, monoRow, monoRow];
  } else {
    const sat = p.saturation;
    const lwR = 0.2126;
    const lwG = 0.7152;
    const lwB = 0.0722;
    const satMat = [
      [lwR * (1 - sat) + sat, lwG * (1 - sat), lwB * (1 - sat)],
      [lwR * (1 - sat), lwG * (1 - sat) + sat, lwB * (1 - sat)],
      [lwR * (1 - sat), lwG * (1 - sat), lwB * (1 - sat) + sat],
    ];
    linMat = [0, 1, 2].map((r) =>
      [0, 1, 2].map(
        (c) =>
          satMat[r][0] * preSat[0][c] +
          satMat[r][1] * preSat[1][c] +
          satMat[r][2] * preSat[2][c],
      ),
    );
  }

  // Exact SVG linearRGB feColorMatrix (4x5)
  const svgRows = [
    linMat[0][0], linMat[0][1], linMat[0][2], 0, 0,
    linMat[1][0], linMat[1][1], linMat[1][2], 0, 0,
    linMat[2][0], linMat[2][1], linMat[2][2], 0, 0,
    0, 0, 0, 1, 0,
  ];

  // Exact 65-point linear-RGB H&D density curve tables for SVG feComponentTransfer
  const makeCurveTable = (ch: 0 | 1 | 2): string => {
    const vals: string[] = [];
    const steps = 64;
    for (let i = 0; i <= steps; i++) {
      const x = i / steps;
      const y =
        profileId === 'natural'
          ? x
          : applyHDCurveScalar(x, p.toe[ch], p.gamma[ch], p.shoulder[ch], p.dMin[ch], p.dMax[ch]);
      vals.push(Math.max(0, Math.min(1, y)).toFixed(4));
    }
    return vals.join(' ');
  };

  // Fit optimal 4x5 sRGB ColorMatrix against exact shaderPipeline output for Android preview
  const grid = [0, 0.25, 0.5, 0.75, 1.0];
  const XtX: number[][] = Array.from({ length: 4 }, () => [0, 0, 0, 0]);
  // Actually fit [r, g, b, 1] (4 params per row) with tiny ridge for stability
  const XtY: number[][] = [
    [0, 0, 0, 0],
    [0, 0, 0, 0],
    [0, 0, 0, 0],
  ];
  for (const sr of grid) {
    for (const sg of grid) {
      for (const sb of grid) {
        const lr = srgbToLinearScalar(sr);
        const lg = srgbToLinearScalar(sg);
        const lb = srgbToLinearScalar(sb);
        const fr = Math.max(0, linMat[0][0] * lr + linMat[0][1] * lg + linMat[0][2] * lb);
        const fg = Math.max(0, linMat[1][0] * lr + linMat[1][1] * lg + linMat[1][2] * lb);
        const fb = Math.max(0, linMat[2][0] * lr + linMat[2][1] * lg + linMat[2][2] * lb);
        const cr =
          profileId === 'natural'
            ? fr
            : applyHDCurveScalar(fr, p.toe[0], p.gamma[0], p.shoulder[0], p.dMin[0], p.dMax[0]);
        const cg =
          profileId === 'natural'
            ? fg
            : applyHDCurveScalar(fg, p.toe[1], p.gamma[1], p.shoulder[1], p.dMin[1], p.dMax[1]);
        const cb =
          profileId === 'natural'
            ? fb
            : applyHDCurveScalar(fb, p.toe[2], p.gamma[2], p.shoulder[2], p.dMin[2], p.dMax[2]);
        const tr = linearToSrgbScalar(cr);
        const tg = linearToSrgbScalar(cg);
        const tb = linearToSrgbScalar(cb);
        const x = [sr, sg, sb, 1];
        for (let i = 0; i < 4; i++) {
          for (let j = 0; j < 4; j++) XtX[i][j] += x[i] * x[j];
          XtY[0][i] += x[i] * tr;
          XtY[1][i] += x[i] * tg;
          XtY[2][i] += x[i] * tb;
        }
      }
    }
  }
  const ridge = 1e-3;
  const A5: number[][] = [
    [XtX[0][0] + ridge, XtX[0][1], XtX[0][2], XtX[0][3], 0],
    [XtX[1][0], XtX[1][1] + ridge, XtX[1][2], XtX[1][3], 0],
    [XtX[2][0], XtX[2][1], XtX[2][2] + ridge, XtX[2][3], 0],
    [XtX[3][0], XtX[3][1], XtX[3][2], XtX[3][3] + ridge, 0],
    [0, 0, 0, 0, 1],
  ];
  const rowR = solve5x5(A5, [XtY[0][0], XtY[0][1], XtY[0][2], XtY[0][3], 0]);
  const rowG = solve5x5(A5, [XtY[1][0], XtY[1][1], XtY[1][2], XtY[1][3], 0]);
  const rowB = solve5x5(A5, [XtY[2][0], XtY[2][1], XtY[2][2], XtY[2][3], 0]);

  const androidMatrix = [
    rowR[0], rowR[1], rowR[2], 0, rowR[3] * 255,
    rowG[0], rowG[1], rowG[2], 0, rowG[3] * 255,
    rowB[0], rowB[1], rowB[2], 0, rowB[3] * 255,
    0, 0, 0, 1, 0,
  ];

  return {
    svgValues: svgRows.map((n) => n.toFixed(4)).join(' '),
    svgCurveR: makeCurveTable(0),
    svgCurveG: makeCurveTable(1),
    svgCurveB: makeCurveTable(2),
    androidMatrix,
  };
}

function inferFacing(label: string, fallbackIndex: number): 'environment' | 'user' {
  const lower = label.toLowerCase();
  if (/(front|user|selfie|facing front|inner)/.test(lower)) return 'user';
  if (/(back|rear|environment|facing back|outer|wide|ultra|tele|macro|periscope)/.test(lower)) {
    return 'environment';
  }
  return fallbackIndex === 1 ? 'user' : 'environment';
}

function inferFocalMm(
  label: string,
  facing: 'environment' | 'user',
  usedMm: Set<number>,
  facingIndex: number,
): { mm: number; suffix: string } {
  const lower = label.toLowerCase();
  const explicit = lower.match(/\b(\d{2,3})\s*mm\b/);
  if (explicit) {
    const val = parseInt(explicit[1], 10);
    if (val >= 10 && val <= 400) {
      return { mm: val, suffix: /macro/.test(lower) ? ' M' : '' };
    }
  }
  if (/macro/.test(lower)) return { mm: 24, suffix: ' M' };
  if (/ultra|0\.5x?|super\s*wide/.test(lower)) return { mm: 13, suffix: '' };
  if (/0\.6x?/.test(lower)) return { mm: 15, suffix: '' };
  if (/10x/.test(lower)) return { mm: 240, suffix: '' };
  if (/5x|periscope/.test(lower)) return { mm: 120, suffix: '' };
  if (/3x|tele/.test(lower)) return { mm: 70, suffix: '' };
  if (/2x/.test(lower)) return { mm: 48, suffix: '' };
  if (/1x|main|wide|primary/.test(lower)) {
    return { mm: facing === 'user' ? BASE_FRONT_MM : BASE_REAR_MM, suffix: '' };
  }
  const palette = facing === 'user' ? FALLBACK_FRONT_ORDER_MM : FALLBACK_REAR_ORDER_MM;
  const candidate = palette[facingIndex] ?? BASE_REAR_MM + facingIndex * 24;
  if (!usedMm.has(candidate)) return { mm: candidate, suffix: '' };
  for (const fallback of palette) {
    if (!usedMm.has(fallback)) return { mm: fallback, suffix: '' };
  }
  return { mm: candidate, suffix: '' };
}

function buildWebLensList(devices: MediaDeviceInfo[]): LensOption[] {
  const videoInputs = devices.filter((d) => d.kind === 'videoinput');
  if (videoInputs.length === 0) return [];
  const usedRearMm = new Set<number>();
  const usedFrontMm = new Set<number>();
  let rearIdx = 0;
  let frontIdx = 0;

  return videoInputs
    .map((dev, idx) => {
      const facing = inferFacing(dev.label || '', idx);
      const used = facing === 'user' ? usedFrontMm : usedRearMm;
      const fIdx = facing === 'user' ? frontIdx++ : rearIdx++;
      const { mm, suffix } = inferFocalMm(dev.label || '', facing, used, fIdx);
      used.add(mm);
      return {
        id: dev.deviceId || `cam-${idx}`,
        deviceId: dev.deviceId,
        facing,
        focalMm: mm,
        mmLabel: `${mm}mm${suffix}`,
        rawLabel: dev.label || `${facing === 'user' ? 'Front' : 'Rear'} ${mm}mm`,
      };
    })
    .sort((a, b) => a.focalMm - b.focalMm);
}

function buildZoomChips(
  baseDeviceId: string,
  facing: 'environment' | 'user',
  minZoom: number,
  maxZoom: number,
): LensOption[] {
  if (!(maxZoom > minZoom + 0.15)) return [];
  const baseMm = facing === 'user' ? BASE_FRONT_MM : BASE_REAR_MM;
  const stops = [0.5, 0.6, 1, 1.5, 2, 3, 5, 10];
  const options: LensOption[] = [];
  const seenMm = new Set<number>();

  for (const factor of stops) {
    if (factor < minZoom - 0.04 || factor > maxZoom + 0.04) continue;
    const clamped = Math.max(minZoom, Math.min(maxZoom, factor));
    const mm = factor <= 0.62 ? (clamped <= 0.55 ? 13 : 15) : Math.round(baseMm * clamped);
    if (seenMm.has(mm)) continue;
    seenMm.add(mm);
    options.push({
      id: `zoom-${facing}-${clamped.toFixed(2)}`,
      deviceId: baseDeviceId,
      facing,
      focalMm: mm,
      mmLabel: `${mm}mm`,
      rawLabel: `Lens ${mm}mm (${clamped.toFixed(1)}×)`,
      zoomTarget: clamped,
    });
  }
  return options.sort((a, b) => a.focalMm - b.focalMm);
}

function ApertureLoader({ label, detail }: { label: string; detail?: string }) {
  return (
    <div className="absolute inset-0 z-20 flex flex-col items-center justify-center bg-[#060607] gap-5 px-6">
      <div className="relative w-20 h-20 flex items-center justify-center">
        <span className="filmsim-iris-pulse absolute inset-0 rounded-full border border-[#e85d2a]/35" />
        <span className="absolute inset-2 rounded-full border border-white/10" />
        <svg
          width="46"
          height="46"
          viewBox="0 0 48 48"
          fill="none"
          aria-hidden="true"
          className="filmsim-iris-spin text-[#e85d2a]"
        >
          <circle cx="24" cy="24" r="20" stroke="currentColor" strokeWidth="1.6" strokeOpacity="0.35" />
          <path d="M24 4 L29 19" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
          <path d="M38.1 9.9 L30.8 23.6" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
          <path d="M44 24 L29 29" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
          <path d="M38.1 38.1 L24.4 30.8" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
          <path d="M24 44 L19 29" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
          <path d="M9.9 38.1 L17.2 24.4" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
          <path d="M4 24 L19 19" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
          <path d="M9.9 9.9 L23.6 17.2" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
        </svg>
        <span className="w-3 h-3 rounded-full bg-[#f4f4f5]/90" />
      </div>
      <div className="text-center space-y-1">
        <p className="text-sm font-medium text-[#f4f4f5] tracking-tight">{label}</p>
        {detail && <p className="font-mono text-[11px] text-[#8a8a93]">{detail}</p>}
      </div>
    </div>
  );
}

export const CameraViewfinder: React.FC<CameraViewfinderProps> = ({
  active,
  photos,
  selectedProfileId,
  onSelectProfile,
  captureMode,
  onChangeCaptureMode,
  userPresets,
  finalPresetId,
  onChangeFinalPreset,
  finalAutoEdit,
  onChangeFinalAutoEdit,
  finalOutputDir,
  onPickFinalOutputDir,
  onImportPresetFile,
  finalJobStatus,
  onCapture,
  onOpenGallery,
  onOpenEditor,
  onLoadSamples,
  bgPendingCount,
  onNativePendingChange,
  onToast,
  onOpenSony,
  sonyState = 'off',
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const activeTrackRef = useRef<MediaStreamTrack | null>(null);
  const fallbackInputRef = useRef<HTMLInputElement | null>(null);
  const timerRef = useRef<number | null>(null);

  const initialCamSettings = useMemo(() => loadCameraSettings(), []);

  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [webLenses, setWebLenses] = useState<LensOption[]>([]);
  const [nativeSensors, setNativeSensors] = useState<NativeCameraSensor[]>([]);
  const [zoomOptions, setZoomOptions] = useState<LensOption[]>([]);
  const [activeLensId, setActiveLensId] = useState<string | null>(null);
  const [activeMmLabel, setActiveMmLabel] = useState<string>('24mm');
  const [selectedNativeSensor, setSelectedNativeSensor] = useState<NativeCameraSensor | null>(null);
  const [previewCropScale, setPreviewCropScale] = useState<number>(1);
  const [webZoomRange, setWebZoomRange] = useState<{ min: number; max: number } | null>(null);
  const [supportsWebTorch, setSupportsWebTorch] = useState(false);
  const [webRes, setWebRes] = useState<{ width: number; height: number } | null>(null);

  const [ready, setReady] = useState(false);
  const [switchingLabel, setSwitchingLabel] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [needsPermission, setNeedsPermission] = useState(false);
  const [useNativeLive, setUseNativeLive] = useState(false);
  const [activeNativeInfo, setActiveNativeInfo] = useState<NativeCameraStateEvent | null>(null);
  const attemptIdRef = useRef(0);
  const nativeTimeoutRef = useRef<number | null>(null);

  // Smooth live viewfinder pinch / wheel / trackpad zoom state (1.0x .. 8.0x)
  const [vfZoom, setVfZoom] = useState<number>(1);
  const [vfPinching, setVfPinching] = useState(false);
  const vfZoomRef = useRef<number>(1);
  const vfBaseNativeZoomRef = useRef<number>(1);
  const vfContainerRef = useRef<HTMLDivElement | null>(null);
  const vfPointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const vfPinchStartRef = useRef<{ dist: number; zoom: number } | null>(null);
  const vfDidPinchRef = useRef(false);
  const vfTapStartRef = useRef<{ id: number; x: number; y: number; time: number } | null>(null);
  const vfZoomRafRef = useRef<number | null>(null);
  const vfPendingZoomRef = useRef<number | null>(null);

  const [flashMode, setFlashMode] = useState<FlashMode>(initialCamSettings.flashMode);
  const [screenFlashBurst, setScreenFlashBurst] = useState(false);
  const [shutterBlink, setShutterBlink] = useState(false);
  const inFlightCapturesRef = useRef(0);
  const screenFlashBusyRef = useRef(false);
  const legacySwitchBusyRef = useRef(false);

  const [gridMode, setGridMode] = useState<GridMode>(initialCamSettings.gridMode);
  const [timerMode, setTimerMode] = useState<TimerMode>(initialCamSettings.timerMode);
  const [countdown, setCountdown] = useState<number | null>(null);
  const [focusRing, setFocusRing] = useState<{ x: number; y: number; key: number } | null>(null);
  const [evSliderOpen, setEvSliderOpen] = useState(false);
  const [bgDonePulseKey, setBgDonePulseKey] = useState(0);
  const prevBgPendingRef = useRef(0);
  useEffect(() => {
    if (prevBgPendingRef.current > 0 && bgPendingCount === 0) {
      setBgDonePulseKey((k) => k + 1);
    }
    prevBgPendingRef.current = bgPendingCount;
  }, [bgPendingCount]);
  const focusDismissTimerRef = useRef<number | null>(null);
  const [activeDeviceId, setActiveDeviceId] = useState<string>('');

  // Manual controls, Computational Photo (ALL OFF by default), RAW format, High-MP unbinned, Gallery
  const [manualSettings, setManualSettings] = useState<ManualCameraSettings>(
    initialCamSettings.manualSettings,
  );
  const [compOptions, setCompOptions] = useState<CompPhotoOptions>(initialCamSettings.compOptions);
  const [captureFormat, setCaptureFormat] = useState<CaptureFormat>(
    initialCamSettings.captureFormat,
  );
  const [aspectRatio, setAspectRatio] = useState<CameraAspectRatio>(
    initialCamSettings.aspectRatio,
  );
  const [mirrorFrontCamera, setMirrorFrontCamera] = useState<boolean>(
    initialCamSettings.mirrorFrontCamera,
  );
  const [portraitMode, setPortraitMode] = useState<boolean>(initialCamSettings.portraitMode);
  const portraitModeRef = useRef<boolean>(initialCamSettings.portraitMode);
  useEffect(() => {
    portraitModeRef.current = portraitMode;
  }, [portraitMode]);
  const [maxResMode, setMaxResMode] = useState<boolean>(initialCamSettings.maxResMode);
  const maxResModeRef = useRef<boolean>(initialCamSettings.maxResMode);
  useEffect(() => {
    maxResModeRef.current = maxResMode;
  }, [maxResMode]);
  const [rawPipelineForJpeg, setRawPipelineForJpeg] = useState<boolean>(
    initialCamSettings.rawPipelineForJpeg,
  );
  const rawPipelineForJpegRef = useRef<boolean>(initialCamSettings.rawPipelineForJpeg);
  useEffect(() => {
    rawPipelineForJpegRef.current = rawPipelineForJpeg;
  }, [rawPipelineForJpeg]);

  const [preferredGalleryPackage, setPreferredGalleryPackage] = useState<string | null>(
    initialCamSettings.preferredGalleryPackage,
  );
  const [galleryApps, setGalleryApps] = useState<GalleryAppOption[]>([]);

  const vfFrameRef = useRef<HTMLDivElement | null>(null);
  const [vfContainerSize, setVfContainerSize] = useState<{ width: number; height: number }>({
    width: 0,
    height: 0,
  });
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [optionsMounted, setOptionsMounted] = useState(false);
  const [optionsTab, setOptionsTab] = useState<OptionsTab>('quick');
  const [flipSpinCount, setFlipSpinCount] = useState(0);
  const [hudPulse, setHudPulse] = useState<{ label: string; key: number } | null>(null);
  const hudPulseTimerRef = useRef<number | null>(null);
  const [capabilities, setCapabilities] = useState<CameraCapabilities | null>(null);
  const [pendingOverride, setPendingOverride] = useState<PendingOverride | null>(null);

  const showHudPulse = useCallback((label: string) => {
    setHudPulse({ label, key: Date.now() });
    if (hudPulseTimerRef.current !== null) {
      window.clearTimeout(hudPulseTimerRef.current);
    }
    hudPulseTimerRef.current = window.setTimeout(() => {
      hudPulseTimerRef.current = null;
      setHudPulse(null);
    }, 1150);
  }, []);

  useEffect(() => {
    return () => {
      if (hudPulseTimerRef.current !== null) {
        window.clearTimeout(hudPulseTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (optionsOpen) {
      setOptionsMounted(true);
      return;
    }
    const id = window.setTimeout(() => setOptionsMounted(false), 170);
    return () => window.clearTimeout(id);
  }, [optionsOpen]);

  useEffect(() => {
    saveCameraSettings({
      flashMode,
      gridMode,
      timerMode,
      captureFormat,
      aspectRatio,
      captureMode,
      finalPresetId,
      finalAutoEdit,
      finalOutputDir,
      manualSettings,
      compOptions,
      mirrorFrontCamera,
      portraitMode,
      maxResMode,
      rawPipelineForJpeg,
      preferredGalleryPackage,
    });
  }, [
    flashMode,
    gridMode,
    timerMode,
    captureFormat,
    aspectRatio,
    captureMode,
    finalPresetId,
    finalAutoEdit,
    finalOutputDir,
    manualSettings,
    compOptions,
    mirrorFrontCamera,
    portraitMode,
    maxResMode,
    rawPipelineForJpeg,
    preferredGalleryPackage,
  ]);

  // Discover installed Android gallery apps lazily when Options opens (or on mount)
  useEffect(() => {
    if (!hasNativeGalleryBridge()) return;
    if (optionsOpen || galleryApps.length === 0) {
      setGalleryApps(getInstalledGalleryApps());
    }
  }, [optionsOpen, galleryApps.length]);

  useEffect(() => {
    return () => {
      if (focusDismissTimerRef.current !== null) {
        window.clearTimeout(focusDismissTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!pendingOverride && !optionsOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (pendingOverride) setPendingOverride(null);
        else if (optionsOpen) setOptionsOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [pendingOverride, optionsOpen]);

  const captureFormatRef = useRef<CaptureFormat>(initialCamSettings.captureFormat);
  useEffect(() => {
    captureFormatRef.current = captureFormat;
  }, [captureFormat]);

  const rearTorchActiveRef = useRef(false);
  const torchCameraIdRef = useRef('0');

  const clearCountdown = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    setCountdown(null);
  }, []);

  const clearNativeTimeout = useCallback(() => {
    if (nativeTimeoutRef.current !== null) {
      window.clearTimeout(nativeTimeoutRef.current);
      nativeTimeoutRef.current = null;
    }
  }, []);

  const disableTorch = useCallback(async () => {
    if (!rearTorchActiveRef.current) return;
    rearTorchActiveRef.current = false;
    if (hasNativeLivePreviewBridge()) {
      setNativePreviewTorch(false);
    }
    if (hasNativeCameraBridge()) {
      setNativeTorch(torchCameraIdRef.current, false);
    }
    const track = activeTrackRef.current;
    if (track && typeof track.applyConstraints === 'function') {
      try {
        await track.applyConstraints({
          advanced: [{ torch: false } as MediaTrackConstraintSet],
        });
      } catch {
        // Ignore
      }
    }
  }, []);

  const enableTorch = useCallback(
    async (camId?: string) => {
      if (facingMode !== 'environment') return false;
      const targetId = camId || torchCameraIdRef.current || '0';
      torchCameraIdRef.current = targetId;

      if (hasNativeLivePreviewBridge() && useNativeLive) {
        const ok = setNativePreviewTorch(true);
        if (ok) {
          rearTorchActiveRef.current = true;
          return true;
        }
      }
      if (hasNativeCameraBridge()) {
        const ok = setNativeTorch(targetId, true);
        if (ok) {
          rearTorchActiveRef.current = true;
          return true;
        }
      }
      const track = activeTrackRef.current;
      if (track && typeof track.applyConstraints === 'function') {
        try {
          await track.applyConstraints({
            advanced: [{ torch: true } as MediaTrackConstraintSet],
          });
          rearTorchActiveRef.current = true;
          return true;
        } catch {
          return false;
        }
      }
      return false;
    },
    [facingMode, useNativeLive],
  );

  const setHtmlNativeClass = useCallback((on: boolean) => {
    if (typeof document === 'undefined') return;
    document.documentElement.classList.toggle('filmsim-native-cam-active', on);
  }, []);

  const stopStream = useCallback(() => {
    clearCountdown();
    clearNativeTimeout();
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    activeTrackRef.current = null;
    setReady(false);
  }, [clearCountdown, clearNativeTimeout]);

  const inspectTrackCapabilities = useCallback(
    (stream: MediaStream, facing: 'environment' | 'user', deviceId: string) => {
      const track = stream.getVideoTracks()[0];
      activeTrackRef.current = track ?? null;
      if (!track || typeof track.getCapabilities !== 'function') {
        setZoomOptions([]);
        setWebZoomRange(null);
        setSupportsWebTorch(false);
        return;
      }
      try {
        const caps = track.getCapabilities() as MediaTrackCapabilities & {
          zoom?: { min?: number; max?: number; step?: number };
          torch?: boolean;
        };
        setSupportsWebTorch(Boolean(caps.torch));
        if (caps.zoom && typeof caps.zoom.min === 'number' && typeof caps.zoom.max === 'number') {
          setWebZoomRange({ min: caps.zoom.min, max: caps.zoom.max });
          setZoomOptions(buildZoomChips(deviceId, facing, caps.zoom.min, caps.zoom.max));
        } else {
          setWebZoomRange(null);
          setZoomOptions([]);
        }
      } catch {
        setZoomOptions([]);
        setWebZoomRange(null);
        setSupportsWebTorch(false);
      }
    },
    [],
  );

  const withTimeout = <T,>(promise: Promise<T>, ms: number, label: string): Promise<T> =>
    new Promise<T>((resolve, reject) => {
      const id = window.setTimeout(() => {
        reject(new Error(`${label} timed out`));
      }, ms);
      promise.then(
        (val) => {
          window.clearTimeout(id);
          resolve(val);
        },
        (err) => {
          window.clearTimeout(id);
          reject(err);
        },
      );
    });

  const attachAndPlayStream = useCallback(async (stream: MediaStream, attemptId: number): Promise<boolean> => {
    let video = videoRef.current;
    for (let wait = 0; !video && wait < 10; wait++) {
      if (attemptId !== attemptIdRef.current) return false;
      await new Promise((r) => setTimeout(r, 40));
      video = videoRef.current;
    }
    if (!video || attemptId !== attemptIdRef.current) return false;
    video.srcObject = stream;
    video.muted = true;
    video.playsInline = true;

    await new Promise<void>((resolve) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        video.removeEventListener('playing', done);
        video.removeEventListener('loadeddata', done);
        video.removeEventListener('loadedmetadata', onMeta);
        resolve();
      };
      const onMeta = () => {
        video.play().catch(() => {});
        if (video.videoWidth > 0) done();
      };
      const timer = window.setTimeout(done, 2500);
      video.addEventListener('playing', done);
      video.addEventListener('loadeddata', done);
      video.addEventListener('loadedmetadata', onMeta);
      video.play().then(() => {
        if (video.videoWidth > 0 || video.readyState >= 2) done();
      }).catch(() => {
        // Keep waiting briefly for loadeddata / playing event or timeout
      });
    });

    if (attemptId !== attemptIdRef.current) return false;
    return true;
  }, []);

  const launchNativeSensor = useCallback(
    (sensor: NativeCameraSensor, rawOverride?: boolean) => {
      clearNativeTimeout();
      setError(null);
      setNeedsPermission(false);
      setReady(false);
      setUseNativeLive(true);
      setHtmlNativeClass(true);
      setSelectedNativeSensor(sensor);
      const lensId = `native-${sensor.cameraId}-${sensor.physicalId ?? 'log'}-${sensor.equiv35mm}`;
      setActiveLensId(lensId);
      setActiveMmLabel(`${sensor.equiv35mm}mm`);
      setSwitchingLabel(`Opening ${sensor.equiv35mm}mm…`);

      const wantRaw =
        rawOverride !== undefined
          ? rawOverride
          : captureFormatRef.current !== 'jpg' || rawPipelineForJpegRef.current;
      setNativeMaxResMode(maxResModeRef.current);
      const started = startNativeCameraPreview(sensor, Boolean(wantRaw && sensor.supportsRaw));
      if (!started) {
        setUseNativeLive(false);
        setHtmlNativeClass(false);
        setError('Could not start native Camera2 preview.');
        setSwitchingLabel(null);
        return;
      }

      nativeTimeoutRef.current = window.setTimeout(() => {
        setReady((cur) => {
          if (!cur) {
            setError(`Camera ${sensor.equiv35mm}mm took too long to open. Tap Retry or try another lens.`);
            setSwitchingLabel(null);
          }
          return cur;
        });
      }, 10000);
    },
    [clearNativeTimeout, setHtmlNativeClass],
  );

  const startCamera = useCallback(
    async (mode: 'environment' | 'user', preferredDeviceId?: string, mmHint?: string) => {
      const attemptId = ++attemptIdRef.current;
      await disableTorch();
      stopStream();
      setError(null);
      setNeedsPermission(false);
      setSwitchingLabel(mmHint ? `Switching to ${mmHint}…` : 'Opening camera…');
      setPreviewCropScale(1);

      // Inside Android APK: verify runtime CAMERA permission BEFORE starting camera
      const nativePerm = hasNativeCameraPermission();
      if (nativePerm === false) {
        setUseNativeLive(false);
        setHtmlNativeClass(false);
        setNeedsPermission(true);
        setError('Allow camera permission to start the live viewfinder, or open photos from your gallery.');
        setSwitchingLabel(null);
        return;
      }

      // Discover ALL native Android Camera2 physical sensors (ultrawide, wide, tele, periscope, front!)
      const native = getNativeCameraSensors();
      if (native.length > 0) {
        setNativeSensors(native);
        const rearMain = native.find((s) => s.facing === 'environment' && s.role === 'wide')
          ?? native.find((s) => s.facing === 'environment');
        if (rearMain) torchCameraIdRef.current = rearMain.cameraId;
      }

      // ANDROID APK PRIMARY PATH: Real native Camera2 live TextureView preview!
      // Directly opens ultrawide, wide, telephoto, periscope & front hardware sensors with ZERO digital crop.
      if (hasNativeLivePreviewBridge() && !preferredDeviceId) {
        const sideNative = native.filter((s) => s.facing === mode);
        const targetSensor =
          sideNative.find((s) => s.role === 'wide') ?? sideNative[0] ?? null;
        if (targetSensor) {
          launchNativeSensor(targetSensor);
          return;
        }
      }

      setUseNativeLive(false);
      setHtmlNativeClass(false);

      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        setError('Live camera preview is unavailable in this browser. Open your gallery or system camera below.');
        setSwitchingLabel(null);
        return;
      }

      const candidates: MediaStreamConstraints[] = [];
      if (preferredDeviceId) {
        candidates.push({
          video: {
            deviceId: { exact: preferredDeviceId },
            width: { ideal: 4096 },
            height: { ideal: 3072 },
            frameRate: { ideal: 60, max: 60 },
          },
          audio: false,
        });
        candidates.push({
          video: {
            deviceId: { exact: preferredDeviceId },
            width: { ideal: 1920 },
            height: { ideal: 1440 },
            frameRate: { ideal: 60, max: 60 },
          },
          audio: false,
        });
        candidates.push({
          video: {
            deviceId: { exact: preferredDeviceId },
            width: { ideal: 1920 },
            height: { ideal: 1440 },
          },
          audio: false,
        });
      }
      candidates.push({
        video: {
          facingMode: { ideal: mode },
          width: { ideal: 4096 },
          height: { ideal: 3072 },
          frameRate: { ideal: 60, max: 60 },
        },
        audio: false,
      });
      candidates.push({
        video: {
          facingMode: { ideal: mode },
          width: { ideal: 1920 },
          height: { ideal: 1440 },
          frameRate: { ideal: 60, max: 60 },
        },
        audio: false,
      });
      candidates.push({
        video: {
          facingMode: { ideal: mode },
          width: { ideal: 1920 },
          height: { ideal: 1440 },
        },
        audio: false,
      });
      candidates.push({
        video: { facingMode: mode },
        audio: false,
      });
      candidates.push({
        video: true,
        audio: false,
      });

      let acquiredStream: MediaStream | null = null;
      let lastErr: unknown = null;

      for (let i = 0; i < candidates.length; i++) {
        if (attemptId !== attemptIdRef.current) return;
        setSwitchingLabel(
          i === 0
            ? mmHint
              ? `Switching to ${mmHint}…`
              : 'Starting camera…'
            : 'Connecting camera feed…',
        );
        try {
          const stream = await withTimeout(
            navigator.mediaDevices.getUserMedia(candidates[i]),
            8000,
            'Camera startup',
          );
          if (attemptId !== attemptIdRef.current) {
            stream.getTracks().forEach((t) => t.stop());
            return;
          }
          acquiredStream = stream;
          break;
        } catch (err) {
          lastErr = err;
          if (err instanceof DOMException && err.name === 'NotAllowedError') {
            break;
          }
        }
      }

      if (!acquiredStream) {
        if (attemptId !== attemptIdRef.current) return;
        const isDenied =
          lastErr instanceof DOMException &&
          (lastErr.name === 'NotAllowedError' || lastErr.name === 'PermissionDeniedError');
        setNeedsPermission(isDenied);
        const detail =
          lastErr instanceof Error && lastErr.message
            ? ` (${lastErr.message})`
            : '';
        setError(
          isDenied
            ? 'Camera permission is blocked. Allow camera access or open photos from your gallery.'
            : `Could not start live camera preview${detail}. Try Retry, Device camera, or Open gallery.`,
        );
        setSwitchingLabel(null);
        return;
      }

      try {
        streamRef.current = acquiredStream;
        setSwitchingLabel('Starting preview…');
        const stillCurrent = await attachAndPlayStream(acquiredStream, attemptId);
        if (!stillCurrent) {
          acquiredStream.getTracks().forEach((t) => t.stop());
          return;
        }
        setReady(true);

        const videoEl = videoRef.current;
        if (videoEl && videoEl.videoWidth > 0 && videoEl.videoHeight > 0) {
          setWebRes({ width: videoEl.videoWidth, height: videoEl.videoHeight });
        }

        const track = acquiredStream.getVideoTracks()[0];
        const devId = track?.getSettings?.().deviceId || preferredDeviceId || '';
        setActiveDeviceId(devId);

        let discovered: LensOption[] = [];
        try {
          const allDevices = await navigator.mediaDevices.enumerateDevices();
          if (attemptId !== attemptIdRef.current) return;
          discovered = buildWebLensList(allDevices);
          setWebLenses(discovered);
        } catch {
          // Keep existing list
        }

        const matchedWeb =
          discovered.find((l) => l.deviceId && l.deviceId === devId) ??
          discovered.find((l) => l.facing === mode);

        if (!mmHint) {
          const sideNative = native.filter((s) => s.facing === mode);
          const defaultNative =
            sideNative.find((s) => s.role === 'wide') ?? sideNative[0] ?? null;
          if (defaultNative) {
            setSelectedNativeSensor(defaultNative);
            setActiveLensId(`native-${defaultNative.cameraId}-${defaultNative.physicalId ?? 'log'}-${defaultNative.equiv35mm}`);
            setActiveMmLabel(`${defaultNative.equiv35mm}mm`);
          } else if (matchedWeb) {
            setSelectedNativeSensor(null);
            setActiveLensId(matchedWeb.id);
            setActiveMmLabel(matchedWeb.mmLabel);
          } else {
            setSelectedNativeSensor(null);
            setActiveLensId(devId || null);
            setActiveMmLabel(`${mode === 'user' ? BASE_FRONT_MM : BASE_REAR_MM}mm`);
          }
        }

        inspectTrackCapabilities(acquiredStream, mode, devId);
      } finally {
        if (attemptId === attemptIdRef.current) {
          setSwitchingLabel(null);
        }
      }
    },
    [stopStream, disableTorch, inspectTrackCapabilities, attachAndPlayStream, launchNativeSensor, setHtmlNativeClass],
  );

  // Listen for native Camera2 live preview state events
  useEffect(() => {
    if (!active) return;
    window.__filmsimNativeCameraState = (ev: NativeCameraStateEvent) => {
      setActiveNativeInfo(ev);
      if (ev.state === 'opening') {
        setReady(false);
        setError(null);
        if (ev.equiv35mm) {
          setSwitchingLabel(`Opening ${ev.equiv35mm}mm…`);
        }
      } else if (ev.state === 'streaming') {
        clearNativeTimeout();
        setError(null);
        setNeedsPermission(false);
        setReady(true);
        setSwitchingLabel(null);
        if (ev.equiv35mm) setActiveMmLabel(`${ev.equiv35mm}mm`);
        if (ev.capabilities) setCapabilities(ev.capabilities);
      } else if (ev.state === 'error') {
        clearNativeTimeout();
        setReady(false);
        setSwitchingLabel(null);
        setError(ev.error || 'Could not open camera lens. Try another lens or tap Retry.');
      }
    };
    return () => {
      if (window.__filmsimNativeCameraState) {
        delete window.__filmsimNativeCameraState;
      }
    };
  }, [active, clearNativeTimeout]);

  // Push Manual / Comp / Selfie-Mirror / Aspect-Ratio / High-Res / Portrait controls directly into live Camera2 session
  useEffect(() => {
    if (!active || !ready || !useNativeLive) return;
    applyNativeControls(
      manualSettings,
      compOptions,
      mirrorFrontCamera,
      aspectRatio,
      maxResMode,
      portraitMode,
    );
  }, [
    active,
    ready,
    useNativeLive,
    manualSettings,
    compOptions,
    mirrorFrontCamera,
    aspectRatio,
    maxResMode,
    portraitMode,
  ]);

  useEffect(() => {
    if (!active || !useNativeLive) return;
    setNativeMirrorFront(mirrorFrontCamera);
  }, [active, ready, useNativeLive, mirrorFrontCamera]);

  useEffect(() => {
    if (!active || !useNativeLive) return;
    setNativeAspectRatio(aspectRatio);
  }, [active, ready, useNativeLive, aspectRatio]);

  useEffect(() => {
    if (!active || !useNativeLive) return;
    setNativeMaxResMode(maxResMode);
  }, [active, ready, useNativeLive, maxResMode]);

  // Measure outer viewfinder container for exact 1:1 WYSIWYG aspect-ratio framing
  useEffect(() => {
    const el = vfContainerRef.current;
    if (!el) return;
    const update = () => {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) {
        setVfContainerSize((prev) =>
          Math.abs(prev.width - r.width) < 0.5 && Math.abs(prev.height - r.height) < 0.5
            ? prev
            : { width: r.width, height: r.height },
        );
      }
    };
    update();
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(update);
      ro.observe(el);
      return () => ro.disconnect();
    }
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, [active]);

  const liveFilterMatrices = useMemo(
    () =>
      buildLiveFilterMatrices(
        selectedProfileId,
        manualSettings.evComp,
        manualSettings.wbMode,
      ),
    [selectedProfileId, manualSettings.evComp, manualSettings.wbMode],
  );

  // Sync live film look + EV/WB ColorMatrix directly onto native Android Camera2 TextureView
  useEffect(() => {
    if (!active || !useNativeLive) {
      setNativePreviewFilter(null);
      return;
    }
    if (!ready) return;
    setNativePreviewFilter(liveFilterMatrices?.androidMatrix ?? null);
  }, [active, ready, useNativeLive, liveFilterMatrices]);

  useEffect(() => {
    return () => {
      setNativePreviewFilter(null);
    };
  }, []);

  // Listen for native Android permission dialog results & app-settings returns
  useEffect(() => {
    if (!active) return;
    window.__filmsimPermissionsUpdated = (cameraGranted: boolean) => {
      if (cameraGranted) {
        setNeedsPermission(false);
        setError(null);
        startCamera(facingMode);
      } else {
        setNeedsPermission(true);
        setError('Camera permission is required for the live viewfinder. Allow access or open your gallery.');
        setSwitchingLabel(null);
      }
    };
    return () => {
      if (window.__filmsimPermissionsUpdated) {
        delete window.__filmsimPermissionsUpdated;
      }
    };
  }, [active, facingMode, startCamera]);

  // Start / stop stream when switching between Camera & Edit modes
  useEffect(() => {
    if (active) {
      startCamera(facingMode);
    } else {
      attemptIdRef.current += 1;
      disableTorch();
      setNativeScreenFlashBrightness(false);
      stopStream();
      if (hasNativeLivePreviewBridge()) {
        stopNativeCameraPreview();
      }
      setUseNativeLive(false);
      setHtmlNativeClass(false);
    }
    return () => {
      attemptIdRef.current += 1;
      disableTorch();
      setNativeScreenFlashBrightness(false);
      stopStream();
      if (hasNativeLivePreviewBridge()) {
        stopNativeCameraPreview();
      }
      setUseNativeLive(false);
      setHtmlNativeClass(false);
    };
  }, [active, facingMode, startCamera, stopStream, disableTorch, setHtmlNativeClass]);

  // Keep torch synced when user selects Torch mode on rear camera
  useEffect(() => {
    if (!active || !ready) return;
    if (facingMode === 'environment' && flashMode === 'torch') {
      enableTorch(selectedNativeSensor?.cameraId);
    } else {
      disableTorch();
    }
  }, [active, ready, facingMode, flashMode, selectedNativeSensor, enableTorch, disableTorch]);

  // Merge ALL available sensors for the current side (prioritizing native Android Camera2 physical sensors!)
  const visibleLenses = useMemo((): LensOption[] => {
    const sideNative = nativeSensors.filter((s) => s.facing === facingMode);
    if (sideNative.length >= 2) {
      return sideNative.map((s) => {
        const modeTag =
          s.mode === 'direct'
            ? 'Direct sensor'
            : s.mode === 'physical'
              ? 'Physical sensor'
              : s.mode === 'zoom'
                ? 'Optical zoom'
                : 'Logical sensor';
        const mpTag = s.maxMp ? ` · ${s.maxMp}MP` : '';
        return {
          id: `native-${s.cameraId}-${s.physicalId ?? 'log'}-${s.equiv35mm}`,
          deviceId: activeDeviceId,
          facing: s.facing,
          focalMm: s.equiv35mm,
          mmLabel: `${s.equiv35mm}mm`,
          rawLabel: `${s.role} · ${s.equiv35mm}mm (${modeTag}${mpTag})`,
          nativeSensor: s,
        };
      });
    }
    const physicalWeb = webLenses.filter((l) => l.facing === facingMode);
    if (physicalWeb.length >= 2) return physicalWeb;
    if (zoomOptions.length >= 2) return zoomOptions;
    if (sideNative.length === 1) {
      const s = sideNative[0];
      return [{
        id: `native-${s.cameraId}-${s.physicalId ?? 'log'}-${s.equiv35mm}`,
        deviceId: activeDeviceId,
        facing: s.facing,
        focalMm: s.equiv35mm,
        mmLabel: `${s.equiv35mm}mm`,
        rawLabel: `${s.role} · ${s.equiv35mm}mm`,
        nativeSensor: s,
      }];
    }
    if (physicalWeb.length === 1) return physicalWeb;
    return zoomOptions;
  }, [nativeSensors, webLenses, zoomOptions, facingMode, activeDeviceId]);

  const handleSelectLens = async (lens: LensOption) => {
    setActiveLensId(lens.id);
    setActiveMmLabel(lens.mmLabel);
    showHudPulse(lens.mmLabel);

    // 1. Native Android Camera2 physical sensor (REAL live ultrawide / main / tele / periscope feed!)
    if (lens.nativeSensor) {
      const sensor = lens.nativeSensor;
      if (hasNativeLivePreviewBridge() && useNativeLive) {
        vfBaseNativeZoomRef.current = sensor.mode === 'zoom' ? Math.max(0.1, sensor.zoomRatio || 1) : 1;
        vfZoomRef.current = 1;
        setVfZoom(1);
        setPreviewCropScale(1);
        launchNativeSensor(sensor);
        return;
      }

      setSelectedNativeSensor(sensor);
      const sideNative = nativeSensors.filter((s) => s.facing === facingMode);
      const base = sideNative.find((s) => s.role === 'wide') ?? sideNative[0];
      const baseMm = base?.equiv35mm || (facingMode === 'user' ? BASE_FRONT_MM : BASE_REAR_MM);
      const desiredRatio = sensor.equiv35mm / baseMm;

      // Also steer live WebView zoom if WebView supports that zoom ratio
      if (activeTrackRef.current && webZoomRange) {
        const clamped = Math.max(webZoomRange.min, Math.min(webZoomRange.max, desiredRatio));
        try {
          await activeTrackRef.current.applyConstraints({
            advanced: [{ zoom: clamped } as MediaTrackConstraintSet],
          });
          // If WebView could zoom close to target, no CSS crop needed
          if (Math.abs(clamped - desiredRatio) < 0.25) {
            setPreviewCropScale(1);
          } else if (desiredRatio > 1.05) {
            setPreviewCropScale(Math.min(3.5, desiredRatio / Math.max(1, clamped)));
          } else {
            setPreviewCropScale(1);
          }
          vfZoomRef.current = 1;
          setVfZoom(1);
          return;
        } catch {
          // Fall through to framing hint
        }
      }

      // Preview crop indicator for tele when WebView cannot switch physical sensor;
      // real full-res physical sensor opens automatically on Shutter tap!
      if (desiredRatio > 1.15) {
        const nextScale = Math.min(3.5, desiredRatio);
        setPreviewCropScale(nextScale);
        vfZoomRef.current = nextScale;
        setVfZoom(nextScale);
      } else {
        setPreviewCropScale(1);
        vfZoomRef.current = 1;
        setVfZoom(1);
      }
      return;
    }

    // 2. WebView hardware zoom stop
    if (typeof lens.zoomTarget === 'number' && activeTrackRef.current) {
      setSelectedNativeSensor(null);
      setPreviewCropScale(1);
      vfZoomRef.current = 1;
      setVfZoom(1);
      try {
        await activeTrackRef.current.applyConstraints({
          advanced: [{ zoom: lens.zoomTarget } as MediaTrackConstraintSet],
        });
      } catch {
        // Ignore unsupported zoom step
      }
      return;
    }

    // 3. Separate WebView videoinput deviceId
    setSelectedNativeSensor(null);
    setPreviewCropScale(1);
    vfZoomRef.current = 1;
    setVfZoom(1);
    await startCamera(lens.facing, lens.deviceId, lens.mmLabel);
  };

  const handleFlip = () => {
    setFlipSpinCount((n) => n + 1);
    setZoomOptions([]);
    setSelectedNativeSensor(null);
    setPreviewCropScale(1);
    vfBaseNativeZoomRef.current = 1;
    vfZoomRef.current = 1;
    setVfZoom(1);
    if (facingMode === 'environment' && flashMode === 'torch') {
      setFlashMode('off');
    }
    setFacingMode((prev) => (prev === 'environment' ? 'user' : 'environment'));
  };

  const isManualAe =
    manualSettings.mode === 'manual' &&
    (manualSettings.iso !== null || manualSettings.exposureTimeNs !== null);

  const requestOverride = (spec: PendingOverride) => {
    setPendingOverride((cur) => cur ?? spec);
  };

  const applyFormatChange = (
    next: CaptureFormat,
    nextComp?: CompPhotoOptions,
    toastSuffix?: string,
  ) => {
    const prevNeedsRaw = captureFormat !== 'jpg' || rawPipelineForJpegRef.current;
    const nextNeedsRaw = next !== 'jpg' || rawPipelineForJpegRef.current;
    if (nextComp) setCompOptions(nextComp);
    setCaptureFormat(next);
    if (selectedNativeSensor && prevNeedsRaw !== nextNeedsRaw) {
      launchNativeSensor(selectedNativeSensor, nextNeedsRaw);
    }
    const baseMsg =
      next === 'jpg'
        ? 'Capture format: JPEG'
        : next === 'raw'
          ? 'Capture format: DNG RAW (saved to DCIM/FilmSim)'
          : 'Capture format: RAW + JPEG (DNG archived to DCIM/FilmSim)';
    onToast(toastSuffix ? `${baseMsg} · ${toastSuffix}` : baseMsg, 'info');
  };

  const cycleFlash = () => {
    const order: FlashMode[] =
      facingMode === 'environment'
        ? hasNativeCameraBridge() || supportsWebTorch
          ? ['off', 'auto', 'on', 'torch']
          : ['off', 'auto', 'on']
        : ['off', 'auto', 'on'];
    const idx = order.indexOf(flashMode);
    const next = order[(idx + 1) % order.length];

    const isRearStrobe = facingMode === 'environment' && (next === 'auto' || next === 'on');
    if (isRearStrobe) {
      const conflicts: ConflictDetail[] = [];
      if (isManualAe) {
        conflicts.push({
          setting: 'Manual ISO / Shutter',
          action: 'Switch back to Auto exposure',
          reason: 'Rear strobe flash requires auto-exposure metering to fire.',
        });
      }
      if (compOptions.hdr) {
        conflicts.push({
          setting: 'HDR',
          action: 'Turn OFF',
          reason: `Strobe flash upsets the ${getCompCounts(compOptions).hdrCount}-frame HDR exposure bracket.`,
        });
      }
      if (conflicts.length > 0) {
        requestOverride({
          title: `Enable Flash (${next === 'auto' ? 'Auto' : 'On'})?`,
          summary: 'Flash conflicts with your current exposure settings. Turn them off automatically to continue:',
          conflicts,
          apply: () => {
            if (isManualAe) {
              setManualSettings((prev) => ({
                ...prev,
                mode: 'auto',
                iso: null,
                exposureTimeNs: null,
              }));
            }
            if (compOptions.hdr) {
              setCompOptions((prev) => ({ ...prev, hdr: false }));
            }
            setFlashMode(next);
            const turnedOff = [
              isManualAe ? 'Manual AE → Auto' : null,
              compOptions.hdr ? 'HDR OFF' : null,
            ].filter(Boolean);
            onToast(`Flash ${next === 'auto' ? 'Auto' : 'On'} · ${turnedOff.join(', ')}`, 'info');
          },
        });
        return;
      }
    }

    setFlashMode(next);
    showHudPulse(`Flash · ${next === 'off' ? 'Off' : next === 'auto' ? 'Auto' : next === 'on' ? 'On' : 'Torch'}`);
  };

  const cycleGrid = () => {
    setGridMode((prev) => {
      const next = prev === 'off' ? 'thirds' : prev === 'thirds' ? 'golden' : 'off';
      showHudPulse(`Grid · ${next === 'off' ? 'Off' : next === 'thirds' ? '3×3' : 'Golden'}`);
      return next;
    });
  };

  const cycleTimer = () => {
    setTimerMode((prev) => {
      const next = prev === 0 ? 3 : prev === 3 ? 10 : 0;
      showHudPulse(`Timer · ${next === 0 ? 'Off' : `${next}s`}`);
      return next;
    });
  };

  const activeSupportsRaw = Boolean(
    useNativeLive && (selectedNativeSensor?.supportsRaw || capabilities?.supportsRaw),
  );

  const activeSupportsMaxRes = Boolean(
    useNativeLive && (capabilities?.supportsMaxRes || selectedNativeSensor?.supportsMaxRes),
  );
  const activeMaxResMp =
    capabilities?.maxResMp || selectedNativeSensor?.maxResMp || 0;

  const cycleFormat = () => {
    if (!activeSupportsRaw) {
      onToast(
        useNativeLive
          ? 'This lens does not support hardware DNG RAW capture.'
          : 'RAW (.dng) capture requires the Android APK on a RAW-capable camera.',
        'info',
      );
      return;
    }
    const order: CaptureFormat[] = ['jpg', 'raw', 'raw+jpg'];
    const next = order[(order.indexOf(captureFormat) + 1) % order.length];

    if (next === 'raw' || next === 'raw+jpg') {
      const conflicts: ConflictDetail[] = [];
      if (compOptions.hdr) {
        conflicts.push({
          setting: 'HDR',
          action: 'Turn OFF',
          reason: 'RAW captures a single sensor frame, not a multi-exposure bracket.',
        });
      }
      if (compOptions.denoise) {
        conflicts.push({
          setting: 'Denoise',
          action: 'Turn OFF',
          reason: 'RAW skips multi-frame noise merging to keep sensor data authentic.',
        });
      }
      if (compOptions.antiBlur) {
        conflicts.push({
          setting: 'Anti-Blur',
          action: 'Turn OFF',
          reason: `RAW captures a single frame instead of a ${getCompCounts(compOptions).antiBlurCount}-shot burst.`,
        });
      }
      if (next === 'raw' && compOptions.detail) {
        conflicts.push({
          setting: 'Detail',
          action: 'Turn OFF',
          reason: 'DNG RAW is not sharpened (use R+J to sharpen the companion JPEG).',
        });
      }

      if (conflicts.length > 0) {
        requestOverride({
          title: `Switch to ${next === 'raw' ? 'RAW' : 'RAW + JPG'}?`,
          summary: 'Single-frame RAW conflicts with active computational processing. Turn these off automatically to continue:',
          conflicts,
          apply: () => {
            const nextComp: CompPhotoOptions = {
              ...compOptions,
              hdr: false,
              denoise: false,
              antiBlur: false,
              detail: next === 'raw' ? false : compOptions.detail,
            };
            const turnedOff = conflicts.map((c) => `${c.setting} OFF`).join(', ');
            applyFormatChange(next, nextComp, turnedOff);
          },
        });
        return;
      }
    }

    applyFormatChange(next);
  };

  const seedManualExposure = useCallback((): { iso: number; exposureTimeNs: number } => {
    const caps = capabilities ?? DEFAULT_CAPS;
    const { usableIso, usableShutter } = getUsableExposureStops(caps);
    const metered = useNativeLive ? getNativeMeteredExposure() : null;
    const rawIso = metered?.iso ?? 200;
    const rawExp = metered?.exposureTimeNs ?? 16_666_667;
    return {
      iso: snapToNearestStop(Math.max(caps.isoMin, Math.min(caps.isoMax, rawIso)), usableIso),
      exposureTimeNs: snapToNearestStop(
        Math.max(caps.expMinNs, Math.min(Math.min(caps.expMaxNs, 30_000_000_000), rawExp)),
        usableShutter,
      ),
    };
  }, [capabilities, useNativeLive]);

  const updateManual = (patch: Partial<ManualCameraSettings>) => {
    // Switching explicitly to Auto or clearing either ISO or Shutter returns BOTH to Auto AE
    // (phone Camera2 hardware has no shutter-priority or ISO-priority mode).
    const clearingAe =
      patch.mode === 'auto' ||
      ('iso' in patch && patch.iso === null) ||
      ('exposureTimeNs' in patch && patch.exposureTimeNs === null);

    if (clearingAe) {
      setManualSettings((prev) => ({
        ...prev,
        ...patch,
        mode: 'auto',
        iso: null,
        exposureTimeNs: null,
      }));
      return;
    }

    const enteringOrUpdatingManual =
      patch.mode === 'manual' ||
      ('iso' in patch && typeof patch.iso === 'number') ||
      ('exposureTimeNs' in patch && typeof patch.exposureTimeNs === 'number');

    // Normalize patch so BOTH ISO and Shutter always carry concrete manual values together
    let normalizedPatch: Partial<ManualCameraSettings> = patch;
    if (enteringOrUpdatingManual) {
      const seeded = seedManualExposure();
      const coupledIso =
        'iso' in patch && typeof patch.iso === 'number'
          ? patch.iso
          : manualSettings.iso ?? seeded.iso;
      const coupledExp =
        'exposureTimeNs' in patch && typeof patch.exposureTimeNs === 'number'
          ? patch.exposureTimeNs
          : manualSettings.exposureTimeNs ?? seeded.exposureTimeNs;
      normalizedPatch = {
        ...patch,
        mode: 'manual',
        iso: coupledIso,
        exposureTimeNs: coupledExp,
      };
    }

    const willBeManualAe = enteringOrUpdatingManual || isManualAe;

    // Case 1: Entering Manual ISO+Shutter while EV Comp or rear Flash is active
    if (!isManualAe && willBeManualAe) {
      const conflicts: ConflictDetail[] = [];
      if (manualSettings.evComp !== 0) {
        conflicts.push({
          setting: `EV Comp (${manualSettings.evComp > 0 ? `+${manualSettings.evComp.toFixed(1)}` : manualSettings.evComp.toFixed(1)})`,
          action: 'Reset to 0.0',
          reason: 'EV compensation only applies in Auto exposure mode.',
        });
      }
      if (facingMode === 'environment' && (flashMode === 'on' || flashMode === 'auto')) {
        conflicts.push({
          setting: `Flash (${flashMode === 'auto' ? 'Auto' : 'On'})`,
          action: 'Turn OFF',
          reason: 'Rear strobe flash requires Auto exposure metering.',
        });
      }
      if (conflicts.length > 0) {
        requestOverride({
          title: 'Switch to Manual Exposure?',
          summary: 'Manual mode locks both ISO and shutter together. Turn off conflicting auto-exposure settings to continue:',
          conflicts,
          apply: () => {
            setManualSettings((prev) => ({
              ...prev,
              ...normalizedPatch,
              mode: 'manual',
              evComp: 0,
            }));
            if (facingMode === 'environment' && (flashMode === 'on' || flashMode === 'auto')) {
              setFlashMode('off');
            }
            onToast(`Manual exposure enabled · ${conflicts.map((c) => c.setting.split(' (')[0] + ' OFF').join(', ')}`, 'info');
          },
        });
        return;
      }
    }

    // Case 2: Adjusting EV Comp to non-zero while Manual ISO+Shutter is active
    if ('evComp' in patch && patch.evComp !== 0 && isManualAe) {
      const activeParts = [
        manualSettings.iso !== null ? `ISO ${manualSettings.iso}` : null,
        manualSettings.exposureTimeNs !== null ? formatShutterNs(manualSettings.exposureTimeNs) : null,
      ]
        .filter(Boolean)
        .join(' / ');
      requestOverride({
        title: 'Use EV Compensation?',
        summary: 'EV Comp only works in Auto exposure mode. Reset manual exposure settings to continue:',
        conflicts: [
          {
            setting: `Manual Exposure (${activeParts})`,
            action: 'Switch back to Auto',
            reason: 'Locked ISO & Shutter ignores EV compensation.',
          },
        ],
        apply: () => {
          setManualSettings((prev) => ({
            ...prev,
            mode: 'auto',
            iso: null,
            exposureTimeNs: null,
            evComp: patch.evComp ?? 0,
          }));
          onToast('Switched to Auto exposure for EV Comp', 'info');
        },
      });
      return;
    }

    setManualSettings((prev) => ({ ...prev, ...normalizedPatch }));
  };

  const resetManual = () => {
    setManualSettings(DEFAULT_MANUAL_SETTINGS);
  };

  const toggleComp = (key: CompToggleKey) => {
    const turningOn = !compOptions[key];
    if (!turningOn) {
      setCompOptions((prev) => ({ ...prev, [key]: false }));
      return;
    }

    const conflicts: ConflictDetail[] = [];
    const labelMap: Record<CompToggleKey, string> = {
      stabilize: 'Stabilize',
      antiBlur: 'Anti-Blur',
      denoise: 'Denoise',
      hdr: 'HDR',
      detail: 'Detail',
    };

    const counts = getCompCounts(compOptions);
    if (key === 'hdr') {
      if (captureFormat !== 'jpg') {
        conflicts.push({
          setting: `Format (${captureFormat === 'raw+jpg' ? 'R+J' : 'RAW'})`,
          action: 'Switch to JPG',
          reason: `HDR merges a ${counts.hdrCount}-exposure JPEG bracket.`,
        });
      }
      if (facingMode === 'environment' && (flashMode === 'on' || flashMode === 'auto')) {
        conflicts.push({
          setting: `Flash (${flashMode === 'auto' ? 'Auto' : 'On'})`,
          action: 'Turn OFF',
          reason: 'Rear flash disrupts bracketed HDR exposures.',
        });
      }
    } else if (key === 'denoise') {
      if (captureFormat !== 'jpg') {
        conflicts.push({
          setting: `Format (${captureFormat === 'raw+jpg' ? 'R+J' : 'RAW'})`,
          action: 'Switch to JPG',
          reason: `Multi-frame Denoise merges ${counts.denoiseCount} JPEG frames.`,
        });
      }
    } else if (key === 'antiBlur') {
      if (captureFormat !== 'jpg') {
        conflicts.push({
          setting: `Format (${captureFormat === 'raw+jpg' ? 'R+J' : 'RAW'})`,
          action: 'Switch to JPG',
          reason: `Anti-Blur selects the sharpest frame from a ${counts.antiBlurCount}-shot burst.`,
        });
      }
    } else if (key === 'detail' && captureFormat === 'raw') {
      conflicts.push({
        setting: 'Format (RAW)',
        action: 'Switch to R+J (RAW + JPG)',
        reason: 'Detail sharpening cannot modify a pure DNG; R+J applies it to the JPEG copy.',
      });
    }

    if (conflicts.length > 0) {
      requestOverride({
        title: `Turn on ${labelMap[key]}?`,
        summary: `${labelMap[key]} conflicts with active settings. Automatically turn them off / switch to continue:`,
        conflicts,
        apply: () => {
          const nextComp: CompPhotoOptions = {
            ...compOptions,
            [key]: true,
          };
          setCompOptions(nextComp);

          if ((key === 'hdr' || key === 'denoise' || key === 'antiBlur') && captureFormat !== 'jpg') {
            applyFormatChange('jpg', nextComp);
          } else if (key === 'detail' && captureFormat === 'raw') {
            applyFormatChange('raw+jpg', nextComp);
          }

          if (key === 'hdr' && facingMode === 'environment' && (flashMode === 'on' || flashMode === 'auto')) {
            setFlashMode('off');
          }

          onToast(`${labelMap[key]} ON · ${conflicts.map((c) => c.setting.split(' (')[0] + ' updated').join(', ')}`, 'info');
        },
      });
      return;
    }

    setCompOptions((prev) => ({ ...prev, [key]: true }));
  };

  const measureIsDark = (): boolean => {
    const video = videoRef.current;
    if (!video || video.videoWidth === 0) return false;
    const c = document.createElement('canvas');
    c.width = 24;
    c.height = 24;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    if (!ctx) return false;
    ctx.drawImage(video, 0, 0, 24, 24);
    const data = ctx.getImageData(0, 0, 24, 24).data;
    c.width = 0;
    c.height = 0;
    let sum = 0;
    const n = data.length / 4;
    for (let i = 0; i < data.length; i += 4) {
      sum += (0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]) / 255;
    }
    return sum / n < 0.34;
  };

  const grabPreviewCanvasForMeter = useCallback((): HTMLCanvasElement | null => {
    const video = videoRef.current;
    if (!video || video.videoWidth === 0 || video.videoHeight === 0) return null;
    const maxEdge = 320;
    const scale = Math.min(1, maxEdge / Math.max(video.videoWidth, video.videoHeight));
    const w = Math.max(24, Math.round(video.videoWidth * scale));
    const h = Math.max(24, Math.round(video.videoHeight * scale));
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    if (!ctx) {
      c.width = 0;
      c.height = 0;
      return null;
    }
    ctx.drawImage(video, 0, 0, w, h);
    return c;
  }, []);

  const flushPendingZoom = useCallback(() => {
    vfZoomRafRef.current = null;
    const requested = vfPendingZoomRef.current;
    vfPendingZoomRef.current = null;
    if (requested === null) return;

    const maxZoom = useNativeLive ? 8 : 5;
    const clamped = Math.max(1, Math.min(maxZoom, requested));
    const displayZoom = Math.round(clamped * 100) / 100;
    vfZoomRef.current = displayZoom;
    setVfZoom(displayZoom);

    if (useNativeLive && hasNativeLivePreviewBridge()) {
      const targetRatio = Math.max(0.5, vfBaseNativeZoomRef.current * clamped);
      setNativePreviewZoom(targetRatio);
      return;
    }

    const track = activeTrackRef.current;
    if (track && webZoomRange && typeof track.applyConstraints === 'function') {
      const hwMin = Math.max(0.5, webZoomRange.min);
      const hwTarget = Math.max(hwMin, Math.min(webZoomRange.max, clamped));
      track
        .applyConstraints({
          advanced: [{ zoom: hwTarget } as MediaTrackConstraintSet],
        })
        .catch(() => {
          // Hardware zoom unavailable; fall back to CSS crop below
        });
      const extraCrop = clamped > webZoomRange.max ? clamped / Math.max(1, webZoomRange.max) : 1;
      setPreviewCropScale(Math.max(1, Math.min(5, extraCrop)));
      return;
    }

    setPreviewCropScale(clamped);
  }, [useNativeLive, webZoomRange]);

  const applyViewfinderZoom = useCallback(
    (nextZoom: number) => {
      vfPendingZoomRef.current = nextZoom;
      if (vfZoomRafRef.current === null) {
        vfZoomRafRef.current = window.requestAnimationFrame(flushPendingZoom);
      }
    },
    [flushPendingZoom],
  );

  const resetViewfinderZoom = useCallback(() => {
    applyViewfinderZoom(1);
  }, [applyViewfinderZoom]);

  useEffect(() => {
    return () => {
      if (vfZoomRafRef.current !== null) {
        window.cancelAnimationFrame(vfZoomRafRef.current);
        vfZoomRafRef.current = null;
      }
    };
  }, []);

  // Mouse-wheel and Windows Precision Trackpad pinch zoom on the viewfinder
  useEffect(() => {
    const el = vfContainerRef.current;
    if (!el || !active || !ready || error) return;

    const onWheel = (e: WheelEvent) => {
      if (pendingOverride) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest('[data-vf-controls="true"]')) return;
      if (Math.abs(e.deltaY) < 0.01) return;
      e.preventDefault();
      // Precision trackpad pinch fires wheel events with ctrlKey=true
      const sensitivity = e.ctrlKey || e.metaKey ? 0.0085 : 0.0022;
      const factor = Math.exp(-e.deltaY * sensitivity);
      applyViewfinderZoom(vfZoomRef.current * factor);
    };

    el.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      el.removeEventListener('wheel', onWheel);
    };
  }, [active, ready, error, pendingOverride, applyViewfinderZoom]);

  // Keep native zoom base synced when switching between sensors automatically
  useEffect(() => {
    if (useNativeLive && activeNativeInfo?.mode === 'zoom') {
      vfBaseNativeZoomRef.current = Math.max(0.1, activeNativeInfo.zoomRatio || 1);
    } else if (useNativeLive && activeNativeInfo?.state === 'streaming') {
      vfBaseNativeZoomRef.current = 1;
    }
  }, [useNativeLive, activeNativeInfo]);

  const scheduleFocusDismiss = useCallback(() => {
    if (focusDismissTimerRef.current !== null) {
      window.clearTimeout(focusDismissTimerRef.current);
      focusDismissTimerRef.current = null;
    }
    focusDismissTimerRef.current = window.setTimeout(() => {
      focusDismissTimerRef.current = null;
      setFocusRing(null);
    }, 1150);
  }, []);

  const setViewfinderEv = useCallback(
    (nextRaw: number) => {
      const evMin = capabilities?.evMin ?? -2;
      const evMax = capabilities?.evMax ?? 2;
      const evStep = capabilities?.evStep && capabilities.evStep > 0 ? capabilities.evStep : 0.25;
      const snapped = Math.round(nextRaw / evStep) * evStep;
      const clamped = Math.max(evMin, Math.min(evMax, Number(snapped.toFixed(2))));
      const wasManual =
        manualSettings.mode === 'manual' &&
        (manualSettings.iso !== null || manualSettings.exposureTimeNs !== null);
      setManualSettings((prev) => ({
        ...prev,
        mode: 'auto',
        iso: null,
        exposureTimeNs: null,
        evComp: clamped,
      }));
      if (wasManual) {
        showHudPulse(`Auto AE · EV ${clamped > 0 ? '+' : ''}${clamped.toFixed(1)}`);
      }
    },
    [capabilities, manualSettings.mode, manualSettings.iso, manualSettings.exposureTimeNs, showHudPulse],
  );

  const handleTapFocus = async (clientX: number, clientY: number) => {
    const targetEl = vfFrameRef.current || vfContainerRef.current;
    if (!ready || error || pendingOverride || !targetEl) return;
    const rect = targetEl.getBoundingClientRect();
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    if (x < 0 || y < 0 || x > rect.width || y > rect.height) return;
    const normX = x / Math.max(1, rect.width);
    const normY = y / Math.max(1, rect.height);

    const runFocus = async () => {
      setEvSliderOpen(false);
      setFocusRing({ x, y, key: Date.now() });
      scheduleFocusDismiss();

      if (useNativeLive && hasNativeLivePreviewBridge()) {
        focusNativePreviewAt(normX, normY);
        return;
      }

      const track = activeTrackRef.current;
      if (track && typeof track.applyConstraints === 'function') {
        try {
          await track.applyConstraints({
            advanced: [{
              focusMode: 'single-shot',
              pointsOfInterest: [{ x: normX, y: normY }],
            } as unknown as MediaTrackConstraintSet],
          });
        } catch {
          // Unsupported on some browsers/WebViews
        }
      }
    };

    if (manualSettings.focusDistance !== null) {
      requestOverride({
        title: 'Switch back to Autofocus?',
        summary: 'Tap-to-focus conflicts with Manual Focus. Turn off Manual Focus to focus here:',
        conflicts: [
          {
            setting: `Manual Focus (${manualSettings.focusDistance <= 0.1 ? '∞' : `${manualSettings.focusDistance.toFixed(1)}D`})`,
            action: 'Switch to AF',
            reason: 'Manual focus locks lens distance and ignores tap-to-focus.',
          },
        ],
        apply: () => {
          setManualSettings((prev) => ({ ...prev, focusDistance: null }));
          window.setTimeout(() => {
            runFocus();
          }, 60);
        },
      });
      return;
    }

    await runFocus();
  };

  const triggerShutterFeedback = useCallback(() => {
    setShutterBlink(true);
    window.setTimeout(() => setShutterBlink(false), 110);
    try {
      navigator.vibrate?.(12);
    } catch {
      // Ignore if vibration unsupported
    }
  }, []);

  // Non-blocking background capture: shutter immediately stays ready for rapid shooting
  const executeCapture = useCallback(() => {
    if (!ready || error || screenFlashBusyRef.current || legacySwitchBusyRef.current) return;

    const isDark = useNativeLive ? isNativeSceneDark() : measureIsDark();
    const shouldFireFlash = flashMode === 'on' || (flashMode === 'auto' && isDark);
    const snapshotProfileId = selectedProfileId;
    const snapshotMmLabel = activeMmLabel;
    const snapshotFormat: CaptureFormat = activeSupportsRaw ? captureFormat : 'jpg';
    const snapshotManual = manualSettings;
    const snapshotComp = compOptions;
    const snapshotMirror = mirrorFrontCamera;
    const snapshotAspect = aspectRatio;
    const snapshotMaxRes = maxResModeRef.current;
    const snapshotPortrait = portraitModeRef.current;
    const snapshotRawInRam =
      useNativeLive &&
      activeSupportsRaw &&
      snapshotFormat === 'jpg' &&
      rawPipelineForJpegRef.current;

    // Case 0: Real native Camera2 live preview still capture (concurrent background queue)
    if (useNativeLive && hasNativeLivePreviewBridge()) {
      const nativeFlash: 'off' | 'auto' | 'on' =
        facingMode === 'user' || flashMode === 'torch'
          ? 'off'
          : flashMode === 'on'
            ? 'on'
            : flashMode === 'auto'
              ? 'auto'
              : 'off';

      const dispatchNativeShot = (usedScreenFlash: boolean) => {
        triggerShutterFeedback();
        inFlightCapturesRef.current += 1;
        onNativePendingChange(inFlightCapturesRef.current);
        void (async () => {
          try {
            const file = await captureNativeLiveStill(
              nativeFlash,
              snapshotMmLabel,
              snapshotFormat,
              snapshotManual,
              snapshotComp,
              undefined,
              snapshotMirror,
              snapshotAspect,
              snapshotMaxRes,
              snapshotPortrait,
              snapshotRawInRam,
            );
            onCapture(file, snapshotProfileId);
          } catch (err) {
            const msg = err instanceof Error ? err.message : '';
            if (snapshotRawInRam && msg.includes('RAW_RAM_FALLBACK')) {
              try {
                const fallbackFile = await captureNativeLiveStill(
                  nativeFlash,
                  snapshotMmLabel,
                  'jpg',
                  snapshotManual,
                  snapshotComp,
                  undefined,
                  snapshotMirror,
                  snapshotAspect,
                  snapshotMaxRes,
                  snapshotPortrait,
                  false,
                );
                onCapture(fallbackFile, snapshotProfileId);
                onToast('RAW-in-RAM unavailable on this shot — saved standard JPEG.', 'warning');
              } catch {
                // Keep viewfinder uncluttered
              }
            }
          } finally {
            inFlightCapturesRef.current = Math.max(0, inFlightCapturesRef.current - 1);
            onNativePendingChange(inFlightCapturesRef.current);
            if (usedScreenFlash) {
              window.setTimeout(() => {
                setScreenFlashBurst(false);
                setNativeScreenFlashBrightness(false);
                screenFlashBusyRef.current = false;
              }, 180);
            }
          }
        })();
      };

      if (facingMode === 'user' && shouldFireFlash) {
        screenFlashBusyRef.current = true;
        setNativeScreenFlashBrightness(true);
        setScreenFlashBurst(true);
        // Allow screen hardware brightness + front camera AE to ramp up fully before capture
        window.setTimeout(() => dispatchNativeShot(true), 380);
      } else {
        dispatchNativeShot(false);
      }
      return;
    }

    // Case A: Android APK capturing a specific physical Camera2 sensor (legacy WebView fallback)
    const sideNative = nativeSensors.filter((s) => s.facing === facingMode);
    const needsNativeSensor =
      hasNativeCameraBridge() &&
      facingMode === 'environment' &&
      selectedNativeSensor &&
      sideNative.length >= 2 &&
      (selectedNativeSensor.role !== 'wide' || shouldFireFlash);

    if (needsNativeSensor && selectedNativeSensor) {
      legacySwitchBusyRef.current = true;
      triggerShutterFeedback();
      void (async () => {
        await disableTorch();
        stopStream();
        try {
          const nativeFlash =
            flashMode === 'torch' ? 'off' : flashMode === 'on' ? 'on' : flashMode === 'auto' ? 'auto' : 'off';
          const file = await captureNativeSensorPhoto(
            selectedNativeSensor,
            nativeFlash,
            1,
            snapshotMmLabel,
          );
          onCapture(file, snapshotProfileId);
        } catch {
          // Ignore quietly and restore preview
        } finally {
          await new Promise((r) => setTimeout(r, 160));
          await startCamera(facingMode, undefined, snapshotMmLabel);
          legacySwitchBusyRef.current = false;
        }
      })();
      return;
    }

    // Case B: Web / Windows stream capture (instant shutter blink + background encode/processing)
    const video = videoRef.current;
    if (!video || video.videoWidth === 0) return;

    const runWebCapture = (usedScreenFlash: boolean, usedRearTorch: boolean) => {
      const vw = video.videoWidth;
      const vh = video.videoHeight;
      if (vw === 0 || vh === 0) {
        if (usedScreenFlash) {
          setScreenFlashBurst(false);
          setNativeScreenFlashBrightness(false);
          screenFlashBusyRef.current = false;
        }
        return;
      }

      const targetCaptureAspect = (() => {
        if (snapshotAspect === 'full') return vw / Math.max(1, vh);
        const map: Record<Exclude<CameraAspectRatio, 'full'>, [number, number]> = {
          '4:3': [4, 3],
          '3:2': [3, 2],
          '16:9': [16, 9],
          '1:1': [1, 1],
        };
        const [a, b] = map[snapshotAspect];
        return vh > vw ? b / a : a / b;
      })();

      const computeAspectCrop = (srcW: number, srcH: number, zoomDiv: number) => {
        const zW = srcW / zoomDiv;
        const zH = srcH / zoomDiv;
        const srcRatio = zW / Math.max(1, zH);
        let cw = zW;
        let ch = zH;
        if (srcRatio > targetCaptureAspect + 0.005) {
          cw = zH * targetCaptureAspect;
        } else if (srcRatio < targetCaptureAspect - 0.005) {
          ch = zW / targetCaptureAspect;
        }
        const cwInt = Math.max(16, Math.round(cw));
        const chInt = Math.max(16, Math.round(ch));
        return {
          cw: cwInt,
          ch: chInt,
          sx: Math.max(0, Math.round((srcW - cwInt) / 2)),
          sy: Math.max(0, Math.round((srcH - chInt) / 2)),
        };
      };

      const vCrop = computeAspectCrop(vw, vh, previewCropScale);
      const grabFrame = (evBoost = 0): HTMLCanvasElement | null => {
        const c = document.createElement('canvas');
        c.width = vCrop.cw;
        c.height = vCrop.ch;
        const ctx = c.getContext('2d');
        if (!ctx) return null;
        if (evBoost !== 0) {
          const factor = Math.pow(2, evBoost);
          ctx.filter = `brightness(${factor.toFixed(3)})`;
        }
        if (facingMode === 'user' && snapshotMirror) {
          ctx.translate(vCrop.cw, 0);
          ctx.scale(-1, 1);
        }
        ctx.drawImage(video, vCrop.sx, vCrop.sy, vCrop.cw, vCrop.ch, 0, 0, vCrop.cw, vCrop.ch);
        return c;
      };

      triggerShutterFeedback();
      inFlightCapturesRef.current += 1;
      onNativePendingChange(inFlightCapturesRef.current);

      const finishFlash = async () => {
        if (usedScreenFlash) {
          window.setTimeout(() => {
            setScreenFlashBurst(false);
            setNativeScreenFlashBrightness(false);
            screenFlashBusyRef.current = false;
          }, 180);
        } else if (usedRearTorch && flashMode !== 'torch') {
          await disableTorch();
        }
      };

      const track = activeTrackRef.current;
      const canTryImageCapture =
        !snapshotComp.hdr &&
        !snapshotComp.denoise &&
        !snapshotComp.antiBlur &&
        previewCropScale <= 1.01 &&
        Boolean(track) &&
        typeof (window as unknown as { ImageCapture?: unknown }).ImageCapture === 'function';

      void (async () => {
        try {
          const effectiveEv = snapshotManual.evComp;

          if (canTryImageCapture && track) {
            try {
              const IC = (
                window as unknown as {
                  ImageCapture: new (t: MediaStreamTrack) => {
                    takePhoto: () => Promise<Blob>;
                  };
                }
              ).ImageCapture;
              const ic = new IC(track);
              const photoBlob = await ic.takePhoto();
              if (photoBlob && photoBlob.size > 0) {
                let finalBlob: Blob = photoBlob;
                const needsMirror = facingMode === 'user' && snapshotMirror;
                const needsCrop = snapshotAspect !== 'full';
                const needsDetail = snapshotComp.detail;
                const needsPortrait = snapshotPortrait;
                if (needsMirror || needsCrop || needsDetail || needsPortrait) {
                  const bmp = await createImageBitmap(photoBlob);
                  const pc = computeAspectCrop(bmp.width, bmp.height, 1);
                  const outC = document.createElement('canvas');
                  outC.width = pc.cw;
                  outC.height = pc.ch;
                  const octx = outC.getContext('2d');
                  if (octx) {
                    if (needsMirror) {
                      octx.translate(pc.cw, 0);
                      octx.scale(-1, 1);
                    }
                    octx.drawImage(bmp, pc.sx, pc.sy, pc.cw, pc.ch, 0, 0, pc.cw, pc.ch);
                    octx.filter = 'none';
                    if (needsDetail) applyPreCaptureDetail(outC, true);
                    if (needsPortrait) applyPortraitBokeh(outC, 0.88);
                    const processed = await new Promise<Blob | null>((res) =>
                      outC.toBlob(res, 'image/jpeg', 0.98),
                    );
                    if (processed && processed.size > 0) finalBlob = processed;
                  }
                  bmp.close();
                  outC.width = 0;
                  outC.height = 0;
                }
                const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
                const safeMm = snapshotMmLabel.replace(/\s+/g, '');
                const file = new File([finalBlob], `IMG_${stamp}_${safeMm}.jpg`, {
                  type: finalBlob.type || 'image/jpeg',
                });
                onCapture(file, snapshotProfileId);
                await finishFlash();
                return;
              }
            } catch {
              // Fall back to video frame canvas capture
            }
          }

          const burstPlan = planCompBurst(snapshotComp);
          const baseCanvases: HTMLCanvasElement[] = [];
          const hdrCanvases: HTMLCanvasElement[] = [];
          let finalCanvas: HTMLCanvasElement | null = null;

          if (snapshotComp.antiBlur || snapshotComp.denoise || snapshotComp.hdr) {
            const baseEv = snapshotComp.hdr ? 0 : effectiveEv * 0.6;
            for (let i = 0; i < burstPlan.baseFrames; i++) {
              const f = grabFrame(baseEv);
              if (f) baseCanvases.push(f);
              if (i < burstPlan.baseFrames - 1 || burstPlan.hdrStops.length > 0) {
                await new Promise((r) => setTimeout(r, 14));
              }
            }
            for (let i = 0; i < burstPlan.hdrStops.length; i++) {
              // Map camera EV stop (-1.6..+1.6) to balanced canvas exposure offset
              const evOffset = (burstPlan.hdrStops[i] / 1.6) * 0.9;
              const f = grabFrame(evOffset);
              if (f) hdrCanvases.push(f);
              if (i < burstPlan.hdrStops.length - 1) {
                await new Promise((r) => setTimeout(r, 16));
              }
            }
            finalCanvas = runComputationalPipeline({
              baseFrames: baseCanvases,
              hdrFrames: hdrCanvases,
              antiBlur: snapshotComp.antiBlur,
              denoise: snapshotComp.denoise,
              hdr: snapshotComp.hdr,
              detail: snapshotComp.detail,
            });
          } else {
            const single = grabFrame(effectiveEv * 0.6);
            if (single) {
              finalCanvas = runComputationalPipeline({
                baseFrames: [single],
                hdrFrames: [],
                antiBlur: false,
                denoise: false,
                hdr: false,
                detail: snapshotComp.detail,
              });
            }
          }

          if (finalCanvas) {
            if (snapshotPortrait) {
              applyPortraitBokeh(finalCanvas, 0.88);
            }
            await new Promise<void>((resolve) => {
              finalCanvas!.toBlob(
                (blob) => {
                  finalCanvas!.width = 0;
                  finalCanvas!.height = 0;
                  if (blob) {
                    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
                    const safeMm = snapshotMmLabel.replace(/\s+/g, '');
                    const file = new File([blob], `IMG_${stamp}_${safeMm}.jpg`, {
                      type: 'image/jpeg',
                    });
                    onCapture(file, snapshotProfileId);
                  }
                  resolve();
                },
                'image/jpeg',
                0.98,
              );
            });
          }
          await finishFlash();
        } finally {
          inFlightCapturesRef.current = Math.max(0, inFlightCapturesRef.current - 1);
          onNativePendingChange(inFlightCapturesRef.current);
        }
      })();
    };

    if (facingMode === 'user' && shouldFireFlash) {
      screenFlashBusyRef.current = true;
      setNativeScreenFlashBrightness(true);
      setScreenFlashBurst(true);
      window.setTimeout(() => runWebCapture(true, false), 380);
    } else if (facingMode === 'environment' && shouldFireFlash) {
      void (async () => {
        const lit = await enableTorch(selectedNativeSensor?.cameraId);
        if (lit) await new Promise((r) => setTimeout(r, 200));
        runWebCapture(false, lit);
      })();
    } else {
      runWebCapture(false, false);
    }
  }, [
    ready,
    error,
    flashMode,
    facingMode,
    nativeSensors,
    selectedNativeSensor,
    activeMmLabel,
    selectedProfileId,
    previewCropScale,
    useNativeLive,
    captureFormat,
    activeSupportsRaw,
    manualSettings,
    compOptions,
    mirrorFrontCamera,
    aspectRatio,
    disableTorch,
    enableTorch,
    stopStream,
    startCamera,
    onCapture,
    onNativePendingChange,
    triggerShutterFeedback,
  ]);

  const handleShutterPress = useCallback(() => {
    if (optionsOpen) {
      setOptionsOpen(false);
    }
    if (countdown !== null) {
      clearCountdown();
      return;
    }
    if (timerMode === 0) {
      executeCapture();
      return;
    }
    let remaining: number = timerMode;
    setCountdown(remaining);
    timerRef.current = window.setInterval(() => {
      remaining -= 1;
      if (remaining <= 0) {
        clearCountdown();
        executeCapture();
      } else {
        setCountdown(remaining);
      }
    }, 1000);
  }, [optionsOpen, countdown, clearCountdown, timerMode, executeCapture]);

  // Connect Android hardware shutter keys (Volume Up/Down & dedicated Camera key)
  const handleShutterPressRef = useRef(handleShutterPress);
  useEffect(() => {
    handleShutterPressRef.current = handleShutterPress;
  }, [handleShutterPress]);

  useEffect(() => {
    if (!active) {
      setNativeHardwareShutterEnabled(false);
      return;
    }
    setNativeHardwareShutterEnabled(true);
    window.__filmsimHardwareShutter = () => {
      handleShutterPressRef.current();
    };
    return () => {
      setNativeHardwareShutterEnabled(false);
      if (window.__filmsimHardwareShutter) {
        delete window.__filmsimHardwareShutter;
      }
    };
  }, [active]);

  // Let Android Back close overlays inside the camera before double-back exits the app
  useEffect(() => {
    if (!active) return;
    const prev = window.__filmsimHandleBack;
    window.__filmsimHandleBack = () => {
      if (pendingOverride) {
        setPendingOverride(null);
        return true;
      }
      if (optionsOpen) {
        setOptionsOpen(false);
        return true;
      }
      if (evSliderOpen) {
        setEvSliderOpen(false);
        return true;
      }
      return prev ? prev() : false;
    };
    return () => {
      window.__filmsimHandleBack = prev;
    };
  }, [active, pendingOverride, optionsOpen, evSliderOpen]);

  const handleFallbackFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    Array.from(files).forEach((file) => onCapture(file, selectedProfileId));
    e.target.value = '';
    onOpenEditor();
  };

  const latestPhoto = photos[photos.length - 1] ?? null;
  const flashIcon =
    flashMode === 'off' ? (
      <ZapOff className="w-[18px] h-[18px]" />
    ) : flashMode === 'torch' ? (
      <Flashlight className="w-[18px] h-[18px]" />
    ) : (
      <Zap className="w-[18px] h-[18px]" />
    );

  const flashLabel =
    flashMode === 'off'
      ? 'Off'
      : flashMode === 'auto'
        ? 'Auto'
        : flashMode === 'torch'
          ? 'Torch'
          : 'On';

  const isUltrawideHint =
    !useNativeLive &&
    Boolean(selectedNativeSensor) &&
    selectedNativeSensor!.role === 'ultrawide' &&
    (!webZoomRange || webZoomRange.min > 0.85);

  const activeMpLabel = useMemo(() => {
    if (
      useNativeLive &&
      activeNativeInfo?.state === 'streaming' &&
      activeNativeInfo.jpegWidth &&
      activeNativeInfo.jpegHeight
    ) {
      const mp = Math.round((activeNativeInfo.jpegWidth * activeNativeInfo.jpegHeight) / 100_000) / 10;
      return mp > 0 ? `${mp}MP` : '';
    }
    if (!useNativeLive && webRes && webRes.width > 0 && webRes.height > 0) {
      const mp = Math.round((webRes.width * webRes.height) / 100_000) / 10;
      return mp > 0 ? `${mp}MP` : '';
    }
    return '';
  }, [useNativeLive, activeNativeInfo, webRes]);

  const activeStatusItems = useMemo(() => {
    const items: Array<{ label: string; accent?: boolean }> = [];
    if (activeMpLabel) items.push({ label: activeMpLabel });
    if (
      useNativeLive &&
      activeNativeInfo?.state === 'streaming' &&
      activeNativeInfo.mode === 'zoom'
    ) {
      items.push({ label: 'HAL' });
    }
    if (captureFormat === 'raw+jpg') items.push({ label: 'RAW+JPG' });
    else if (captureFormat === 'raw') items.push({ label: 'RAW' });
    else if (rawPipelineForJpeg && activeSupportsRaw) items.push({ label: 'R→J', accent: true });
    if (captureMode === 'final') {
      items.push({ label: finalAutoEdit ? 'Final · Auto' : 'Final', accent: true });
    }
    if (manualSettings.mode === 'manual') items.push({ label: 'Manual', accent: true });
    if (countCompEnabled(compOptions) > 0) items.push({ label: 'HDR' });
    if (flashMode === 'on') items.push({ label: 'Flash' });
    else if (flashMode === 'auto') items.push({ label: 'Flash A' });
    else if (flashMode === 'torch') items.push({ label: 'Torch' });
    return items;
  }, [
    activeMpLabel,
    useNativeLive,
    activeNativeInfo,
    captureFormat,
    rawPipelineForJpeg,
    activeSupportsRaw,
    captureMode,
    finalAutoEdit,
    manualSettings.mode,
    compOptions,
    flashMode,
  ]);

  const compEnabledCount = countCompEnabled(compOptions);
  const activePresetObj = finalPresetId
    ? userPresets.find((p) => p.id === finalPresetId) ?? null
    : null;
  const activeFilmProfile = FILM_PROFILES.find((p) => p.id === selectedProfileId);
  const hasNonDefaultCameraOptions =
    flashMode !== 'off' ||
    timerMode > 0 ||
    gridMode !== 'off' ||
    captureFormat !== 'jpg' ||
    aspectRatio !== 'full' ||
    manualSettings.mode === 'manual' ||
    compEnabledCount > 0 ||
    captureMode === 'final' ||
    selectedProfileId !== 'natural';

  // Exact 1:1 WYSIWYG viewfinder frame size inside vfContainerRef
  const vfFrameRect = useMemo(() => {
    const cw = vfContainerSize.width;
    const ch = vfContainerSize.height;
    if (cw <= 0 || ch <= 0) return null;
    const isPortraitContainer = ch > cw;
    let targetRatio: number;
    if (aspectRatio === 'full') {
      if (useNativeLive && activeNativeInfo?.jpegWidth && activeNativeInfo?.jpegHeight) {
        const hi = Math.max(activeNativeInfo.jpegWidth, activeNativeInfo.jpegHeight);
        const lo = Math.min(activeNativeInfo.jpegWidth, activeNativeInfo.jpegHeight);
        targetRatio = isPortraitContainer ? lo / hi : hi / lo;
      } else if (!useNativeLive && webRes && webRes.width > 0 && webRes.height > 0) {
        targetRatio = webRes.width / webRes.height;
      } else {
        targetRatio = isPortraitContainer ? 3 / 4 : 4 / 3;
      }
    } else {
      const map: Record<Exclude<CameraAspectRatio, 'full'>, [number, number]> = {
        '4:3': [4, 3],
        '3:2': [3, 2],
        '16:9': [16, 9],
        '1:1': [1, 1],
      };
      const [a, b] = map[aspectRatio];
      targetRatio = isPortraitContainer ? b / a : a / b;
    }
    const containerRatio = cw / Math.max(1, ch);
    if (containerRatio > targetRatio) {
      return { width: Math.round(ch * targetRatio), height: Math.round(ch) };
    }
    return { width: Math.round(cw), height: Math.round(cw / targetRatio) };
  }, [vfContainerSize, aspectRatio, useNativeLive, activeNativeInfo, webRes]);

  // Keep native Camera2 TextureView matrix locked to the exact 1:1 WYSIWYG frame box
  useEffect(() => {
    if (!active || !useNativeLive || !ready) return;
    const syncRect = () => {
      const el = vfFrameRef.current;
      if (!el) return;
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      if (vw <= 0 || vh <= 0) return;
      const r = el.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) return;
      setNativePreviewRect(r.left / vw, r.top / vh, r.width / vw, r.height / vh);
    };
    const raf = window.requestAnimationFrame(syncRect);
    const settle = window.setTimeout(syncRect, 240);
    window.addEventListener('resize', syncRect);
    return () => {
      window.cancelAnimationFrame(raf);
      window.clearTimeout(settle);
      window.removeEventListener('resize', syncRect);
    };
  }, [active, useNativeLive, ready, vfFrameRect, aspectRatio]);

  const formatLabel =
    captureFormat === 'raw+jpg' ? 'RAW+JPG' : captureFormat === 'raw' ? 'RAW' : 'JPG';
  const gridLabel = gridMode === 'off' ? 'Off' : gridMode === 'thirds' ? '3×3' : 'Golden';

  return (
    <div
      className={`h-[100dvh] w-full flex flex-col relative overflow-hidden select-none ${
        useNativeLive ? 'bg-transparent' : 'bg-[#050506]'
      }`}
    >
      {/* Minimal Non-Overlapping Top Camera Bar */}
      <header className="relative z-40 shrink-0 pt-safe bg-gradient-to-b from-black/85 via-black/55 to-transparent">
        <div className="px-3 sm:px-5 h-14 flex items-center justify-between gap-2">
          {/* Left: Single collapsible Options trigger */}
          <button
            type="button"
            onClick={() => {
              setEvSliderOpen(false);
              setOptionsOpen((v) => !v);
            }}
            aria-expanded={optionsOpen}
            aria-controls="camera-options-sheet"
            aria-label="Camera options"
            className={`vf-press relative min-h-[40px] px-2.5 sm:px-3 rounded-full flex items-center gap-1.5 text-xs font-medium whitespace-nowrap shrink-0 backdrop-blur-md ${
              optionsOpen
                ? 'bg-white text-[#09090b] shadow-[0_6px_20px_rgba(0,0,0,0.35)]'
                : 'bg-black/50 hover:bg-black/70 text-[#f4f4f5] border border-white/15'
            }`}
          >
            <Settings2
              className={`w-4 h-4 shrink-0 transition-transform duration-200 ease-[cubic-bezier(0.16,1,0.3,1)] ${
                optionsOpen ? 'rotate-90' : ''
              }`}
            />
            <span>Options</span>
            <ChevronDown
              className={`w-3.5 h-3.5 transition-transform duration-200 ease-[cubic-bezier(0.16,1,0.3,1)] ${
                optionsOpen ? 'rotate-180' : ''
              }`}
            />
            {!optionsOpen && hasNonDefaultCameraOptions && (
              <span
                aria-hidden="true"
                className="w-1.5 h-1.5 rounded-full bg-[#e85d2a] shrink-0 vf-chip-pop"
              />
            )}
          </button>

          {/* Center: Short focal length readout guaranteed never to collide with side buttons */}
          <div className="min-w-0 flex-1 flex items-center justify-center px-1">
            <span
              key={activeMmLabel}
              className="vf-chip-pop font-mono text-xs sm:text-[13px] font-medium text-white/95 tabular-nums tracking-tight truncate"
            >
              {activeMmLabel}
              {activeMpLabel && (
                <span className="hidden sm:inline text-white/70 font-normal"> · {activeMpLabel}</span>
              )}
            </span>
          </div>

          {/* Right: Sony a6400 quick trigger + Gallery shortcut */}
          <div className="flex items-center gap-1.5 shrink-0">
            {onOpenSony && (
              <button
                type="button"
                onClick={() => {
                  setOptionsOpen(false);
                  setEvSliderOpen(false);
                  onOpenSony();
                }}
                aria-label="Sony a6400 sync"
                title="Sony a6400 import & live auto-pull"
                className={`vf-press relative min-h-[40px] px-2.5 rounded-full border text-xs font-medium flex items-center gap-1.5 backdrop-blur-md whitespace-nowrap shrink-0 ${
                  sonyState === 'connected'
                    ? 'bg-emerald-500/20 border-emerald-400/40 text-emerald-200'
                    : sonyState === 'running'
                    ? 'bg-[#e85d2a]/20 border-[#e85d2a]/50 text-[#ffd7c7]'
                    : 'bg-black/50 hover:bg-black/70 border-white/15 text-[#f4f4f5]'
                }`}
              >
                <Wifi className={`w-3.5 h-3.5 shrink-0 ${sonyState === 'connected' ? 'text-emerald-400' : sonyState === 'running' ? 'text-[#e85d2a]' : 'text-white/90'}`} />
                <span>a6400</span>
                {sonyState !== 'off' && (
                  <span
                    aria-hidden="true"
                    className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                      sonyState === 'connected' ? 'bg-emerald-400' : 'bg-[#e85d2a] animate-pulse'
                    }`}
                  />
                )}
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setOptionsOpen(false);
                setEvSliderOpen(false);
                if (hasNativeGalleryBridge()) {
                  const opened = openPreferredGallery(preferredGalleryPackage);
                  if (opened) return;
                }
                onOpenGallery();
              }}
              aria-label="Open gallery"
              className="vf-press min-h-[40px] px-2.5 sm:px-3 rounded-full bg-black/50 hover:bg-black/70 border border-white/15 text-[#f4f4f5] text-xs font-medium flex items-center gap-1.5 backdrop-blur-md whitespace-nowrap shrink-0"
            >
              <Images className="w-3.5 h-3.5 text-[#f6b73c] shrink-0" />
              <span>Gallery</span>
            </button>
          </div>
        </div>

        {/* Dedicated thin secondary status strip below header — zero overlap on small phone widths */}
        {activeStatusItems.length > 0 && (
          <div className="px-3 pb-1.5 flex items-center justify-center gap-x-2 gap-y-0.5 flex-wrap text-[10px] font-mono leading-none tracking-wide text-white/75 pointer-events-none">
            {activeStatusItems.map((item, idx) => (
              <React.Fragment key={`${item.label}-${idx}`}>
                {idx > 0 && (
                  <span aria-hidden="true" className="text-white/30">
                    ·
                  </span>
                )}
                <span className={item.accent ? 'text-[#f6b73c] font-medium' : undefined}>
                  {item.label}
                </span>
              </React.Fragment>
            ))}
          </div>
        )}
      </header>

      {/* Inline linearRGB SVG filter pipeline matching shaderPipeline.ts exactly */}
      {!useNativeLive && liveFilterMatrices && (
        <svg
          aria-hidden="true"
          width="0"
          height="0"
          style={{ position: 'absolute', width: 0, height: 0, overflow: 'hidden', pointerEvents: 'none' }}
        >
          <defs>
            <filter id="filmsim-live-vf-filter" colorInterpolationFilters="linearRGB">
              <feColorMatrix type="matrix" values={liveFilterMatrices.svgValues} />
              <feComponentTransfer>
                <feFuncR type="table" tableValues={liveFilterMatrices.svgCurveR} />
                <feFuncG type="table" tableValues={liveFilterMatrices.svgCurveG} />
                <feFuncB type="table" tableValues={liveFilterMatrices.svgCurveB} />
              </feComponentTransfer>
            </filter>
          </defs>
        </svg>
      )}

      {/* Google Pixel-style Collapsible Top Options Sheet */}
      {optionsMounted && (
        <>
          {/* Dismiss scrim — stays completely clear/unblurred on Film tab so live preview is unobstructed */}
          <div
            className={`fixed inset-0 z-30 transition-colors duration-200 ${
              optionsTab === 'film' ? 'bg-transparent' : 'bg-black/45 backdrop-blur-[1px]'
            } ${optionsOpen ? 'vf-scrim-enter' : 'vf-scrim-exit pointer-events-none'}`}
            aria-hidden="true"
            onClick={() => setOptionsOpen(false)}
          />

          <div
            id="camera-options-sheet"
            role="dialog"
            aria-modal="false"
            aria-label="Camera options menu"
            data-vf-controls="true"
            className={`absolute top-[calc(3.5rem+env(safe-area-inset-top))] left-0 right-0 z-40 px-3 sm:px-5 pointer-events-none flex justify-center ${
              optionsOpen ? 'vf-sheet-enter' : 'vf-sheet-exit'
            }`}
            onPointerDown={(e) => e.stopPropagation()}
            onPointerUp={(e) => e.stopPropagation()}
          >
            <div
              className={`${optionsOpen ? 'pointer-events-auto' : 'pointer-events-none'} w-full ${
                optionsTab === 'film' ? 'max-w-2xl' : 'max-w-lg'
              } rounded-3xl bg-[#111114]/92 backdrop-blur-xl border border-white/12 shadow-[0_24px_64px_rgba(0,0,0,0.75)] overflow-hidden text-[#f4f4f5]`}
            >
              {/* Sheet Tab Navigation with sliding compositor indicator */}
              <div className="flex items-center justify-between gap-2 px-3 pt-3 pb-2 border-b border-white/[0.08]">
                {(() => {
                  const tabs: Array<{ id: OptionsTab; label: string; shortLabel: string }> = [
                    { id: 'quick', label: 'General', shortLabel: 'Gen' },
                    {
                      id: 'exposure',
                      label: manualSettings.mode === 'manual' ? 'Exp · M' : 'Exposure',
                      shortLabel: manualSettings.mode === 'manual' ? 'Exp·M' : 'Exp',
                    },
                    {
                      id: 'compute',
                      label: compEnabledCount > 0 ? `HDR · ${compEnabledCount}` : 'Compute',
                      shortLabel: compEnabledCount > 0 ? `HDR·${compEnabledCount}` : 'HDR',
                    },
                    { id: 'film', label: 'Film', shortLabel: 'Film' },
                  ];
                  const activeTabIdx = Math.max(
                    0,
                    tabs.findIndex((t) => t.id === optionsTab),
                  );
                  return (
                    <div
                      className="relative grid grid-cols-4 p-1 rounded-xl bg-white/[0.06] flex-1 min-w-0"
                      role="tablist"
                      aria-label="Camera option sections"
                    >
                      <span
                        aria-hidden="true"
                        className="vf-spring-slide pointer-events-none absolute top-1 bottom-1 left-1 w-[calc(25%-2px)] rounded-lg bg-white shadow-sm"
                        style={{ transform: `translate3d(${activeTabIdx * 100}%, 0, 0)` }}
                      />
                      {tabs.map((tab) => {
                        const isActive = optionsTab === tab.id;
                        return (
                          <button
                            key={tab.id}
                            type="button"
                            role="tab"
                            aria-selected={isActive}
                            onClick={() => setOptionsTab(tab.id)}
                            className={`relative z-10 min-h-[34px] px-0.5 sm:px-1 rounded-lg text-[10px] sm:text-[11px] font-medium transition-colors duration-150 whitespace-nowrap truncate ${
                              isActive
                                ? 'text-[#09090b]'
                                : 'text-[#a1a1aa] hover:text-white'
                            }`}
                          >
                            <span className="sm:hidden">{tab.shortLabel}</span>
                            <span className="hidden sm:inline">{tab.label}</span>
                          </button>
                        );
                      })}
                    </div>
                  );
                })()}
                <button
                  type="button"
                  onClick={() => setOptionsOpen(false)}
                  aria-label="Close camera options"
                  className="vf-press min-w-[36px] min-h-[36px] rounded-full text-[#a1a1aa] hover:text-white hover:bg-white/10 flex items-center justify-center shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Compact Major Settings Summary (visible only while Options sheet is open) */}
              {optionsOpen && (
                <div className="px-4 py-2 bg-white/[0.03] border-b border-white/[0.07] flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[10px] font-mono text-[#a1a1aa]">
                  <span className="text-[#f4f4f5] font-semibold">
                    {captureFormat === 'raw+jpg' ? 'RAW+JPG' : captureFormat.toUpperCase()}
                  </span>
                  <span aria-hidden="true" className="text-white/20">·</span>
                  <span>{aspectRatio === 'full' ? 'Full' : aspectRatio}</span>
                  <span aria-hidden="true" className="text-white/20">·</span>
                  <span className={maxResMode && activeSupportsMaxRes ? 'text-[#f6b73c]' : ''}>
                    {maxResMode && activeSupportsMaxRes
                      ? `${activeMaxResMp > 0 ? `${activeMaxResMp}MP` : 'High-MP'}`
                      : 'Std res'}
                  </span>
                  <span aria-hidden="true" className="text-white/20">·</span>
                  <span className={portraitMode ? 'text-[#f6b73c]' : ''}>
                    Portrait {portraitMode ? 'On' : 'Off'}
                  </span>
                  <span aria-hidden="true" className="text-white/20">·</span>
                  <span>Mirror {mirrorFrontCamera ? 'On' : 'Off'}</span>
                  <span aria-hidden="true" className="text-white/20">·</span>
                  <span>
                    {manualSettings.mode === 'manual'
                      ? 'Manual'
                      : manualSettings.evComp !== 0
                        ? `EV ${manualSettings.evComp > 0 ? '+' : ''}${manualSettings.evComp.toFixed(1)}`
                        : 'Auto'}
                  </span>
                  <span aria-hidden="true" className="text-white/20">·</span>
                  <span>{activeFilmProfile?.name || 'Natural'}</span>
                </div>
              )}

              {/* Scrollable Sheet Body */}
              <div className="max-h-[60dvh] overflow-y-auto px-4 py-4">
                <div key={optionsTab} className="vf-tab-panel space-y-4">
                {/* TAB 1: GENERAL (Capture mode + Quick tiles + Preset when Final) */}
                {optionsTab === 'quick' && (
                  <>
                    {/* Capture Mode (Queue vs Final) with sliding active thumb */}
                    <div className="space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-medium text-[#e4e4e7]">Capture mode</span>
                        <span className="text-[11px] text-[#8a8a93] truncate">
                          {captureMode === 'final'
                            ? finalAutoEdit
                              ? 'Auto-adjusts & saves'
                              : 'Auto-saves with preset'
                            : 'Loads shots into editor'}
                        </span>
                      </div>
                      <div
                        className="relative grid grid-cols-2 p-1 rounded-2xl bg-white/[0.06]"
                        role="group"
                        aria-label="Camera capture mode"
                      >
                        <span
                          aria-hidden="true"
                          className={`vf-spring-slide pointer-events-none absolute top-1 bottom-1 left-1 w-[calc(50%-4px)] rounded-xl transition-colors duration-200 ${
                            captureMode === 'final' ? 'bg-[#e85d2a]' : 'bg-white'
                          }`}
                          style={{
                            transform:
                              captureMode === 'final'
                                ? 'translate3d(100%, 0, 0)'
                                : 'translate3d(0%, 0, 0)',
                          }}
                        />
                        <button
                          type="button"
                          onClick={() => {
                            if (captureMode !== 'queue') {
                              onChangeCaptureMode('queue');
                              showHudPulse('Queue mode');
                            }
                          }}
                          aria-pressed={captureMode === 'queue'}
                          className={`relative z-10 min-h-[42px] px-3 rounded-xl text-xs font-medium transition-colors duration-150 whitespace-nowrap ${
                            captureMode === 'queue'
                              ? 'text-[#09090b]'
                              : 'text-[#d4d4d8] hover:text-white'
                          }`}
                        >
                          Queue to editor
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            if (captureMode !== 'final') {
                              onChangeCaptureMode('final');
                              showHudPulse('Final auto-save');
                            }
                          }}
                          aria-pressed={captureMode === 'final'}
                          className={`relative z-10 min-h-[42px] px-3 rounded-xl text-xs font-medium transition-colors duration-150 whitespace-nowrap ${
                            captureMode === 'final'
                              ? 'text-white'
                              : 'text-[#d4d4d8] hover:text-white'
                          }`}
                        >
                          Final auto-save
                        </button>
                      </div>
                    </div>

                    {/* Auto-Apply Preset & Auto Balance (only shown when Final mode is active) */}
                    {captureMode === 'final' && (
                      <div className="space-y-3 pt-3 border-t border-white/[0.08]">
                        {/* Toggle for 1-click Auto settings in Final auto-save mode */}
                        <div className="flex items-center justify-between gap-3 rounded-2xl bg-white/[0.05] px-3 py-2.5 border border-white/[0.08]">
                          <div className="flex items-center gap-2.5 min-w-0">
                            <span
                              className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 ${
                                finalAutoEdit
                                  ? 'bg-[#e85d2a]/20 text-[#e85d2a]'
                                  : 'bg-white/[0.07] text-[#a1a1aa]'
                              }`}
                            >
                              <Sparkles className="w-4 h-4" />
                            </span>
                            <div className="min-w-0">
                              <p className="text-xs font-medium text-[#f4f4f5] leading-tight">
                                Auto balance
                              </p>
                              <p className="text-[10px] text-[#8a8a93] leading-snug truncate">
                                Clean bright skin &amp; strong highlight recovery
                              </p>
                            </div>
                          </div>
                          <button
                            type="button"
                            role="switch"
                            aria-checked={finalAutoEdit}
                            aria-label="Enable Auto balance in Final auto-save mode"
                            onClick={() => {
                              const next = !finalAutoEdit;
                              onChangeFinalAutoEdit(next);
                              showHudPulse(next ? 'Final Auto on' : 'Final Auto off');
                            }}
                            className={`relative shrink-0 w-11 h-6 rounded-full transition-colors ${
                              finalAutoEdit ? 'bg-[#e85d2a]' : 'bg-white/20'
                            }`}
                          >
                            <span
                              className={`block w-5 h-5 rounded-full bg-white shadow transition-transform ${
                                finalAutoEdit ? 'translate-x-[22px]' : 'translate-x-[2px]'
                              }`}
                            />
                          </button>
                        </div>

                        <div className="space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-medium text-[#e4e4e7]">
                            Auto-apply preset
                          </span>
                          <div className="flex items-center gap-2 text-[11px] text-[#a1a1aa]">
                            {finalJobStatus.pending > 0 && (
                              <span className="inline-flex items-center gap-1 text-white tabular-nums">
                                <Loader2 className="w-3 h-3 animate-spin text-[#e85d2a]" />
                                {finalJobStatus.pending} saving
                              </span>
                            )}
                            {finalJobStatus.pending === 0 && finalJobStatus.done > 0 && (
                              <span className="inline-flex items-center gap-1 text-emerald-300 tabular-nums">
                                <Check className="w-3 h-3" />
                                {finalJobStatus.done} saved
                              </span>
                            )}
                            {hasDesktopNativeSave() && (
                              <button
                                type="button"
                                onClick={onPickFinalOutputDir}
                                title={
                                  finalOutputDir
                                    ? `Saving final photos to: ${finalOutputDir}`
                                    : 'Choose output folder for final photos'
                                }
                                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white/10 hover:bg-white/16 text-[#f4f4f5] max-w-[140px]"
                              >
                                <FolderOpen className="w-3 h-3 shrink-0 text-[#e85d2a]" />
                                <span className="truncate">
                                  {finalOutputDir
                                    ? finalOutputDir.split(/[\\/]/).filter(Boolean).pop() || 'Folder'
                                    : 'Folder'}
                                </span>
                              </button>
                            )}
                          </div>
                        </div>

                        <HorizontalScroller
                          showArrows
                          arrowVariant="overlay"
                          stepPx={160}
                          ariaLabel="Final mode presets"
                          scrollerClassName="flex items-center gap-1.5 pb-1"
                        >
                          <button
                            type="button"
                            onClick={() => onChangeFinalPreset(null)}
                            aria-pressed={finalPresetId === null}
                            className={`shrink-0 min-h-[38px] px-3 rounded-xl text-xs font-medium whitespace-nowrap transition-colors ${
                              finalPresetId === null
                                ? 'bg-[#e85d2a] text-white'
                                : 'bg-white/[0.08] text-[#e4e4e7] hover:bg-white/[0.14]'
                            }`}
                          >
                            Film look only
                          </button>
                          {userPresets.map((preset) => {
                            const activePreset = finalPresetId === preset.id;
                            const maskCount = preset.recipe.masks?.length ?? 0;
                            return (
                              <button
                                key={preset.id}
                                type="button"
                                onClick={() => onChangeFinalPreset(preset.id)}
                                aria-pressed={activePreset}
                                className={`shrink-0 min-h-[38px] px-3 rounded-xl text-xs font-medium whitespace-nowrap transition-colors ${
                                  activePreset
                                    ? 'bg-[#e85d2a] text-white'
                                    : 'bg-white/[0.08] text-[#e4e4e7] hover:bg-white/[0.14]'
                                }`}
                              >
                                {preset.name}
                                {maskCount > 0 ? ` · ${maskCount}m` : ''}
                              </button>
                            );
                          })}
                          <button
                            type="button"
                            onClick={onImportPresetFile}
                            title="Load preset file from File Explorer"
                            className="shrink-0 min-h-[38px] px-3 rounded-xl border border-dashed border-white/25 hover:border-[#e85d2a] text-xs font-medium text-[#e4e4e7] flex items-center gap-1.5 whitespace-nowrap"
                          >
                            <Upload className="w-3.5 h-3.5 text-[#e85d2a]" />
                            Load file
                          </button>
                        </HorizontalScroller>
                        </div>
                      </div>
                    )}

                    {/* Pixel 4-Tile Quick Controls Grid */}
                    <div className="space-y-2 pt-3 border-t border-white/[0.08]">
                      <span className="text-xs font-medium text-[#e4e4e7]">Quick controls</span>
                      <div className="grid grid-cols-4 gap-2">
                        <button
                          type="button"
                          onClick={cycleFlash}
                          aria-label={`Flash mode: ${flashLabel}`}
                          className={`vf-press min-h-[68px] p-2 rounded-2xl flex flex-col items-center justify-center gap-1.5 text-[11px] font-medium ${
                            flashMode !== 'off'
                              ? 'bg-[#f6b73c]/20 text-[#f6b73c] border border-[#f6b73c]/40'
                              : 'bg-white/[0.06] text-[#e4e4e7] hover:bg-white/[0.11] border border-transparent'
                          }`}
                        >
                          <span key={flashMode} className="vf-chip-pop flex flex-col items-center gap-1.5">
                            {flashIcon}
                            <span className="leading-none">{flashLabel}</span>
                          </span>
                        </button>

                        <button
                          type="button"
                          onClick={cycleTimer}
                          aria-label={`Timer: ${timerMode === 0 ? 'Off' : `${timerMode} seconds`}`}
                          className={`vf-press min-h-[68px] p-2 rounded-2xl flex flex-col items-center justify-center gap-1.5 text-[11px] font-medium tabular-nums ${
                            timerMode > 0
                              ? 'bg-[#e85d2a]/20 text-[#f4f4f5] border border-[#e85d2a]/50'
                              : 'bg-white/[0.06] text-[#e4e4e7] hover:bg-white/[0.11] border border-transparent'
                          }`}
                        >
                          <span key={timerMode} className="vf-chip-pop flex flex-col items-center gap-1.5">
                            <Timer className="w-[18px] h-[18px]" />
                            <span className="leading-none">
                              {timerMode === 0 ? 'Off' : `${timerMode}s`}
                            </span>
                          </span>
                        </button>

                        <button
                          type="button"
                          onClick={cycleGrid}
                          aria-label={`Grid: ${gridLabel}`}
                          className={`vf-press min-h-[68px] p-2 rounded-2xl flex flex-col items-center justify-center gap-1.5 text-[11px] font-medium ${
                            gridMode !== 'off'
                              ? 'bg-[#e85d2a]/20 text-[#f4f4f5] border border-[#e85d2a]/50'
                              : 'bg-white/[0.06] text-[#e4e4e7] hover:bg-white/[0.11] border border-transparent'
                          }`}
                        >
                          <span key={gridMode} className="vf-chip-pop flex flex-col items-center gap-1.5">
                            <Grid3X3 className="w-[18px] h-[18px]" />
                            <span className="leading-none">{gridLabel}</span>
                          </span>
                        </button>

                        <button
                          type="button"
                          onClick={cycleFormat}
                          aria-label={`Capture format: ${formatLabel}`}
                          className={`vf-press min-h-[68px] p-2 rounded-2xl flex flex-col items-center justify-center gap-1.5 text-[11px] font-medium ${
                            captureFormat !== 'jpg'
                              ? 'bg-[#f6b73c]/20 text-[#f6b73c] border border-[#f6b73c]/40'
                              : 'bg-white/[0.06] text-[#e4e4e7] hover:bg-white/[0.11] border border-transparent'
                          }`}
                        >
                          <span key={captureFormat} className="vf-chip-pop flex flex-col items-center gap-1.5">
                            <span className="font-mono text-xs font-semibold leading-none">
                              {captureFormat === 'raw+jpg' ? 'R+J' : captureFormat.toUpperCase()}
                            </span>
                            <span className="leading-none text-[10px] opacity-80">Format</span>
                          </span>
                        </button>
                      </div>

                      <button
                        type="button"
                        onClick={() => {
                          setMirrorFrontCamera((prev) => {
                            const next = !prev;
                            showHudPulse(next ? 'Mirror selfie on' : 'Mirror selfie off');
                            return next;
                          });
                        }}
                        aria-pressed={mirrorFrontCamera}
                        className={`vf-press w-full min-h-[46px] px-3 rounded-2xl flex items-center justify-between gap-3 border transition-colors ${
                          mirrorFrontCamera
                            ? 'bg-white/[0.08] border-white/[0.12] text-[#f4f4f5]'
                            : 'bg-white/[0.04] border-transparent text-[#a1a1aa] hover:bg-white/[0.08]'
                        }`}
                      >
                        <span className="flex items-center gap-2.5 text-xs font-medium">
                          <FlipHorizontal2 className={`w-4 h-4 ${mirrorFrontCamera ? 'text-[#f6b73c]' : 'text-[#8a8a93]'}`} />
                          <span>Mirror front camera</span>
                        </span>
                        <span
                          aria-hidden="true"
                          className={`relative w-9 h-5 rounded-full transition-colors duration-200 ${
                            mirrorFrontCamera ? 'bg-[#e85d2a]' : 'bg-white/[0.16]'
                          }`}
                        >
                          <span
                            className={`absolute top-0.5 left-0.5 w-4 h-4 rounded-full bg-white shadow transition-transform duration-200 ease-[cubic-bezier(0.16,1,0.3,1)] ${
                              mirrorFrontCamera ? 'translate-x-4' : 'translate-x-0'
                            }`}
                          />
                        </span>
                      </button>

                      {/* Shoot JPG from RAW in RAM (Android Camera2 RAW-capable sensors) */}
                      <button
                        type="button"
                        onClick={() => {
                          if (!activeSupportsRaw) {
                            onToast(
                              useNativeLive
                                ? 'This lens does not report RAW_SENSOR support — stays on standard JPEG.'
                                : 'RAW-in-RAM works in the Android APK on RAW-capable lenses.',
                              'warning',
                            );
                            return;
                          }
                          setRawPipelineForJpeg((prev) => {
                            const next = !prev;
                            rawPipelineForJpegRef.current = next;
                            if (selectedNativeSensor && captureFormatRef.current === 'jpg') {
                              launchNativeSensor(selectedNativeSensor, next);
                            }
                            showHudPulse(next ? 'RAW → JPG (RAM) on' : 'RAW → JPG off');
                            return next;
                          });
                        }}
                        aria-pressed={rawPipelineForJpeg && activeSupportsRaw}
                        className={`vf-press w-full min-h-[52px] px-3 py-2 rounded-2xl flex items-center justify-between gap-3 border transition-colors text-left ${
                          rawPipelineForJpeg && activeSupportsRaw
                            ? 'bg-[#e85d2a]/12 border-[#e85d2a]/45 text-[#f4f4f5]'
                            : 'bg-white/[0.04] border-transparent text-[#a1a1aa] hover:bg-white/[0.08]'
                        } ${!activeSupportsRaw ? 'opacity-60' : ''}`}
                      >
                        <span className="min-w-0">
                          <span className="flex items-center gap-2 text-xs font-medium text-[#f4f4f5]">
                            <Aperture className={`w-4 h-4 shrink-0 ${rawPipelineForJpeg && activeSupportsRaw ? 'text-[#f6b73c]' : 'text-[#8a8a93]'}`} />
                            <span className="truncate">Shoot JPG from RAW (RAM)</span>
                          </span>
                          <span className="block text-[10px] text-[#8a8a93] mt-0.5 leading-snug">
                            {activeSupportsRaw
                              ? 'Captures linear RAW & HDR brackets in RAM, saves clean final JPEG only.'
                              : 'Android RAW-capable lenses only — falls back to standard JPEG.'}
                          </span>
                        </span>
                        <span
                          aria-hidden="true"
                          className={`relative shrink-0 w-9 h-5 rounded-full transition-colors duration-200 ${
                            rawPipelineForJpeg && activeSupportsRaw ? 'bg-[#e85d2a]' : 'bg-white/[0.16]'
                          }`}
                        >
                          <span
                            className={`absolute top-0.5 left-0.5 w-4 h-4 rounded-full bg-white shadow transition-transform duration-200 ease-[cubic-bezier(0.16,1,0.3,1)] ${
                              rawPipelineForJpeg && activeSupportsRaw ? 'translate-x-4' : 'translate-x-0'
                            }`}
                          />
                        </span>
                      </button>

                      {/* Portrait Mode Toggle (natural shallow depth-of-field bokeh on JPEG) */}
                      <button
                        type="button"
                        onClick={() => {
                          setPortraitMode((prev) => {
                            const next = !prev;
                            showHudPulse(next ? 'Portrait mode on' : 'Portrait mode off');
                            return next;
                          });
                        }}
                        aria-pressed={portraitMode}
                        className={`vf-press w-full min-h-[50px] px-3 py-2 rounded-2xl flex items-center justify-between gap-3 border transition-colors ${
                          portraitMode
                            ? 'bg-[#e85d2a]/15 border-[#e85d2a]/40 text-[#f4f4f5]'
                            : 'bg-white/[0.04] border-transparent text-[#a1a1aa] hover:bg-white/[0.08]'
                        }`}
                      >
                        <span className="flex items-center gap-2.5 min-w-0 text-left">
                          <UserRound className={`w-4 h-4 shrink-0 ${portraitMode ? 'text-[#f6b73c]' : 'text-[#8a8a93]'}`} />
                          <span className="min-w-0">
                            <span className="block text-xs font-medium leading-tight">
                              Portrait mode (JPEG)
                            </span>
                            <span className="block text-[10px] text-[#8a8a93] leading-snug truncate">
                              Natural background bokeh blur on JPEG captures
                            </span>
                          </span>
                        </span>
                        <span
                          aria-hidden="true"
                          className={`relative shrink-0 w-9 h-5 rounded-full transition-colors duration-200 ${
                            portraitMode ? 'bg-[#e85d2a]' : 'bg-white/[0.16]'
                          }`}
                        >
                          <span
                            className={`absolute top-0.5 left-0.5 w-4 h-4 rounded-full bg-white shadow transition-transform duration-200 ease-[cubic-bezier(0.16,1,0.3,1)] ${
                              portraitMode ? 'translate-x-4' : 'translate-x-0'
                            }`}
                          />
                        </span>
                      </button>

                      {/* High-MP Unbinned Mode Toggle */}
                      <button
                        type="button"
                        disabled={!activeSupportsMaxRes}
                        onClick={() => {
                          if (!activeSupportsMaxRes) return;
                          setMaxResMode((prev) => {
                            const next = !prev;
                            showHudPulse(
                              next
                                ? `High-Res${activeMaxResMp > 0 ? ` ${activeMaxResMp}MP` : ''}`
                                : 'Standard res',
                            );
                            return next;
                          });
                        }}
                        aria-pressed={maxResMode && activeSupportsMaxRes}
                        className={`vf-press w-full min-h-[52px] px-3 py-2 rounded-2xl flex items-center justify-between gap-3 border transition-colors ${
                          !activeSupportsMaxRes
                            ? 'bg-white/[0.03] border-transparent text-[#71717a] cursor-not-allowed'
                            : maxResMode
                              ? 'bg-[#e85d2a]/15 border-[#e85d2a]/40 text-[#f4f4f5]'
                              : 'bg-white/[0.04] border-transparent text-[#a1a1aa] hover:bg-white/[0.08]'
                        }`}
                      >
                        <span className="flex items-center gap-2.5 min-w-0 text-left">
                          <Maximize2
                            className={`w-4 h-4 shrink-0 ${
                              maxResMode && activeSupportsMaxRes ? 'text-[#f6b73c]' : 'text-[#8a8a93]'
                            }`}
                          />
                          <span className="min-w-0">
                            <span className="block text-xs font-medium leading-tight">
                              High-MP Unbinned
                              {activeSupportsMaxRes && activeMaxResMp > 0
                                ? ` (${activeMaxResMp}MP)`
                                : ''}
                            </span>
                            <span className="block text-[10px] text-[#8a8a93] leading-snug truncate">
                              {activeSupportsMaxRes
                                ? 'Full unbinned sensor output (JPEG & RAW)'
                                : useNativeLive
                                  ? 'Not exposed on this lens — uses standard max'
                                  : 'Requires Android 12+ Camera2 unbinned stream'}
                            </span>
                          </span>
                        </span>
                        <span
                          aria-hidden="true"
                          className={`relative shrink-0 w-9 h-5 rounded-full transition-colors duration-200 ${
                            maxResMode && activeSupportsMaxRes ? 'bg-[#e85d2a]' : 'bg-white/[0.16]'
                          } ${!activeSupportsMaxRes ? 'opacity-40' : ''}`}
                        >
                          <span
                            className={`absolute top-0.5 left-0.5 w-4 h-4 rounded-full bg-white shadow transition-transform duration-200 ease-[cubic-bezier(0.16,1,0.3,1)] ${
                              maxResMode && activeSupportsMaxRes ? 'translate-x-4' : 'translate-x-0'
                            }`}
                          />
                        </span>
                      </button>

                      {/* Preferred Gallery App Picker (Android APK only) */}
                      {hasNativeGalleryBridge() && (
                        <div className="pt-1 space-y-1.5">
                          <label
                            htmlFor="filmsim-gallery-app"
                            className="flex items-center gap-2 text-xs font-medium text-[#e4e4e7]"
                          >
                            <Images className="w-3.5 h-3.5 text-[#f6b73c]" />
                            <span>Gallery app shortcut</span>
                          </label>
                          <select
                            id="filmsim-gallery-app"
                            value={preferredGalleryPackage ?? ''}
                            onChange={(e) => {
                              const val = e.target.value || null;
                              setPreferredGalleryPackage(val);
                            }}
                            className="w-full min-h-[42px] px-3 rounded-xl bg-white/[0.06] border border-white/[0.1] text-xs text-[#f4f4f5] focus:outline-none focus:border-[#e85d2a]"
                          >
                            <option value="" className="bg-[#141417] text-[#f4f4f5]">
                              Always ask
                            </option>
                            {galleryApps.map((app) => (
                              <option
                                key={app.packageName}
                                value={app.packageName}
                                className="bg-[#141417] text-[#f4f4f5]"
                              >
                                {app.label}
                              </option>
                            ))}
                          </select>
                        </div>
                      )}

                      {/* Aspect Ratio Selector */}
                      <div className="space-y-2 pt-2">
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-medium text-[#e4e4e7]">Aspect ratio</span>
                          <span className="text-[11px] font-mono text-[#8a8a93]">
                            {aspectRatio === 'full' ? 'Native sensor' : aspectRatio}
                          </span>
                        </div>
                        <div className="grid grid-cols-5 gap-1 p-1 rounded-2xl bg-white/[0.05]">
                          {CAMERA_ASPECT_RATIO_OPTIONS.map((opt) => {
                            const activeOpt = aspectRatio === opt.id;
                            return (
                              <button
                                key={opt.id}
                                type="button"
                                onClick={() => {
                                  setAspectRatio(opt.id);
                                  showHudPulse(opt.id === 'full' ? 'Full sensor' : `${opt.label} frame`);
                                }}
                                aria-pressed={activeOpt}
                                className={`vf-press min-h-[38px] rounded-xl text-[11px] font-mono font-medium transition-colors ${
                                  activeOpt
                                    ? 'bg-[#e85d2a] text-white shadow'
                                    : 'text-[#a1a1aa] hover:text-white hover:bg-white/[0.08]'
                                }`}
                              >
                                {opt.label}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    </div>

                    {/* Quick Summary Row: jump directly to Exposure / Compute / Film */}
                    <div className="grid grid-cols-3 gap-2 pt-3 border-t border-white/[0.08]">
                      <button
                        type="button"
                        onClick={() => setOptionsTab('exposure')}
                        className="min-h-[44px] px-2.5 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] text-left transition-colors"
                      >
                        <span className="block text-[10px] text-[#8a8a93]">Exposure</span>
                        <span className="block text-xs font-medium text-[#f4f4f5] truncate">
                          {manualSettings.mode === 'manual' ? 'Manual' : 'Auto'}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setOptionsTab('compute')}
                        className="min-h-[44px] px-2.5 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] text-left transition-colors"
                      >
                        <span className="block text-[10px] text-[#8a8a93]">Compute</span>
                        <span className="block text-xs font-medium text-[#f4f4f5] truncate">
                          {compEnabledCount > 0 ? `${compEnabledCount} on` : 'All off'}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setOptionsTab('film')}
                        className="min-h-[44px] px-2.5 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] text-left transition-colors"
                      >
                        <span className="block text-[10px] text-[#8a8a93]">Film look</span>
                        <span className="block text-xs font-medium text-[#f4f4f5] truncate">
                          {activeFilmProfile?.shortName || 'None'}
                        </span>
                      </button>
                    </div>

                    {/* Library Import & Sony a6400 Sync shortcuts */}
                    <div className="pt-2 border-t border-white/[0.08] space-y-2">
                      {onOpenSony && (
                        <button
                          type="button"
                          onClick={() => {
                            setOptionsOpen(false);
                            onOpenSony();
                          }}
                          className={`w-full min-h-[44px] px-3 rounded-xl border text-xs font-medium flex items-center justify-between gap-2 transition-colors ${
                            sonyState === 'connected'
                              ? 'bg-emerald-500/15 border-emerald-400/35 text-emerald-100 hover:bg-emerald-500/20'
                              : sonyState === 'running'
                              ? 'bg-[#e85d2a]/15 border-[#e85d2a]/40 text-white hover:bg-[#e85d2a]/20'
                              : 'bg-white/[0.07] border-white/[0.1] text-[#f4f4f5] hover:bg-white/[0.12]'
                          }`}
                        >
                          <span className="flex items-center gap-2 min-w-0">
                            <Wifi
                              className={`w-4 h-4 shrink-0 ${
                                sonyState === 'connected'
                                  ? 'text-emerald-400'
                                  : 'text-[#e85d2a]'
                              }`}
                            />
                            <span className="truncate">Connect Sony a6400 (Wi-Fi / USB / SD)</span>
                          </span>
                          <span className="text-[10px] font-mono uppercase tracking-wider shrink-0 opacity-80">
                            {sonyState === 'connected'
                              ? 'Connected'
                              : sonyState === 'running'
                              ? 'Syncing'
                              : 'Setup'}
                          </span>
                        </button>
                      )}
                      <div className="flex items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setOptionsOpen(false);
                            onOpenGallery();
                          }}
                          className="min-h-[40px] px-3 rounded-xl bg-white/[0.07] hover:bg-white/[0.12] text-xs font-medium text-[#f4f4f5] flex items-center gap-2 transition-colors"
                        >
                          <ImagePlus className="w-4 h-4 text-[#e85d2a]" />
                          Import photos or RAW
                        </button>
                        {activePresetObj && captureMode === 'final' && (
                          <span className="text-[11px] text-[#8a8a93] truncate">
                            Active: {activePresetObj.name}
                          </span>
                        )}
                      </div>
                    </div>
                  </>
                )}

                {/* TAB 2: EXPOSURE (Manual ISO, Shutter, EV, Focus, WB) */}
                {optionsTab === 'exposure' && (() => {
                  const caps = capabilities ?? DEFAULT_CAPS;
                  const { usableIso, usableShutter } = getUsableExposureStops(caps);
                  const maxShutterLabel = formatShutterNs(usableShutter[usableShutter.length - 1]);
                  const seeded = seedManualExposure();
                  const effectiveIso = isManualAe ? (manualSettings.iso ?? seeded.iso) : null;
                  const effectiveShutterNs = isManualAe
                    ? (manualSettings.exposureTimeNs ?? seeded.exposureTimeNs)
                    : null;
                  const isoIdx =
                    effectiveIso !== null
                      ? usableIso.indexOf(snapToNearestStop(effectiveIso, usableIso))
                      : usableIso.indexOf(seeded.iso);
                  const shutterIdx =
                    effectiveShutterNs !== null
                      ? usableShutter.indexOf(snapToNearestStop(effectiveShutterNs, usableShutter))
                      : usableShutter.indexOf(seeded.exposureTimeNs);
                  return (
                    <div className="space-y-3.5 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <div className="relative grid grid-cols-2 p-1 rounded-xl bg-white/[0.06]">
                          <span
                            aria-hidden="true"
                            className={`vf-spring-slide pointer-events-none absolute top-1 bottom-1 left-1 w-[calc(50%-4px)] rounded-lg transition-colors duration-200 ${
                              isManualAe ? 'bg-[#e85d2a]' : 'bg-white'
                            }`}
                            style={{
                              transform: isManualAe
                                ? 'translate3d(100%, 0, 0)'
                                : 'translate3d(0%, 0, 0)',
                            }}
                          />
                          <button
                            type="button"
                            onClick={() => updateManual({ mode: 'auto' })}
                            aria-pressed={!isManualAe}
                            className={`relative z-10 min-h-[32px] px-3 rounded-lg text-xs font-medium transition-colors duration-150 ${
                              !isManualAe
                                ? 'text-[#09090b]'
                                : 'text-[#a1a1aa] hover:text-white'
                            }`}
                          >
                            Auto
                          </button>
                          <button
                            type="button"
                            onClick={() => updateManual({ mode: 'manual' })}
                            aria-pressed={isManualAe}
                            className={`relative z-10 min-h-[32px] px-3 rounded-lg text-xs font-medium transition-colors duration-150 ${
                              isManualAe
                                ? 'text-white'
                                : 'text-[#a1a1aa] hover:text-white'
                            }`}
                          >
                            Manual
                          </button>
                        </div>
                        <button
                          type="button"
                          onClick={resetManual}
                          className="min-h-[32px] px-2.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-[#d4d4d8] flex items-center gap-1.5 text-[11px] font-medium"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          Reset
                        </button>
                      </div>

                      {/* ISO */}
                      <div className="space-y-1">
                        <div className="flex items-center justify-between font-mono text-[11px]">
                          <span className="flex items-center gap-1.5 text-[#a1a1aa]">
                            <span>ISO</span>
                            <span
                              className={`text-[9px] uppercase tracking-wider px-1.5 py-0.5 rounded ${
                                isManualAe
                                  ? 'bg-[#e85d2a]/20 text-[#f6b73c]'
                                  : 'bg-white/[0.07] text-[#a1a1aa]'
                              }`}
                            >
                              {isManualAe ? 'Manual' : 'Auto'}
                            </span>
                          </span>
                          <span className="text-white tabular-nums">
                            {effectiveIso !== null ? effectiveIso : 'Auto'}
                          </span>
                        </div>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => updateManual({ mode: 'auto', iso: null, exposureTimeNs: null })}
                            title="Switch both ISO and Shutter back to Auto"
                            className={`min-h-[32px] px-2.5 rounded-lg text-[11px] font-mono ${
                              !isManualAe
                                ? 'bg-[#e85d2a] text-white'
                                : 'bg-white/10 text-[#d4d4d8]'
                            }`}
                          >
                            A
                          </button>
                          <input
                            type="range"
                            min={0}
                            max={usableIso.length - 1}
                            step={1}
                            value={isoIdx >= 0 ? isoIdx : 0}
                            onChange={(e) => {
                              const nextIso = usableIso[Number(e.target.value)];
                              updateManual({ mode: 'manual', iso: nextIso });
                            }}
                            className="flex-1 accent-[#e85d2a]"
                          />
                        </div>
                      </div>

                      {/* Shutter Speed */}
                      <div className="space-y-1">
                        <div className="flex items-center justify-between font-mono text-[11px]">
                          <span className="flex items-center gap-1.5 text-[#a1a1aa]">
                            <span>Shutter</span>
                            <span
                              className={`text-[9px] uppercase tracking-wider px-1.5 py-0.5 rounded ${
                                isManualAe
                                  ? 'bg-[#e85d2a]/20 text-[#f6b73c]'
                                  : 'bg-white/[0.07] text-[#a1a1aa]'
                              }`}
                            >
                              {isManualAe ? 'Manual' : 'Auto'}
                            </span>
                          </span>
                          <span className="text-white tabular-nums">
                            {effectiveShutterNs !== null
                              ? `${formatShutterNs(effectiveShutterNs)}`
                              : `Auto · Max ${maxShutterLabel}`}
                          </span>
                        </div>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => updateManual({ mode: 'auto', iso: null, exposureTimeNs: null })}
                            title="Switch both ISO and Shutter back to Auto"
                            className={`min-h-[32px] px-2.5 rounded-lg text-[11px] font-mono ${
                              !isManualAe
                                ? 'bg-[#e85d2a] text-white'
                                : 'bg-white/10 text-[#d4d4d8]'
                            }`}
                          >
                            A
                          </button>
                          <input
                            type="range"
                            min={0}
                            max={usableShutter.length - 1}
                            step={1}
                            value={shutterIdx >= 0 ? shutterIdx : Math.min(4, usableShutter.length - 1)}
                            onChange={(e) => {
                              const nextNs = usableShutter[Number(e.target.value)];
                              updateManual({ mode: 'manual', exposureTimeNs: nextNs });
                            }}
                            className="flex-1 accent-[#e85d2a]"
                          />
                        </div>
                        {isManualAe && effectiveShutterNs !== null && effectiveShutterNs >= 1_000_000_000 && (
                          <p className="text-[11px] text-[#f6b73c]/90">
                            Long exposure ({formatShutterNs(effectiveShutterNs)} / max {maxShutterLabel}) — hold steady or use a tripod.
                          </p>
                        )}
                      </div>

                      {/* EV Compensation */}
                      <div className="space-y-1">
                        <div className="flex justify-between font-mono text-[11px]">
                          <span className="text-[#a1a1aa]">
                            EV Comp{isManualAe ? ' (Auto AE)' : ''}
                          </span>
                          <span className="text-white tabular-nums">
                            {isManualAe
                              ? 'Off'
                              : manualSettings.evComp > 0
                                ? `+${manualSettings.evComp.toFixed(1)}`
                                : manualSettings.evComp.toFixed(1)}
                          </span>
                        </div>
                        <input
                          type="range"
                          min={-2}
                          max={2}
                          step={0.3}
                          value={manualSettings.evComp}
                          onChange={(e) => updateManual({ evComp: Number(e.target.value) })}
                          className={`w-full accent-[#e85d2a] ${isManualAe ? 'opacity-50' : ''}`}
                        />
                        {isManualAe && (
                          <p className="text-[11px] text-[#f6b73c]/90">
                            Manual mode locks both ISO and shutter together (no shutter/ISO priority on phone sensors). EV comp and rear strobe flash are off.
                          </p>
                        )}
                      </div>

                      {/* Manual Focus */}
                      {caps.minFocusDist > 0 && (
                        <div className="space-y-1">
                          <div className="flex justify-between font-mono text-[11px]">
                            <span className="text-[#a1a1aa]">Focus</span>
                            <span className="text-white tabular-nums">
                              {manualSettings.focusDistance === null
                                ? 'AF'
                                : manualSettings.focusDistance <= 0.1
                                  ? '∞'
                                  : `${manualSettings.focusDistance.toFixed(1)}D`}
                            </span>
                          </div>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => updateManual({ focusDistance: null })}
                              className={`min-h-[32px] px-2.5 rounded-lg text-[11px] font-mono ${
                                manualSettings.focusDistance === null
                                  ? 'bg-[#e85d2a] text-white'
                                  : 'bg-white/10 text-[#d4d4d8]'
                              }`}
                            >
                              AF
                            </button>
                            <input
                              type="range"
                              min={0}
                              max={caps.minFocusDist}
                              step={0.1}
                              value={manualSettings.focusDistance ?? 0}
                              onChange={(e) =>
                                updateManual({ focusDistance: Number(e.target.value) })
                              }
                              className="flex-1 accent-[#e85d2a]"
                            />
                          </div>
                        </div>
                      )}

                      {/* White Balance */}
                      <div className="space-y-1.5">
                        <span className="font-mono text-[11px] text-[#a1a1aa] block">
                          White balance
                        </span>
                        <div className="grid grid-cols-3 sm:grid-cols-6 gap-1.5">
                          {WB_OPTIONS.map((wb) => (
                            <button
                              key={wb.id}
                              type="button"
                              onClick={() => updateManual({ wbMode: wb.id })}
                              className={`min-h-[34px] rounded-lg text-[11px] font-medium transition-colors ${
                                manualSettings.wbMode === wb.id
                                  ? 'bg-[#e85d2a] text-white'
                                  : 'bg-white/[0.08] text-[#d4d4d8] hover:bg-white/[0.14]'
                              }`}
                            >
                              {wb.label}
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>
                  );
                })()}

                {/* TAB 3: COMPUTATIONAL PHOTOGRAPHY */}
                {optionsTab === 'compute' && (() => {
                  const counts = getCompCounts(compOptions);
                  const plan = planCompBurst(compOptions);
                  const hasMulti = compOptions.antiBlur || compOptions.denoise || compOptions.hdr;
                  const savedFrames = Math.max(0, plan.naiveFrames - plan.totalFrames);
                  return (
                    <div className="space-y-3 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <div>
                          <span className="font-medium block">Computational capture</span>
                          <span className="text-[11px] text-[#8a8a93]">
                            Stack any modes together · all off by default
                          </span>
                        </div>
                        {hasAnyCompEnabled(compOptions) && (
                          <button
                            type="button"
                            onClick={() =>
                              setCompOptions((prev) => ({
                                ...DEFAULT_COMP_OPTIONS,
                                burstCount: prev.burstCount,
                                hdrCount: prev.hdrCount,
                                denoiseCount: prev.denoiseCount,
                                antiBlurCount: prev.antiBlurCount,
                              }))
                            }
                            className="min-h-[32px] px-2.5 rounded-lg bg-white/10 hover:bg-white/20 text-[11px] font-medium text-[#e4e4e7]"
                          >
                            Turn all off
                          </button>
                        )}
                      </div>

                      <div className="space-y-1.5">
                        {COMP_ITEMS.map((item) => {
                          const on = compOptions[item.key];
                          const countKey =
                            item.key === 'hdr'
                              ? 'hdrCount'
                              : item.key === 'denoise'
                                ? 'denoiseCount'
                                : item.key === 'antiBlur'
                                  ? 'antiBlurCount'
                                  : null;
                          const itemCount =
                            item.key === 'hdr'
                              ? counts.hdrCount
                              : item.key === 'denoise'
                                ? counts.denoiseCount
                                : item.key === 'antiBlur'
                                  ? counts.antiBlurCount
                                  : null;
                          const desc =
                            item.key === 'hdr'
                              ? `${counts.hdrCount}-stop dynamic range fusion`
                              : item.key === 'antiBlur'
                                ? `${counts.antiBlurCount}-frame sharpness selection`
                                : item.key === 'denoise'
                                  ? `${counts.denoiseCount}-frame noise reduction`
                                  : item.desc;
                          return (
                            <div
                              key={item.key}
                              className={`rounded-2xl border transition-colors ${
                                on
                                  ? 'bg-[#e85d2a]/16 border-[#e85d2a]/50'
                                  : 'bg-white/[0.05] border-white/[0.06]'
                              }`}
                            >
                              <button
                                type="button"
                                onClick={() => toggleComp(item.key)}
                                aria-pressed={on}
                                className="vf-press w-full px-3.5 py-2.5 flex items-center justify-between gap-3 text-left"
                              >
                                <div className="min-w-0">
                                  <span
                                    className={`font-medium block ${
                                      on ? 'text-white' : 'text-[#d4d4d8]'
                                    }`}
                                  >
                                    {item.label}
                                    {itemCount !== null && (
                                      <span className="ml-1.5 font-mono text-[11px] text-[#a1a1aa] tabular-nums">
                                        · {itemCount}
                                      </span>
                                    )}
                                  </span>
                                  <span className="text-[11px] text-[#a1a1aa] block truncate">
                                    {desc}
                                  </span>
                                </div>
                                <span
                                  key={on ? 'on' : 'off'}
                                  className={`vf-chip-pop shrink-0 px-2 py-1 rounded-lg font-mono text-[10px] font-semibold ${
                                    on ? 'bg-[#e85d2a] text-white' : 'bg-white/10 text-[#a1a1aa]'
                                  }`}
                                >
                                  {on ? 'On' : 'Off'}
                                </span>
                              </button>

                              {countKey && itemCount !== null && (
                                <div className="px-3.5 pb-2.5 pt-0.5 flex items-center justify-between gap-2">
                                  <span className="font-mono text-[10px] text-[#9a9aa2] shrink-0">
                                    {item.key === 'hdr' ? 'Brackets' : 'Frames'}
                                  </span>
                                  <div className="grid grid-cols-4 gap-1 w-[156px]">
                                    {BURST_COUNT_OPTIONS.map((count: BurstCount) => {
                                      const selected = itemCount === count;
                                      return (
                                        <button
                                          key={count}
                                          type="button"
                                          aria-label={`${item.label} ${count} frames`}
                                          aria-pressed={selected}
                                          onClick={() =>
                                            setCompOptions((prev) => ({
                                              ...prev,
                                              [countKey]: count,
                                              burstCount:
                                                item.key === 'hdr' ? count : prev.burstCount,
                                            }))
                                          }
                                          className={`vf-press min-h-[28px] rounded-lg font-mono text-[11px] font-semibold tabular-nums ${
                                            selected
                                              ? on
                                                ? 'bg-[#e85d2a] text-white'
                                                : 'bg-white/25 text-white'
                                              : 'bg-white/[0.08] text-[#a1a1aa] hover:bg-white/[0.14]'
                                          }`}
                                        >
                                          {count}
                                        </button>
                                      );
                                    })}
                                  </div>
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>

                      {plan.pipelineSteps.length > 0 ? (
                        <div className="pt-2 border-t border-white/[0.08] flex flex-col gap-1">
                          <div className="flex items-center justify-between gap-2 font-mono text-[11px]">
                            <span className="text-[#a1a1aa]">Pipeline</span>
                            <span className="text-white tabular-nums">
                              {hasMulti ? `${plan.totalFrames} frames total` : 'Single shot'}
                              {savedFrames > 0 ? ` · saved ${savedFrames}` : ''}
                            </span>
                          </div>
                          <p className="text-[11px] text-[#d4d4d8] truncate">
                            {plan.pipelineSteps.join(' → ')}
                          </p>
                        </div>
                      ) : (
                        <p className="text-[11px] text-[#8a8a93] leading-snug">
                          Enable any combination together. Burst modes share base frames and require JPEG format.
                        </p>
                      )}
                    </div>
                  );
                })()}

                {/* TAB 4: FILM LOOK — Compact horizontal strip so viewfinder stays wide open */}
                {optionsTab === 'film' && (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-medium text-[#e4e4e7]">Live film look</span>
                      <span className="text-[11px] text-[#a1a1aa]">
                        {activeFilmProfile?.name || 'Natural'}
                      </span>
                    </div>
                    <HorizontalScroller
                      showArrows
                      arrowVariant="overlay"
                      stepPx={180}
                      ariaLabel="Live film looks"
                      scrollerClassName="flex items-center gap-1.5 pb-1"
                    >
                      {FILM_PROFILES.map((p) => {
                        const isActive = p.id === selectedProfileId;
                        return (
                          <button
                            key={p.id}
                            type="button"
                            onClick={() => {
                              onSelectProfile(p.id);
                              showHudPulse(p.name);
                            }}
                            aria-pressed={isActive}
                            className={`vf-press shrink-0 min-h-[42px] px-3 py-1.5 rounded-2xl text-xs font-medium flex items-center gap-2 border whitespace-nowrap ${
                              isActive
                                ? 'bg-[#e85d2a] border-[#e85d2a] text-white shadow-[0_4px_14px_rgba(232,93,42,0.35)]'
                                : 'bg-white/[0.07] border-white/[0.1] text-[#e4e4e7] hover:bg-white/[0.14]'
                            }`}
                          >
                            <span
                              className="w-3.5 h-3.5 rounded-sm border border-white/30 shrink-0"
                              style={{
                                background: `linear-gradient(135deg, ${p.swatch[0]}, ${p.swatch[1]})`,
                              }}
                            />
                            <span>{p.shortName}</span>
                          </button>
                        );
                      })}
                    </HorizontalScroller>
                    {useNativeLive && !hasNativePreviewFilterBridge() && (
                      <p className="text-[11px] text-[#f6b73c]/90">
                        Rebuild the Android APK to preview filters directly on the native camera feed.
                      </p>
                    )}
                  </div>
                )}
                </div>
              </div>
            </div>
          </div>
        </>
      )}

      {/* Main Live Viewfinder Canvas */}
      <div
        ref={vfContainerRef}
        className={`flex-1 min-h-0 relative flex items-center justify-center overflow-hidden select-none ${
          useNativeLive ? 'bg-transparent' : 'bg-[#050506]'
        }`}
        style={{ touchAction: 'none' }}
        onPointerDown={(e) => {
          if (!ready || error || pendingOverride) return;
          vfPointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
          if (vfPointersRef.current.size === 1) {
            vfDidPinchRef.current = false;
            vfTapStartRef.current = {
              id: e.pointerId,
              x: e.clientX,
              y: e.clientY,
              time: Date.now(),
            };
          } else if (vfPointersRef.current.size === 2) {
            vfDidPinchRef.current = true;
            vfTapStartRef.current = null;
            const pts = Array.from(vfPointersRef.current.values());
            const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
            vfPinchStartRef.current = { dist: Math.max(10, dist), zoom: vfZoomRef.current };
            setVfPinching(true);
            try {
              e.currentTarget.setPointerCapture(e.pointerId);
            } catch {
              // Ignore if capture is unsupported
            }
          }
        }}
        onPointerMove={(e) => {
          if (!vfPointersRef.current.has(e.pointerId)) return;
          vfPointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
          if (vfPointersRef.current.size >= 2 && vfPinchStartRef.current) {
            const pts = Array.from(vfPointersRef.current.values());
            const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
            const next = vfPinchStartRef.current.zoom * (dist / vfPinchStartRef.current.dist);
            applyViewfinderZoom(next);
          }
        }}
        onPointerUp={(e) => {
          vfPointersRef.current.delete(e.pointerId);
          if (vfPointersRef.current.size < 2) {
            vfPinchStartRef.current = null;
            setVfPinching(false);
          }
          const tap = vfTapStartRef.current;
          if (
            !vfDidPinchRef.current &&
            tap &&
            tap.id === e.pointerId &&
            Math.hypot(e.clientX - tap.x, e.clientY - tap.y) < 14 &&
            Date.now() - tap.time < 500
          ) {
            handleTapFocus(e.clientX, e.clientY);
          }
          if (vfPointersRef.current.size === 0) {
            vfTapStartRef.current = null;
            vfDidPinchRef.current = false;
          }
        }}
        onPointerCancel={(e) => {
          vfPointersRef.current.delete(e.pointerId);
          if (vfPointersRef.current.size < 2) {
            vfPinchStartRef.current = null;
            setVfPinching(false);
          }
          if (vfPointersRef.current.size === 0) {
            vfTapStartRef.current = null;
            vfDidPinchRef.current = false;
          }
        }}
      >
        {error ? (
          <div className="relative z-20 max-w-sm mx-auto px-6 text-center space-y-6">
            <div className="w-14 h-14 rounded-2xl bg-white/[0.06] border border-white/10 flex items-center justify-center mx-auto text-[#a1a1aa]">
              <Camera className="w-6 h-6" />
            </div>
            <div className="space-y-2">
              <h1 className="text-lg font-semibold text-[#f4f4f5] tracking-tight">
                {needsPermission ? 'Camera permission needed' : 'Camera unavailable'}
              </h1>
              <p className="text-sm text-[#a1a1aa] leading-relaxed">{error}</p>
            </div>
            <div className="flex flex-col gap-2.5">
              {needsPermission && hasNativeCameraBridge() ? (
                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => {
                      const started = requestNativeCameraPermission();
                      if (!started) startCamera(facingMode);
                    }}
                    className="min-h-[48px] px-4 rounded-xl bg-[#e85d2a] hover:bg-[#f06d3d] text-white text-sm font-medium transition-colors"
                  >
                    Allow camera
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (!openNativeAppSettings()) startCamera(facingMode);
                    }}
                    className="min-h-[48px] px-4 rounded-xl bg-[#1c1c1f] hover:bg-[#252529] text-[#f4f4f5] border border-white/10 text-sm font-medium transition-colors"
                  >
                    App settings
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={onOpenGallery}
                  className="min-h-[48px] px-5 rounded-xl bg-[#e85d2a] hover:bg-[#f06d3d] text-white text-sm font-medium flex items-center justify-center gap-2 transition-colors"
                >
                  <ImagePlus className="w-4 h-4" />
                  Open gallery or RAW
                </button>
              )}
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => fallbackInputRef.current?.click()}
                  className="min-h-[44px] px-4 rounded-xl bg-[#1c1c1f] hover:bg-[#252529] text-[#f4f4f5] border border-white/10 text-xs font-medium flex items-center justify-center gap-1.5 transition-colors"
                >
                  <Upload className="w-3.5 h-3.5" />
                  Device camera
                </button>
                <button
                  type="button"
                  onClick={() => startCamera(facingMode)}
                  className="min-h-[44px] px-4 rounded-xl bg-[#1c1c1f] hover:bg-[#252529] text-[#f4f4f5] border border-white/10 text-xs font-medium transition-colors"
                >
                  Retry camera
                </button>
              </div>
              {needsPermission && hasNativeCameraBridge() && (
                <button
                  type="button"
                  onClick={onOpenGallery}
                  className="min-h-[44px] px-4 rounded-xl bg-[#1c1c1f] hover:bg-[#252529] text-[#f4f4f5] border border-white/10 text-xs font-medium flex items-center justify-center gap-1.5 transition-colors"
                >
                  <ImagePlus className="w-3.5 h-3.5" />
                  Open gallery or RAW
                </button>
              )}
              <button
                type="button"
                onClick={onLoadSamples}
                className="min-h-[40px] text-xs font-medium text-[#a1a1aa] hover:text-[#f4f4f5] underline underline-offset-4 decoration-white/20 hover:decoration-[#e85d2a] transition-colors"
              >
                Try 2 sample photos
              </button>
            </div>
            <input
              ref={fallbackInputRef}
              type="file"
              accept="image/*"
              capture={facingMode === 'user' ? 'user' : 'environment'}
              onChange={handleFallbackFile}
              className="hidden"
            />
          </div>
        ) : (
          <>
            {/* Exact 1:1 WYSIWYG Aspect-Ratio Frame Box */}
            <div
              ref={vfFrameRef}
              className="relative overflow-hidden flex items-center justify-center transition-[width,height] duration-200 ease-[cubic-bezier(0.16,1,0.3,1)]"
              style={{
                ...(vfFrameRect
                  ? { width: vfFrameRect.width, height: vfFrameRect.height }
                  : { width: '100%', height: '100%' }),
                boxShadow: useNativeLive && ready ? '0 0 0 9999px #050506' : undefined,
              }}
            >
              {!useNativeLive && (
                <video
                  ref={videoRef}
                  playsInline
                  muted
                  autoPlay
                  onLoadedMetadata={() => {
                    const v = videoRef.current;
                    if (v) {
                      v.play().catch(() => {});
                      if (v.videoWidth > 0 && v.videoHeight > 0) {
                        setWebRes({ width: v.videoWidth, height: v.videoHeight });
                      }
                    }
                  }}
                  onPlaying={() => {
                    const v = videoRef.current;
                    if (v && v.videoWidth > 0 && v.videoHeight > 0) {
                      setWebRes({ width: v.videoWidth, height: v.videoHeight });
                    }
                    setReady(true);
                    setSwitchingLabel(null);
                  }}
                  className={`vf-video-layer w-full h-full object-cover ${
                    vfPinching ? '' : 'transition-transform duration-150 ease-[cubic-bezier(0.16,1,0.3,1)]'
                  }`}
                  style={{
                    filter: liveFilterMatrices ? 'url(#filmsim-live-vf-filter)' : 'none',
                    transform: `${facingMode === 'user' && mirrorFrontCamera ? 'scaleX(-1) ' : ''}scale(${previewCropScale}) translateZ(0)`,
                  }}
                />
              )}

              {/* Subtle crisp border around active capture frame */}
              {ready && (
                <div
                  className="pointer-events-none absolute inset-0 border border-white/[0.12]"
                  aria-hidden="true"
                />
              )}

              {/* Composition Grid (locked to exact capture frame) */}
              {ready && gridMode !== 'off' && (
                <div
                  key={gridMode}
                  className="vf-grid-enter pointer-events-none absolute inset-0 opacity-25"
                  aria-hidden="true"
                >
                  {gridMode === 'thirds' ? (
                    <div className="w-full h-full grid grid-cols-3 grid-rows-3">
                      <div className="border-r border-b border-white/70" />
                      <div className="border-r border-b border-white/70" />
                      <div className="border-b border-white/70" />
                      <div className="border-r border-b border-white/70" />
                      <div className="border-r border-b border-white/70" />
                      <div className="border-b border-white/70" />
                      <div className="border-r border-white/70" />
                      <div className="border-r border-white/70" />
                      <div />
                    </div>
                  ) : (
                    <>
                      <div className="absolute top-0 bottom-0 left-[38.2%] w-px bg-white/70" />
                      <div className="absolute top-0 bottom-0 left-[61.8%] w-px bg-white/70" />
                      <div className="absolute left-0 right-0 top-[38.2%] h-px bg-white/70" />
                      <div className="absolute left-0 right-0 top-[61.8%] h-px bg-white/70" />
                    </>
                  )}
                </div>
              )}

              {/* Simple Touch-to-Focus & Expose Reticle (auto-fades cleanly) */}
              {focusRing && (
                <div
                  key={focusRing.key}
                  aria-hidden="true"
                  className="filmsim-focus-pop pointer-events-none absolute z-20 w-14 h-14 rounded-full border-2 border-white/95 shadow-[0_0_14px_rgba(0,0,0,0.45)] flex items-center justify-center"
                  style={{ left: focusRing.x, top: focusRing.y }}
                >
                  <div className="w-1.5 h-1.5 rounded-full bg-white/95" />
                </div>
              )}
            </div>

            {!ready && (
              <ApertureLoader
                label={switchingLabel || 'Opening camera…'}
                detail={activeMmLabel}
              />
            )}

            {/* Sleek 2px luminous background-processing hairline (zero viewfinder clutter) */}
            <div
              aria-hidden="true"
              className={`pointer-events-none absolute top-0 inset-x-0 h-[2.5px] z-30 overflow-hidden transition-opacity duration-300 ${
                bgPendingCount > 0 ? 'opacity-100' : 'opacity-0'
              }`}
            >
              <div className="absolute inset-0 bg-white/10" />
              <div className="vf-bg-shimmer absolute inset-y-0 left-0 w-[42%] rounded-full bg-gradient-to-r from-transparent via-[#f6b73c] to-[#e85d2a] shadow-[0_0_10px_rgba(232,93,42,0.85)]" />
            </div>

            {/* Stacked top notices inside viewfinder — prevents ultrawide hint and HUD pulse from overlapping */}
            {ready && (isUltrawideHint || (hudPulse && !optionsOpen)) && (
              <div className="pointer-events-none absolute top-3 inset-x-3 z-20 flex flex-col items-center gap-1.5">
                {isUltrawideHint && (
                  <div className="max-w-full truncate px-3 py-1 rounded-full bg-black/65 backdrop-blur-md text-[11px] font-mono text-white/90">
                    Full {activeMmLabel} lens opens on capture
                  </div>
                )}
                {hudPulse && !optionsOpen && (
                  <div
                    key={hudPulse.key}
                    className="vf-hud-pop max-w-full truncate px-3 py-1 rounded-full bg-black/70 backdrop-blur-md border border-white/15 text-[11px] font-medium text-white tabular-nums"
                  >
                    {hudPulse.label}
                  </div>
                )}
              </div>
            )}

            {/* Countdown overlay */}
            {countdown !== null && (
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/20 vf-scrim-enter">
                <span
                  key={countdown}
                  className="vf-countdown-pop font-mono text-8xl font-semibold text-white drop-shadow-[0_4px_24px_rgba(0,0,0,0.8)] tabular-nums"
                >
                  {countdown}
                </span>
              </div>
            )}

            {/* Bottom Viewfinder Controls: Expandable EV Slider + Quick EV/Zoom Row + Focal Length Selector */}
            {ready && (() => {
              const evMin = capabilities?.evMin ?? -2;
              const evMax = capabilities?.evMax ?? 2;
              const evStep = capabilities?.evStep && capabilities.evStep > 0 ? capabilities.evStep : 0.25;
              const evBtnStep = evStep >= 0.3 ? evStep : 0.5;
              const curEv = Math.max(evMin, Math.min(evMax, manualSettings.evComp));
              const evText = isManualAe
                ? 'EV A'
                : `EV ${curEv > 0 ? '+' : ''}${curEv.toFixed(1)}`;
              const evActive = !isManualAe && Math.abs(curEv) >= 0.01;
              return (
                <div
                  data-vf-controls="true"
                  className="vf-gpu-layer absolute bottom-3 left-0 right-0 px-3 flex flex-col items-center gap-2 z-20 pointer-events-none"
                  onPointerDown={(e) => e.stopPropagation()}
                  onPointerUp={(e) => e.stopPropagation()}
                >
                  {/* Expandable horizontal EV slider for fine adjustment */}
                  {evSliderOpen && (
                    <div className="vf-zoom-enter pointer-events-auto w-full max-w-[300px] px-3 py-2 rounded-2xl bg-black/75 backdrop-blur-md border border-white/15 flex items-center gap-2">
                      <Sun className="w-3.5 h-3.5 text-[#f6b73c] shrink-0" aria-hidden="true" />
                      <span className="font-mono text-[11px] text-white tabular-nums w-10 shrink-0">
                        {curEv > 0 ? '+' : ''}
                        {curEv.toFixed(1)}
                      </span>
                      <input
                        type="range"
                        aria-label="Exposure compensation (EV)"
                        min={evMin}
                        max={evMax}
                        step={evStep}
                        value={curEv}
                        onChange={(e) => setViewfinderEv(Number(e.target.value))}
                        className="flex-1 min-w-0 h-5 accent-[#f6b73c] cursor-pointer"
                      />
                      <button
                        type="button"
                        onClick={() => setViewfinderEv(0)}
                        disabled={Math.abs(curEv) < 0.01}
                        aria-label="Reset EV to 0"
                        title="Reset EV"
                        className="vf-press w-7 h-7 rounded-full flex items-center justify-center text-white/85 hover:bg-white/15 disabled:opacity-30 shrink-0"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setEvSliderOpen(false)}
                        aria-label="Close EV slider"
                        className="vf-press w-7 h-7 rounded-full flex items-center justify-center text-white/85 hover:bg-white/15 shrink-0"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}

                  {/* Quick single-line row: EV control pill + zoom indicator */}
                  <div className="flex items-center justify-center gap-2 flex-wrap max-w-full">
                    <div className="pointer-events-auto inline-flex items-center gap-0.5 px-1 py-0.5 rounded-full bg-black/60 backdrop-blur-md border border-white/15">
                      <button
                        type="button"
                        onClick={() => setViewfinderEv(curEv - evBtnStep)}
                        disabled={!isManualAe && curEv <= evMin + 0.001}
                        aria-label="Decrease exposure (EV)"
                        className="vf-press w-7 h-7 rounded-full flex items-center justify-center text-[#e4e4e7] hover:bg-white/15 disabled:opacity-35"
                      >
                        <Minus className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setEvSliderOpen((v) => !v)}
                        aria-expanded={evSliderOpen}
                        aria-label="Toggle exposure slider"
                        className={`min-w-[56px] h-7 px-1.5 rounded-full font-mono text-[11px] font-medium tabular-nums flex items-center justify-center gap-1 transition-colors whitespace-nowrap ${
                          evSliderOpen || evActive
                            ? 'text-[#f6b73c] hover:bg-white/15'
                            : isManualAe
                              ? 'text-white/55 hover:bg-white/15'
                              : 'text-white/90 hover:bg-white/15'
                        }`}
                      >
                        <Sun className="w-3 h-3 shrink-0" aria-hidden="true" />
                        <span>{evText}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setViewfinderEv(curEv + evBtnStep)}
                        disabled={!isManualAe && curEv >= evMax - 0.001}
                        aria-label="Increase exposure (EV)"
                        className="vf-press w-7 h-7 rounded-full flex items-center justify-center text-[#e4e4e7] hover:bg-white/15 disabled:opacity-35"
                      >
                        <Plus className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    {/* Transient zoom indicator — appears ONLY while zoomed in or actively pinching */}
                    {(vfZoom > 1.02 || vfPinching) && (
                      <div className="vf-zoom-enter pointer-events-auto inline-flex items-center gap-0.5 px-1 py-0.5 rounded-full bg-black/60 backdrop-blur-md border border-white/15">
                        <button
                          type="button"
                          onClick={() => applyViewfinderZoom(vfZoomRef.current / 1.25)}
                          disabled={vfZoom <= 1.01}
                          aria-label="Zoom out camera"
                          className="vf-press w-7 h-7 rounded-full flex items-center justify-center text-[#e4e4e7] hover:bg-white/15 disabled:opacity-35"
                        >
                          <Minus className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={resetViewfinderZoom}
                          aria-label="Reset camera zoom"
                          title="Reset zoom to 1.0×"
                          className="min-w-[42px] h-7 px-1.5 rounded-full font-mono text-[11px] font-medium text-[#f6b73c] hover:bg-white/15 tabular-nums transition-colors whitespace-nowrap"
                        >
                          {vfZoom.toFixed(1)}×
                        </button>
                        <button
                          type="button"
                          onClick={() => applyViewfinderZoom(vfZoomRef.current * 1.25)}
                          disabled={vfZoom >= (useNativeLive ? 7.99 : 4.99)}
                          aria-label="Zoom in camera"
                          className="vf-press w-7 h-7 rounded-full flex items-center justify-center text-[#e4e4e7] hover:bg-white/15 disabled:opacity-35"
                        >
                          <Plus className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}
                  </div>

                  {/* Focal Length Sensor Selector (mm) */}
                  {visibleLenses.length > 0 && (
                    <HorizontalScroller
                      showArrows
                      arrowVariant="overlay"
                      stepPx={160}
                      ariaLabel="Camera focal length selector"
                      className="pointer-events-auto max-w-full rounded-full bg-black/55 backdrop-blur-md border border-white/15"
                      scrollerClassName="inline-flex items-center gap-0.5 p-1"
                    >
                      {visibleLenses.map((lens) => {
                        const isActive =
                          activeLensId === lens.id ||
                          (activeLensId === null && lens.mmLabel === activeMmLabel);
                        return (
                          <button
                            key={lens.id}
                            type="button"
                            onClick={() => handleSelectLens(lens)}
                            aria-pressed={isActive}
                            title={lens.rawLabel}
                            className={`vf-press min-h-[36px] min-w-[52px] px-3 rounded-full font-mono text-xs font-medium tabular-nums whitespace-nowrap ${
                              isActive
                                ? 'bg-white text-[#09090b] shadow-[0_2px_10px_rgba(255,255,255,0.2)]'
                                : 'text-[#e4e4e7] hover:bg-white/[0.14]'
                            }`}
                          >
                            {lens.mmLabel}
                          </button>
                        );
                      })}
                    </HorizontalScroller>
                  )}
                </div>
              );
            })()}
          </>
        )}

        {/* Shutter blink */}
        <div
          className={`pointer-events-none absolute inset-0 bg-black z-30 transition-opacity duration-100 ${
            shutterBlink ? 'opacity-75' : 'opacity-0'
          }`}
        />
      </div>

      {/* Front Screen Flash Full-Viewport Warm Skin-Tone Illumination Overlay */}
      {screenFlashBurst && (
        <div
          className="fixed inset-0 z-50 pointer-events-none bg-[radial-gradient(circle_at_50%_42%,#fff3e0_0%,#ffe4be_54%,#ffd29d_100%)]"
          aria-hidden="true"
        />
      )}

      {/* Conflicting Settings Confirmation Prompt */}
      {pendingOverride && (
        <div
          className="vf-scrim-enter fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
          onPointerDown={(e) => {
            e.stopPropagation();
            if (e.target === e.currentTarget) setPendingOverride(null);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="filmsim-conflict-title"
            className="vf-modal-enter w-full max-w-sm rounded-2xl bg-[#141417] border border-white/15 shadow-2xl p-4 space-y-3.5 text-[#f4f4f5]"
            onPointerDown={(e) => e.stopPropagation()}
          >
            <div className="flex items-start gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-[#f6b73c]/15 border border-[#f6b73c]/35 flex items-center justify-center shrink-0 text-[#f6b73c]">
                <AlertTriangle className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <h2 id="filmsim-conflict-title" className="text-sm font-semibold tracking-tight">
                  {pendingOverride.title}
                </h2>
                <p className="text-xs text-[#a1a1aa] leading-relaxed mt-0.5">
                  {pendingOverride.summary}
                </p>
              </div>
            </div>

            <div className="space-y-1.5 rounded-xl bg-black/45 border border-white/[0.08] p-2.5">
              {pendingOverride.conflicts.map((c, idx) => (
                <div key={`${c.setting}-${idx}`} className="text-xs space-y-0.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-white truncate">{c.setting}</span>
                    <span className="shrink-0 font-mono text-[10px] font-semibold text-[#f6b73c]">
                      {c.action}
                    </span>
                  </div>
                  <p className="text-[11px] text-[#8a8a93] leading-snug">{c.reason}</p>
                </div>
              ))}
            </div>

            <div className="grid grid-cols-2 gap-2 pt-0.5">
              <button
                type="button"
                onClick={() => setPendingOverride(null)}
                className="min-h-[42px] px-3 rounded-xl bg-white/[0.08] hover:bg-white/[0.14] text-xs font-medium text-[#e4e4e7] transition-colors"
              >
                Keep current
              </button>
              <button
                type="button"
                onClick={() => {
                  const action = pendingOverride.apply;
                  setPendingOverride(null);
                  action();
                }}
                className="min-h-[42px] px-3 rounded-xl bg-[#e85d2a] hover:bg-[#f06d3d] text-xs font-semibold text-white transition-colors"
              >
                {pendingOverride.confirmLabel || 'Override & turn off'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Bottom Shutter Dock */}
      <footer className="relative z-30 shrink-0 h-[104px] sm:h-28 pb-safe bg-[#09090b] border-t border-white/[0.08] px-5 sm:px-7 flex items-center justify-between gap-2">
        {/* Left: Latest captured photo thumbnail with sleek orbital background-progress ring */}
        {latestPhoto ? (
          <button
            type="button"
            onClick={onOpenEditor}
            aria-label={`Edit latest photo (${photos.length} in queue)`}
            className="vf-press flex flex-col items-center gap-1 shrink-0"
          >
            <div className="relative w-14 h-14 flex items-center justify-center">
              {bgPendingCount > 0 && (
                <svg
                  aria-hidden="true"
                  className="vf-ring-spin pointer-events-none absolute -inset-[4px] w-[64px] h-[64px]"
                  viewBox="0 0 64 64"
                >
                  <circle
                    cx="32"
                    cy="32"
                    r="29"
                    fill="none"
                    stroke="rgba(255,255,255,0.12)"
                    strokeWidth="2.2"
                  />
                  <circle
                    cx="32"
                    cy="32"
                    r="29"
                    fill="none"
                    stroke="url(#vf-proc-grad)"
                    strokeWidth="2.4"
                    strokeLinecap="round"
                    strokeDasharray="62 125"
                  />
                  <defs>
                    <linearGradient id="vf-proc-grad" x1="0%" y1="0%" x2="100%" y2="100%">
                      <stop offset="0%" stopColor="#e85d2a" />
                      <stop offset="100%" stopColor="#f6b73c" />
                    </linearGradient>
                  </defs>
                </svg>
              )}
              {bgDonePulseKey > 0 && bgPendingCount === 0 && (
                <span
                  key={bgDonePulseKey}
                  aria-hidden="true"
                  className="vf-done-pulse pointer-events-none absolute -inset-[3px] rounded-2xl border-2 border-emerald-400/80"
                />
              )}
              <div className="relative w-14 h-14 rounded-xl overflow-hidden border border-white/25 hover:border-[#e85d2a]">
                <img
                  src={latestPhoto.thumbUrl}
                  alt={latestPhoto.name}
                  className="w-full h-full object-cover"
                  draggable={false}
                />
                <span className="absolute top-1 left-1 w-4 h-4 rounded bg-black/75 flex items-center justify-center text-[#f6b73c]">
                  <SlidersHorizontal className="w-2.5 h-2.5" />
                </span>
                {photos.length > 1 && bgPendingCount === 0 && (
                  <span className="absolute bottom-0.5 right-0.5 bg-black/80 px-1 rounded text-[10px] font-mono text-white tabular-nums">
                    {photos.length}
                  </span>
                )}
              </div>
              {bgPendingCount > 0 && (
                <span
                  aria-label={`${bgPendingCount} photo${bgPendingCount > 1 ? 's' : ''} processing in background`}
                  className="pointer-events-none absolute -top-1.5 -right-1.5 min-w-[20px] h-[20px] px-1 rounded-full bg-[#e85d2a] text-white text-[10px] font-mono font-semibold tabular-nums flex items-center justify-center shadow-[0_2px_8px_rgba(232,93,42,0.6)]"
                >
                  {bgPendingCount}
                </span>
              )}
            </div>
            <span className="text-[10px] font-medium text-[#d4d4d8] leading-none">Edit</span>
          </button>
        ) : (
          <button
            type="button"
            onClick={onOpenGallery}
            aria-label="Import photo to edit"
            className="vf-press flex flex-col items-center gap-1 shrink-0"
          >
            <div className="relative w-14 h-14 flex items-center justify-center">
              {bgPendingCount > 0 && (
                <svg
                  aria-hidden="true"
                  className="vf-ring-spin pointer-events-none absolute -inset-[4px] w-[64px] h-[64px]"
                  viewBox="0 0 64 64"
                >
                  <circle
                    cx="32"
                    cy="32"
                    r="29"
                    fill="none"
                    stroke="rgba(255,255,255,0.12)"
                    strokeWidth="2.2"
                  />
                  <circle
                    cx="32"
                    cy="32"
                    r="29"
                    fill="none"
                    stroke="#f6b73c"
                    strokeWidth="2.4"
                    strokeLinecap="round"
                    strokeDasharray="62 125"
                  />
                </svg>
              )}
              <div className="w-14 h-14 rounded-xl bg-[#18181b] hover:bg-[#242429] border border-white/15 flex items-center justify-center text-[#f4f4f5]">
                <ImagePlus className="w-5 h-5" />
              </div>
              {bgPendingCount > 0 && (
                <span className="pointer-events-none absolute -top-1.5 -right-1.5 min-w-[20px] h-[20px] px-1 rounded-full bg-[#e85d2a] text-white text-[10px] font-mono font-semibold tabular-nums flex items-center justify-center shadow-[0_2px_8px_rgba(232,93,42,0.6)]">
                  {bgPendingCount}
                </span>
              )}
            </div>
            <span className="text-[10px] font-medium text-[#a1a1aa] leading-none">Import</span>
          </button>
        )}

        {/* Center: Mechanical Shutter Button (always stays responsive — non-blocking background queue) */}
        <button
          type="button"
          onClick={handleShutterPress}
          disabled={!ready || Boolean(error)}
          aria-label={
            countdown !== null
              ? 'Cancel timer'
              : captureMode === 'final'
                ? finalAutoEdit
                  ? 'Take photo (auto-balances and saves)'
                  : 'Take photo (auto-saves with preset)'
                : 'Take photo (adds to editor queue)'
          }
          className={`w-[76px] h-[76px] rounded-full border-[3.5px] p-1 flex items-center justify-center active:scale-[0.91] transition-[transform,border-color,opacity] duration-150 ease-[cubic-bezier(0.16,1,0.3,1)] disabled:opacity-35 shrink-0 ${
            captureMode === 'final' ? 'border-[#e85d2a]' : 'border-[#f4f4f5]'
          }`}
        >
          <span
            className={`w-full h-full rounded-full block transition-[transform,background-color,box-shadow] duration-150 ease-[cubic-bezier(0.16,1,0.3,1)] ${
              shutterBlink
                ? 'bg-white/70 scale-[0.90]'
                : countdown !== null
                  ? 'bg-[#e85d2a] scale-[0.92]'
                  : captureMode === 'final'
                    ? 'bg-[#f4f4f5] ring-2 ring-[#e85d2a]/40'
                    : 'bg-[#f4f4f5]'
            }`}
          />
        </button>

        {/* Right: Flip Front / Rear Camera */}
        <button
          type="button"
          onClick={handleFlip}
          disabled={Boolean(error)}
          aria-label="Switch front and rear camera"
          title={`Switch to ${facingMode === 'environment' ? 'front' : 'rear'} camera`}
          className="vf-press w-14 h-14 rounded-full bg-[#18181b] hover:bg-[#242429] border border-white/15 flex items-center justify-center text-[#f4f4f5] disabled:opacity-30 shrink-0"
        >
          <RefreshCw
            className="w-5 h-5 transition-transform duration-300 ease-[cubic-bezier(0.16,1,0.3,1)]"
            style={{ transform: `rotate(${flipSpinCount * 180}deg)` }}
          />
        </button>
      </footer>
    </div>
  );
};
