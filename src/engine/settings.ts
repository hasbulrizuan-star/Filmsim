import {
  BurstCount,
  CaptureFormat,
  CompPhotoOptions,
  DEFAULT_COMP_OPTIONS,
  DEFAULT_MANUAL_SETTINGS,
  FlashMode,
  ManualCameraSettings,
} from './nativeCamera';
import { FILM_PROFILES } from './profiles';
import { ExportOptions, FilmProfileId } from './types';

const CAMERA_SETTINGS_KEY = 'filmsim_camera_settings_v1';
const APP_SETTINGS_KEY = 'filmsim_app_settings_v1';

const VALID_FLASH: FlashMode[] = ['off', 'auto', 'on', 'torch'];
const VALID_FORMAT: CaptureFormat[] = ['jpg', 'raw', 'raw+jpg'];
const VALID_GRID = ['off', 'thirds', 'golden'] as const;
const VALID_TIMER = [0, 3, 10] as const;
const VALID_BURST: BurstCount[] = [2, 3, 5, 7];
const VALID_WB = ['auto', 'daylight', 'cloudy', 'shade', 'incandescent', 'fluorescent'] as const;
const VALID_PROFILES = new Set<string>(FILM_PROFILES.map((p) => p.id));

const VALID_ASPECT_RATIOS = ['full', '4:3', '3:2', '16:9', '1:1'] as const;
export type CameraAspectRatio = (typeof VALID_ASPECT_RATIOS)[number];
export const CAMERA_ASPECT_RATIO_OPTIONS: { id: CameraAspectRatio; label: string }[] = [
  { id: 'full', label: 'Full' },
  { id: '4:3', label: '4:3' },
  { id: '3:2', label: '3:2' },
  { id: '16:9', label: '16:9' },
  { id: '1:1', label: '1:1' },
];

export type SavedGridMode = (typeof VALID_GRID)[number];
export type SavedTimerMode = (typeof VALID_TIMER)[number];
export type CameraCaptureMode = 'queue' | 'final';

export interface PersistedCameraSettings {
  flashMode: FlashMode;
  gridMode: SavedGridMode;
  timerMode: SavedTimerMode;
  captureFormat: CaptureFormat;
  aspectRatio: CameraAspectRatio;
  captureMode: CameraCaptureMode;
  finalPresetId: string | null;
  finalAutoEdit: boolean;
  finalOutputDir: string | null;
  manualSettings: ManualCameraSettings;
  compOptions: CompPhotoOptions;
  mirrorFrontCamera: boolean;
  portraitMode: boolean;
  maxResMode: boolean;
  /** When true (Android RAW-capable lenses), capture RAW_SENSOR in RAM and output clean JPEG. */
  rawPipelineForJpeg: boolean;
  preferredGalleryPackage: string | null;
}

export interface PersistedAppSettings {
  cameraProfileId: FilmProfileId;
  exportOptions: ExportOptions;
  showHistogram: boolean;
  showClipping: boolean;
}

export const DEFAULT_CAMERA_SETTINGS: PersistedCameraSettings = {
  flashMode: 'off',
  gridMode: 'thirds',
  timerMode: 0,
  captureFormat: 'jpg',
  aspectRatio: 'full',
  captureMode: 'queue',
  finalPresetId: null,
  finalAutoEdit: false,
  finalOutputDir: null,
  manualSettings: { ...DEFAULT_MANUAL_SETTINGS },
  compOptions: { ...DEFAULT_COMP_OPTIONS },
  mirrorFrontCamera: true,
  portraitMode: false,
  maxResMode: false,
  rawPipelineForJpeg: false,
  preferredGalleryPackage: null,
};

export const DEFAULT_APP_SETTINGS: PersistedAppSettings = {
  cameraProfileId: 'natural',
  exportOptions: {
    format: 'image/jpeg',
    quality: 94,
    resize: 'original',
    rawMode: 'full',
    threads: 'auto',
  },
  showHistogram: false,
  showClipping: false,
};

export function loadCameraSettings(): PersistedCameraSettings {
  if (typeof window === 'undefined') return DEFAULT_CAMERA_SETTINGS;
  try {
    const raw = window.localStorage.getItem(CAMERA_SETTINGS_KEY);
    if (!raw) return DEFAULT_CAMERA_SETTINGS;
    const p = JSON.parse(raw) as Partial<PersistedCameraSettings>;
    const flashMode = VALID_FLASH.includes(p.flashMode as FlashMode)
      ? (p.flashMode as FlashMode)
      : 'off';
    const gridMode = VALID_GRID.includes(p.gridMode as SavedGridMode)
      ? (p.gridMode as SavedGridMode)
      : 'thirds';
    const timerMode = VALID_TIMER.includes(p.timerMode as SavedTimerMode)
      ? (p.timerMode as SavedTimerMode)
      : 0;
    const captureFormat = VALID_FORMAT.includes(p.captureFormat as CaptureFormat)
      ? (p.captureFormat as CaptureFormat)
      : 'jpg';
    const aspectRatio: CameraAspectRatio = VALID_ASPECT_RATIOS.includes(
      p.aspectRatio as CameraAspectRatio,
    )
      ? (p.aspectRatio as CameraAspectRatio)
      : 'full';
    const captureMode: CameraCaptureMode = p.captureMode === 'final' ? 'final' : 'queue';
    const finalPresetId =
      typeof p.finalPresetId === 'string' && p.finalPresetId.trim() ? p.finalPresetId : null;
    const finalOutputDir =
      typeof p.finalOutputDir === 'string' && p.finalOutputDir.trim() ? p.finalOutputDir : null;

    const ms = p.manualSettings;
    const iso = typeof ms?.iso === 'number' && Number.isFinite(ms.iso) && ms.iso > 0 ? ms.iso : null;
    const exposureTimeNs =
      typeof ms?.exposureTimeNs === 'number' &&
      Number.isFinite(ms.exposureTimeNs) &&
      ms.exposureTimeNs > 0
        ? ms.exposureTimeNs
        : null;
    const focusDistance =
      typeof ms?.focusDistance === 'number' &&
      Number.isFinite(ms.focusDistance) &&
      ms.focusDistance >= 0
        ? ms.focusDistance
        : null;
    const wbMode = VALID_WB.includes(ms?.wbMode as (typeof VALID_WB)[number])
      ? (ms!.wbMode as ManualCameraSettings['wbMode'])
      : 'auto';
    const evComp =
      typeof ms?.evComp === 'number' && Number.isFinite(ms.evComp)
        ? Math.max(-2, Math.min(2, ms.evComp))
        : 0;
    const mode = ms?.mode === 'manual' && (iso !== null || exposureTimeNs !== null) ? 'manual' : 'auto';

    const co = p.compOptions;
    const burstCount = VALID_BURST.includes(co?.burstCount as BurstCount)
      ? (co!.burstCount as BurstCount)
      : DEFAULT_COMP_OPTIONS.burstCount;
    const hdrCount = VALID_BURST.includes(co?.hdrCount as BurstCount)
      ? (co!.hdrCount as BurstCount)
      : burstCount;
    const denoiseCount = VALID_BURST.includes(co?.denoiseCount as BurstCount)
      ? (co!.denoiseCount as BurstCount)
      : burstCount;
    const antiBlurCount = VALID_BURST.includes(co?.antiBlurCount as BurstCount)
      ? (co!.antiBlurCount as BurstCount)
      : burstCount;

    return {
      flashMode,
      gridMode,
      timerMode,
      captureFormat,
      aspectRatio,
      captureMode,
      finalPresetId,
      finalAutoEdit: Boolean(p.finalAutoEdit),
      finalOutputDir,
      manualSettings: {
        mode,
        iso,
        exposureTimeNs,
        focusDistance,
        wbMode,
        evComp,
      },
      compOptions: {
        stabilize: Boolean(co?.stabilize),
        antiBlur: Boolean(co?.antiBlur),
        denoise: Boolean(co?.denoise),
        hdr: Boolean(co?.hdr),
        detail: Boolean(co?.detail),
        burstCount,
        hdrCount,
        denoiseCount,
        antiBlurCount,
      },
      mirrorFrontCamera:
        typeof p.mirrorFrontCamera === 'boolean' ? p.mirrorFrontCamera : true,
      portraitMode: Boolean(p.portraitMode),
      maxResMode: Boolean(p.maxResMode),
      rawPipelineForJpeg: Boolean(p.rawPipelineForJpeg),
      preferredGalleryPackage:
        typeof p.preferredGalleryPackage === 'string' && p.preferredGalleryPackage.trim()
          ? p.preferredGalleryPackage.trim()
          : null,
    };
  } catch {
    return DEFAULT_CAMERA_SETTINGS;
  }
}

export function saveCameraSettings(settings: PersistedCameraSettings): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(CAMERA_SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // Ignore quota / privacy mode errors
  }
}

export function loadAppSettings(): PersistedAppSettings {
  if (typeof window === 'undefined') return DEFAULT_APP_SETTINGS;
  try {
    const raw = window.localStorage.getItem(APP_SETTINGS_KEY);
    if (!raw) return DEFAULT_APP_SETTINGS;
    const p = JSON.parse(raw) as Partial<PersistedAppSettings>;
    const cameraProfileId =
      typeof p.cameraProfileId === 'string' && VALID_PROFILES.has(p.cameraProfileId)
        ? (p.cameraProfileId as FilmProfileId)
        : 'natural';
    const ex = p.exportOptions;
    const format =
      ex?.format === 'image/png' || ex?.format === 'image/jpeg' ? ex.format : 'image/jpeg';
    const quality =
      typeof ex?.quality === 'number' && Number.isFinite(ex.quality)
        ? Math.max(50, Math.min(100, Math.round(ex.quality)))
        : 94;
    const resize =
      ex?.resize === 'original' ||
      ex?.resize === '4096' ||
      ex?.resize === '2048' ||
      ex?.resize === '1080'
        ? ex.resize
        : 'original';

    const rawMode = ex?.rawMode === 'preview' ? 'preview' : 'full';
    const threads =
      ex?.threads === 1 || ex?.threads === 2 || ex?.threads === 4 ? ex.threads : 'auto';

    return {
      cameraProfileId,
      exportOptions: {
        format,
        quality,
        resize,
        rawMode,
        threads,
      },
      showHistogram: Boolean(p.showHistogram),
      showClipping: Boolean(p.showClipping),
    };
  } catch {
    return DEFAULT_APP_SETTINGS;
  }
}

export function saveAppSettings(settings: PersistedAppSettings): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(APP_SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // Ignore quota / privacy mode errors
  }
}
