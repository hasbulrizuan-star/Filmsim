export interface NativeCameraSensor {
  cameraId: string;
  physicalId: string | null;
  facing: 'environment' | 'user';
  equiv35mm: number;
  focalMm: number;
  hasFlash: boolean;
  minZoom: number;
  maxZoom: number;
  role: 'ultrawide' | 'wide' | 'tele' | 'periscope' | 'front';
}

export type FlashMode = 'off' | 'auto' | 'on' | 'torch';

export interface AndroidCameraBridge {
  getCameraSensors?: () => string;
  hasCameraPermission?: () => boolean;
  requestCameraPermission?: () => void;
  openAppSettings?: () => void;
  setTorch?: (cameraId: string, enabled: boolean) => boolean;
  setScreenFlashBrightness?: (active: boolean) => void;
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
    __filmsimPermissionsUpdated?: (cameraGranted: boolean) => void;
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

/**
 * Triggers full-resolution native Android Camera2 capture on a specific physical sensor
 * (including ultrawide & telephoto cameras hidden from WebView getUserMedia).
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

  try {
    const totalSize = bridge.getCaptureSize(requestId);
    if (!totalSize || totalSize <= 0) {
      throw new Error('Captured photo is empty');
    }

    const chunkLen = 384 * 1024;
    const merged = new Uint8Array(totalSize);
    let offset = 0;
    while (offset < totalSize) {
      const b64 = bridge.readCaptureChunk(requestId, offset, Math.min(chunkLen, totalSize - offset));
      if (!b64) break;
      const bytes = base64ToBytes(b64);
      merged.set(bytes, offset);
      offset += bytes.length;
    }

    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const safeMm = mmLabel.replace(/\s+/g, '');
    const blob = new Blob([merged.subarray(0, offset)], { type: 'image/jpeg' });
    return new File([blob], `IMG_${stamp}_${safeMm}.jpg`, { type: 'image/jpeg' });
  } finally {
    try {
      bridge.deleteCaptureFile?.(requestId);
    } catch {
      // Ignore cleanup errors
    }
  }
}
