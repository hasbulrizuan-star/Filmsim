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

    return {
      cameraProfileId,
      exportOptions: { format, quality, resize },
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

const LLM_SETTINGS_KEY = 'filmsim_llm_settings_v1';

export type LlmSourceKind = 'builtin' | 'local-file' | 'downloaded' | 'endpoint';

export interface LlmSettings {
  /** Off by default so zero UI clutter or memory overhead until enabled by user. */
  enabled: boolean;
  activeSource: LlmSourceKind;
  activeModelId: string | null;
  endpointUrl: string;
  endpointModel: string;
  /** Frees/pauses assistant work during heavy RAW/HDR capture on phones. */
  pauseDuringCapture: boolean;
  /** Automatically apply safe, undoable camera/editor actions parsed from prompts. */
  autoApplyActions: boolean;
  voiceEnabled: boolean;
  /** When LLM is enabled, let it power the 1-click Auto Balance button. */
  autoEditEnabled: boolean;
  /** When LLM is enabled, measure scene and set camera EV compensation before taking photos. */
  cameraAutoExposure: boolean;
}

export const DEFAULT_LLM_SETTINGS: LlmSettings = {
  enabled: false,
  activeSource: 'builtin',
  activeModelId: 'builtin-filmsim',
  endpointUrl: 'http://127.0.0.1:11434',
  endpointModel: '',
  pauseDuringCapture: true,
  autoApplyActions: true,
  voiceEnabled: true,
  autoEditEnabled: true,
  cameraAutoExposure: false,
};

const VALID_LLM_SOURCES: LlmSourceKind[] = ['builtin', 'local-file', 'downloaded', 'endpoint'];

export function loadLlmSettings(): LlmSettings {
  if (typeof window === 'undefined') return DEFAULT_LLM_SETTINGS;
  try {
    const raw = window.localStorage.getItem(LLM_SETTINGS_KEY);
    if (!raw) return DEFAULT_LLM_SETTINGS;
    const p = JSON.parse(raw) as Partial<LlmSettings>;
    const activeSource = VALID_LLM_SOURCES.includes(p.activeSource as LlmSourceKind)
      ? (p.activeSource as LlmSourceKind)
      : 'builtin';
    return {
      enabled: Boolean(p.enabled),
      activeSource,
      activeModelId:
        typeof p.activeModelId === 'string' && p.activeModelId.trim()
          ? p.activeModelId.trim()
          : activeSource === 'builtin'
            ? 'builtin-filmsim'
            : null,
      endpointUrl:
        typeof p.endpointUrl === 'string' && p.endpointUrl.trim()
          ? p.endpointUrl.trim()
          : DEFAULT_LLM_SETTINGS.endpointUrl,
      endpointModel:
        typeof p.endpointModel === 'string' ? p.endpointModel.trim() : '',
      pauseDuringCapture:
        typeof p.pauseDuringCapture === 'boolean' ? p.pauseDuringCapture : true,
      autoApplyActions:
        typeof p.autoApplyActions === 'boolean' ? p.autoApplyActions : true,
      voiceEnabled:
        typeof p.voiceEnabled === 'boolean' ? p.voiceEnabled : true,
      autoEditEnabled:
        typeof p.autoEditEnabled === 'boolean' ? p.autoEditEnabled : true,
      cameraAutoExposure: Boolean(p.cameraAutoExposure),
    };
  } catch {
    return DEFAULT_LLM_SETTINGS;
  }
}

export function saveLlmSettings(settings: LlmSettings): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(LLM_SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // Ignore quota / privacy mode errors
  }
}

