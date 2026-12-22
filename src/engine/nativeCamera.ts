export type SensorOpenMode = 'direct' | 'physical' | 'logical' | 'zoom';
export type CaptureFormat = 'jpg' | 'raw' | 'raw+jpg';
export type CameraWbMode =
  | 'auto'
  | 'daylight'
  | 'cloudy'
  | 'shade'
  | 'incandescent'
  | 'fluorescent';

export interface CameraCapabilities {
  isoMin: number;
  isoMax: number;
  expMinNs: number;
  expMaxNs: number;
  minFocusDist: number; // 0 if fixed-focus
  evMin: number;
  evMax: number;
  evStep: number;
  supportsRaw: boolean;
  supportsOis: boolean;
  supportsEis: boolean;
  supportsHdrScene: boolean;
  supportsTonemap: boolean;
  hasFlash: boolean;
}

export interface ManualCameraSettings {
  mode: 'auto' | 'manual';
  iso: number | null; // null = Auto
  exposureTimeNs: number | null; // null = Auto
  focusDistance: number | null; // null = AF, 0 = infinity, max = macro
  wbMode: CameraWbMode;
  evComp: number; // stops, e.g. -2..+2
}

export type BurstCount = 2 | 3 | 5 | 7;
export const BURST_COUNT_OPTIONS: BurstCount[] = [2, 3, 5, 7];

export interface CompPhotoOptions {
  stabilize: boolean;
  antiBlur: boolean;
  denoise: boolean;
  hdr: boolean;
  detail: boolean;
  burstCount: BurstCount;
}

export const DEFAULT_MANUAL_SETTINGS: ManualCameraSettings = {
  mode: 'auto',
  iso: null,
  exposureTimeNs: null,
  focusDistance: null,
  wbMode: 'auto',
  evComp: 0,
};

export const DEFAULT_COMP_OPTIONS: CompPhotoOptions = {
  stabilize: false,
  antiBlur: false,
  denoise: false,
  hdr: false,
  detail: false,
  burstCount: 3,
};

export function hasAnyCompEnabled(comp: CompPhotoOptions): boolean {
  return comp.stabilize || comp.antiBlur || comp.denoise || comp.hdr || comp.detail;
}

export function countCompEnabled(comp: CompPhotoOptions): number {
  return (
    (comp.stabilize ? 1 : 0) +
    (comp.antiBlur ? 1 : 0) +
    (comp.denoise ? 1 : 0) +
    (comp.hdr ? 1 : 0) +
    (comp.detail ? 1 : 0)
  );
}

export interface NativeCameraSensor {
  cameraId: string;
  physicalId: string | null;
  facing: 'environment' | 'user';
  equiv35mm: number;
  focalMm: number;
  hasFlash: boolean;
  minZoom: number;
  maxZoom: number;
  maxMp?: number;
  supportsRaw?: boolean;
  role: 'ultrawide' | 'wide' | 'tele' | 'periscope' | 'front';
  mode?: SensorOpenMode;
  zoomRatio?: number;
  logicalFallbackId?: string;
  logicalMainMm?: number;
  logicalMinZoom?: number;
  logicalMaxZoom?: number;
}

export interface NativeCameraStateEvent {
  state: 'opening' | 'streaming' | 'closed' | 'error';
  cameraId?: string;
  physicalId?: string;
  mode?: string;
  equiv35mm?: number;
  focalMm?: number;
  zoomRatio?: number;
  previewWidth?: number;
  previewHeight?: number;
  jpegWidth?: number;
  jpegHeight?: number;
  error?: string;
  capabilities?: CameraCapabilities;
}

export type FlashMode = 'off' | 'auto' | 'on' | 'torch';

export interface AndroidCameraBridge {
  getCameraSensors?: () => string;
  hasCameraPermission?: () => boolean;
  requestCameraPermission?: () => void;
  openAppSettings?: () => void;
  setTorch?: (cameraId: string, enabled: boolean) => boolean;
  setScreenFlashBrightness?: (active: boolean) => void;
  startNativePreview?: (
    cameraId: string,
    physicalId: string,
    mode: string,
    zoomRatio: number,
    facing: string,
    equiv35mm: number,
    logicalFallbackId: string,
    logicalMainMm: number,
    logicalMinZoom: number,
    logicalMaxZoom: number,
    enableRaw: boolean,
  ) => void;
  stopNativePreview?: () => void;
  setNativeTorch?: (enabled: boolean) => boolean;
  setNativeZoom?: (zoomRatio: number) => number;
  setNativePreviewFilter?: (matrixCsv: string) => void;
  setNativeMirrorFront?: (enabled: boolean) => void;
  setNativeAspectRatio?: (ratio: string) => void;
  setNativePreviewRect?: (normL: number, normT: number, normW: number, normH: number) => void;
  focusNativeAt?: (normX: number, normY: number) => void;
  isSceneDark?: () => boolean;
  applyCameraControls?: (controlsJson: string) => void;
  captureNativeStill?: (flashMode: string, requestId: string) => void;
  captureNativeStillPro?: (
    flashMode: string,
    format: string,
    controlsJson: string,
    requestId: string,
  ) => void;
  getCaptureFilename?: (requestId: string) => string;
  getCaptureMime?: (requestId: string) => string;
  captureNativePhoto?: (
    cameraId: string,
    physicalId: string,
    flashMode: string,
    zoomRatio: number,
    requestId: string,
  ) => void;
  readCaptureChunk?: (requestId: string, offset: number, length: number) => string;
  getCaptureSize?: (requestId: string) => number;
  deleteCaptureFile?: (requestId: string) => void;
}

declare global {
  interface Window {
    __filmsimNativePhotoReady?: (
      requestId: string,
      ok: boolean,
      errorMsg: string,
    ) => void;
    __filmsimNativeCaptureStatus?: (requestId: string, label: string) => void;
    __filmsimPermissionsUpdated?: (cameraGranted: boolean) => void;
    __filmsimNativeCameraState?: (state: NativeCameraStateEvent) => void;
  }
}

export function hasNativeCameraPermission(): boolean | null {
  if (typeof window === 'undefined') return null;
  const fn = window.AndroidFilmSim?.hasCameraPermission;
  if (typeof fn !== 'function') return null;
  try {
    return Boolean(fn.call(window.AndroidFilmSim));
  } catch {
    return null;
  }
}

export function requestNativeCameraPermission(): boolean {
  if (typeof window === 'undefined') return false;
  const fn = window.AndroidFilmSim?.requestCameraPermission;
  if (typeof fn !== 'function') return false;
  try {
    fn.call(window.AndroidFilmSim);
    return true;
  } catch {
    return false;
  }
}

export function openNativeAppSettings(): boolean {
  if (typeof window === 'undefined') return false;
  const fn = window.AndroidFilmSim?.openAppSettings;
  if (typeof fn !== 'function') return false;
  try {
    fn.call(window.AndroidFilmSim);
    return true;
  } catch {
    return false;
  }
}

export function hasNativeCameraBridge(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.AndroidFilmSim?.getCameraSensors === 'function'
  );
}

export function hasNativeLivePreviewBridge(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.AndroidFilmSim?.startNativePreview === 'function' &&
    typeof window.AndroidFilmSim?.captureNativeStill === 'function'
  );
}

export function hasNativeProBridge(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.AndroidFilmSim?.applyCameraControls === 'function' &&
    typeof window.AndroidFilmSim?.captureNativeStillPro === 'function'
  );
}

export function getNativeCameraSensors(): NativeCameraSensor[] {
  if (!hasNativeCameraBridge()) return [];
  try {
    const raw = window.AndroidFilmSim?.getCameraSensors?.() ?? '[]';
    const parsed = JSON.parse(raw) as NativeCameraSensor[];
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((s) => s && typeof s.cameraId === 'string' && typeof s.equiv35mm === 'number')
      .sort((a, b) => a.equiv35mm - b.equiv35mm);
  } catch {
    return [];
  }
}

export function startNativeCameraPreview(
  sensor: NativeCameraSensor,
  enableRaw = false,
): boolean {
  const bridge = window.AndroidFilmSim;
  if (!bridge?.startNativePreview) return false;
  try {
    bridge.startNativePreview(
      sensor.cameraId,
      sensor.physicalId ?? '',
      sensor.mode ?? (sensor.physicalId ? 'physical' : 'direct'),
      sensor.zoomRatio ?? 1,
      sensor.facing,
      sensor.equiv35mm,
      sensor.logicalFallbackId ?? sensor.cameraId,
      sensor.logicalMainMm ?? 24,
      sensor.logicalMinZoom ?? sensor.minZoom ?? 1,
      sensor.logicalMaxZoom ?? sensor.maxZoom ?? 1,
      Boolean(enableRaw && sensor.supportsRaw),
    );
    return true;
  } catch {
    return false;
  }
}

export function stopNativeCameraPreview(): void {
  try {
    window.AndroidFilmSim?.stopNativePreview?.();
  } catch {
    // Ignore on web browsers
  }
}

export function setNativeMirrorFront(enabled: boolean): void {
  try {
    window.AndroidFilmSim?.setNativeMirrorFront?.(Boolean(enabled));
  } catch {
    // Ignore on older bridges / web browsers
  }
}

export function setNativeAspectRatio(ratio: string): void {
  try {
    window.AndroidFilmSim?.setNativeAspectRatio?.(ratio || 'full');
  } catch {
    // Ignore on older bridges / web browsers
  }
}

export function setNativePreviewRect(
  normL: number,
  normT: number,
  normW: number,
  normH: number,
): void {
  try {
    window.AndroidFilmSim?.setNativePreviewRect?.(normL, normT, normW, normH);
  } catch {
    // Ignore on older bridges / web browsers
  }
}

export function applyNativeControls(
  settings: ManualCameraSettings,
  comp: CompPhotoOptions,
  mirrorFrontCamera?: boolean,
  aspectRatio?: string,
): void {
  try {
    const payload: Record<string, unknown> = { settings, comp };
    if (typeof mirrorFrontCamera === 'boolean') payload.mirrorSelfie = mirrorFrontCamera;
    if (typeof aspectRatio === 'string' && aspectRatio) payload.aspectRatio = aspectRatio;
    window.AndroidFilmSim?.applyCameraControls?.(JSON.stringify(payload));
  } catch {
    // Ignore on older bridges / web browsers
  }
}

export function setNativePreviewTorch(enabled: boolean): boolean {
  try {
    if (typeof window.AndroidFilmSim?.setNativeTorch === 'function') {
      return Boolean(window.AndroidFilmSim.setNativeTorch(enabled));
    }
    return false;
  } catch {
    return false;
  }
}

export function setNativePreviewZoom(zoomRatio: number): number | null {
  try {
    if (typeof window.AndroidFilmSim?.setNativeZoom === 'function') {
      const val = window.AndroidFilmSim.setNativeZoom(zoomRatio);
      return typeof val === 'number' && Number.isFinite(val) ? val : zoomRatio;
    }
    return null;
  } catch {
    return null;
  }
}

export function hasNativePreviewFilterBridge(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.AndroidFilmSim?.setNativePreviewFilter === 'function'
  );
}

/**
 * Applies a 4x5 Android ColorMatrix (20 floats, offsets in 0..255) directly to
 * the live Camera2 TextureView hardware layer. Pass null/empty to clear.
 */
export function setNativePreviewFilter(matrix: number[] | null): void {
  try {
    if (typeof window.AndroidFilmSim?.setNativePreviewFilter !== 'function') return;
    if (!matrix || matrix.length !== 20) {
      window.AndroidFilmSim.setNativePreviewFilter('');
      return;
    }
    window.AndroidFilmSim.setNativePreviewFilter(matrix.map((n) => n.toFixed(4)).join(','));
  } catch {
    // Ignore on older bridges / web browsers
  }
}

export function focusNativePreviewAt(normX: number, normY: number): void {
  try {
    window.AndroidFilmSim?.focusNativeAt?.(normX, normY);
  } catch {
    // Ignore on web browsers
  }
}

export function isNativeSceneDark(): boolean {
  try {
    return Boolean(window.AndroidFilmSim?.isSceneDark?.());
  } catch {
    return false;
  }
}

export function setNativeTorch(cameraId: string, enabled: boolean): boolean {
  try {
    return Boolean(window.AndroidFilmSim?.setTorch?.(cameraId, enabled));
  } catch {
    return false;
  }
}

export function setNativeScreenFlashBrightness(active: boolean): void {
  try {
    window.AndroidFilmSim?.setScreenFlashBrightness?.(active);
  } catch {
    // Ignore on web browsers
  }
}

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

async function readCapturedFile(requestId: string, mmLabel: string): Promise<File> {
  const bridge = window.AndroidFilmSim;
  if (!bridge?.getCaptureSize || !bridge.readCaptureChunk) {
    throw new Error('Native capture reader unavailable');
  }
  try {
    const totalSize = bridge.getCaptureSize(requestId);
    if (!totalSize || totalSize <= 0) {
      throw new Error('Captured photo is empty');
    }

    const chunkLen = 384 * 1024;
    const merged = new Uint8Array(totalSize);
    let offset = 0;
    while (offset < totalSize) {
      const b64 = bridge.readCaptureChunk(
        requestId,
        offset,
        Math.min(chunkLen, totalSize - offset),
      );
      if (!b64) break;
      const bytes = base64ToBytes(b64);
      merged.set(bytes, offset);
      offset += bytes.length;
    }

    const customName = bridge.getCaptureFilename?.(requestId) || '';
    const customMime = bridge.getCaptureMime?.(requestId) || '';
    const isDng =
      customMime.toLowerCase().includes('dng') ||
      customName.toLowerCase().endsWith('.dng');
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const safeMm = mmLabel.replace(/\s+/g, '');
    const fileName = customName || `IMG_${stamp}_${safeMm}.${isDng ? 'dng' : 'jpg'}`;
    const mime = customMime || (isDng ? 'image/x-adobe-dng' : 'image/jpeg');
    const blob = new Blob([merged.subarray(0, offset)], { type: mime });
    return new File([blob], fileName, { type: mime });
  } finally {
    try {
      bridge.deleteCaptureFile?.(requestId);
    } catch {
      // Ignore cleanup errors
    }
  }
}

/**
 * Captures a full-resolution JPEG or DNG RAW directly from the active native Camera2 session,
 * with optional manual controls, highlight/shadow ISP curve, and computational photography bursts.
 */
export async function captureNativeLiveStill(
  flashMode: 'off' | 'auto' | 'on',
  mmLabel: string,
  format: CaptureFormat = 'jpg',
  settings: ManualCameraSettings = DEFAULT_MANUAL_SETTINGS,
  comp: CompPhotoOptions = DEFAULT_COMP_OPTIONS,
  onStatus?: (label: string) => void,
  mirrorFrontCamera?: boolean,
  aspectRatio?: string,
): Promise<File> {
  const bridge = window.AndroidFilmSim;
  if (!bridge?.captureNativeStill && !bridge?.captureNativeStillPro) {
    throw new Error('Native Camera2 still capture unavailable');
  }
  const requestId = `still-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

  const needsLongTimeout = comp.hdr || comp.denoise || comp.antiBlur || format !== 'jpg';
  const timeoutMs = needsLongTimeout ? 35000 : 15000;

  await new Promise<void>((resolve, reject) => {
    const timer = window.setTimeout(() => {
      reject(new Error('Camera capture timed out'));
    }, timeoutMs);

    window.__filmsimNativeCaptureStatus = (id: string, label: string) => {
      if (id === requestId && onStatus) onStatus(label);
    };

    window.__filmsimNativePhotoReady = (id: string, ok: boolean, errorMsg: string) => {
      if (id !== requestId) return;
      window.clearTimeout(timer);
      if (window.__filmsimNativeCaptureStatus) {
        delete window.__filmsimNativeCaptureStatus;
      }
      if (ok) resolve();
      else reject(new Error(errorMsg || 'Native camera capture failed'));
    };

    try {
      if (typeof bridge.captureNativeStillPro === 'function') {
        const payload: Record<string, unknown> = { settings, comp };
        if (typeof mirrorFrontCamera === 'boolean') payload.mirrorSelfie = mirrorFrontCamera;
        if (typeof aspectRatio === 'string' && aspectRatio) payload.aspectRatio = aspectRatio;
        bridge.captureNativeStillPro(
          flashMode,
          format,
          JSON.stringify(payload),
          requestId,
        );
      } else {
        bridge.captureNativeStill?.(flashMode, requestId);
      }
    } catch (err) {
      window.clearTimeout(timer);
      reject(err instanceof Error ? err : new Error('Failed to trigger native capture'));
    }
  });

  return readCapturedFile(requestId, mmLabel);
}

/**
 * Legacy single-shot native capture (used only if live TextureView preview bridge is unavailable).
 */
export async function captureNativeSensorPhoto(
  sensor: NativeCameraSensor,
  flashMode: 'off' | 'auto' | 'on',
  zoomRatio = 1,
  mmLabel = `${sensor.equiv35mm}mm`,
): Promise<File> {
  const bridge = window.AndroidFilmSim;
  if (!bridge?.captureNativePhoto || !bridge.getCaptureSize || !bridge.readCaptureChunk) {
    throw new Error('Native Camera2 capture unavailable');
  }

  const requestId = `cap-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

  await new Promise<void>((resolve, reject) => {
    const timer = window.setTimeout(() => {
      reject(new Error('Camera capture timed out'));
    }, 15000);

    window.__filmsimNativePhotoReady = (id: string, ok: boolean, errorMsg: string) => {
      if (id !== requestId) return;
      window.clearTimeout(timer);
      if (ok) resolve();
      else reject(new Error(errorMsg || 'Native camera capture failed'));
    };

    try {
      bridge.captureNativePhoto?.(
        sensor.cameraId,
        sensor.physicalId ?? '',
        flashMode,
        zoomRatio,
        requestId,
      );
    } catch (err) {
      window.clearTimeout(timer);
      reject(err instanceof Error ? err : new Error('Failed to start native capture'));
    }
  });

  return readCapturedFile(requestId, mmLabel);
}
