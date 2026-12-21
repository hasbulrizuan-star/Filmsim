import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  Film,
  Flashlight,
  Grid3X3,
  ImagePlus,
  RefreshCw,
  SlidersHorizontal,
  Timer,
  Upload,
  Zap,
  ZapOff,
} from 'lucide-react';
import {
  captureNativeLiveStill,
  captureNativeSensorPhoto,
  FlashMode,
  focusNativePreviewAt,
  getNativeCameraSensors,
  hasNativeCameraBridge,
  hasNativeCameraPermission,
  hasNativeLivePreviewBridge,
  isNativeSceneDark,
  NativeCameraSensor,
  NativeCameraStateEvent,
  openNativeAppSettings,
  requestNativeCameraPermission,
  setNativePreviewTorch,
  setNativeScreenFlashBrightness,
  setNativeTorch,
  startNativeCameraPreview,
  stopNativeCameraPreview,
} from '../engine/nativeCamera';
import { FILM_PROFILES } from '../engine/profiles';
import { FilmProfileId, PhotoItem } from '../engine/types';

interface CameraViewfinderProps {
  active: boolean;
  photos: PhotoItem[];
  selectedProfileId: FilmProfileId;
  onSelectProfile: (id: FilmProfileId) => void;
  onCapture: (file: File, profileId: FilmProfileId) => void;
  onOpenGallery: () => void;
  onOpenEditor: () => void;
  onLoadSamples: () => void;
  onToast: (text: string, tone?: 'info' | 'success' | 'warning' | 'error') => void;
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

const BASE_REAR_MM = 24;
const BASE_FRONT_MM = 24;
const FALLBACK_REAR_ORDER_MM = [24, 13, 70, 120, 48, 240];
const FALLBACK_FRONT_ORDER_MM = [24, 18, 32];

const LIVE_PROFILE_FILTERS: Record<FilmProfileId, string> = {
  natural: 'none',
  'classic-chrome': 'contrast(1.06) saturate(0.82) sepia(0.08)',
  'velvia-50': 'contrast(1.14) saturate(1.32)',
  'portra-400': 'contrast(1.02) saturate(0.96) sepia(0.10) brightness(1.03)',
  'gold-200': 'contrast(1.05) saturate(1.12) sepia(0.18)',
  'cinestill-800t': 'contrast(1.08) saturate(1.10) hue-rotate(-8deg)',
  'acros-100': 'grayscale(1) contrast(1.18)',
  'trix-400': 'grayscale(1) contrast(1.26) brightness(0.98)',
  'nostalgic-neg': 'contrast(1.04) saturate(0.92) sepia(0.22) brightness(1.02)',
};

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
  onCapture,
  onOpenGallery,
  onOpenEditor,
  onLoadSamples,
  onToast,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const activeTrackRef = useRef<MediaStreamTrack | null>(null);
  const fallbackInputRef = useRef<HTMLInputElement | null>(null);
  const timerRef = useRef<number | null>(null);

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

  const [ready, setReady] = useState(false);
  const [switchingLabel, setSwitchingLabel] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [needsPermission, setNeedsPermission] = useState(false);
  const [useNativeLive, setUseNativeLive] = useState(false);
  const [activeNativeInfo, setActiveNativeInfo] = useState<NativeCameraStateEvent | null>(null);
  const attemptIdRef = useRef(0);
  const nativeTimeoutRef = useRef<number | null>(null);

  const [flashMode, setFlashMode] = useState<FlashMode>('off');
  const [screenFlashBurst, setScreenFlashBurst] = useState(false);
  const [shutterBlink, setShutterBlink] = useState(false);
  const [isCapturing, setIsCapturing] = useState(false);

  const [gridMode, setGridMode] = useState<GridMode>('thirds');
  const [timerMode, setTimerMode] = useState<TimerMode>(0);
  const [countdown, setCountdown] = useState<number | null>(null);
  const [showFilmTray, setShowFilmTray] = useState(false);
  const [focusRing, setFocusRing] = useState<{ x: number; y: number; key: number } | null>(null);
  const [activeDeviceId, setActiveDeviceId] = useState<string>('');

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
    (sensor: NativeCameraSensor) => {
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

      const started = startNativeCameraPreview(sensor);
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
            width: { ideal: 1920 },
            height: { ideal: 1440 },
          },
          audio: false,
        });
      }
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

    // 1. Native Android Camera2 physical sensor (REAL live ultrawide / main / tele / periscope feed!)
    if (lens.nativeSensor) {
      const sensor = lens.nativeSensor;
      if (hasNativeLivePreviewBridge() && useNativeLive) {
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
          return;
        } catch {
          // Fall through to framing hint
        }
      }

      // Preview crop indicator for tele when WebView cannot switch physical sensor;
      // real full-res physical sensor opens automatically on Shutter tap!
      if (desiredRatio > 1.15) {
        setPreviewCropScale(Math.min(3.5, desiredRatio));
      } else {
        setPreviewCropScale(1);
      }
      return;
    }

    // 2. WebView hardware zoom stop
    if (typeof lens.zoomTarget === 'number' && activeTrackRef.current) {
      setSelectedNativeSensor(null);
      setPreviewCropScale(1);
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
    await startCamera(lens.facing, lens.deviceId, lens.mmLabel);
  };

  const handleFlip = () => {
    setZoomOptions([]);
    setSelectedNativeSensor(null);
    setPreviewCropScale(1);
    if (facingMode === 'environment' && flashMode === 'torch') {
      setFlashMode('off');
    }
    setFacingMode((prev) => (prev === 'environment' ? 'user' : 'environment'));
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
    setFlashMode(next);
  };

  const cycleGrid = () => {
    setGridMode((prev) => (prev === 'off' ? 'thirds' : prev === 'thirds' ? 'golden' : 'off'));
  };

  const cycleTimer = () => {
    setTimerMode((prev) => (prev === 0 ? 3 : prev === 3 ? 10 : 0));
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

  const handleTapFocus = async (e: React.PointerEvent<HTMLDivElement>) => {
    if (!ready || error) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    setFocusRing({ x, y, key: Date.now() });
    window.setTimeout(() => setFocusRing((cur) => (cur && Date.now() - cur.key >= 900 ? null : cur)), 950);

    if (useNativeLive && hasNativeLivePreviewBridge()) {
      focusNativePreviewAt(x / Math.max(1, rect.width), y / Math.max(1, rect.height));
      return;
    }

    const track = activeTrackRef.current;
    if (track && typeof track.applyConstraints === 'function') {
      try {
        await track.applyConstraints({
          advanced: [{
            focusMode: 'single-shot',
            pointsOfInterest: [{ x: x / rect.width, y: y / rect.height }],
          } as unknown as MediaTrackConstraintSet],
        });
      } catch {
        // Unsupported on some browsers/WebViews
      }
    }
  };

  const executeCapture = useCallback(async () => {
    if (isCapturing || !ready || error) return;
    setIsCapturing(true);

    try {
      const isDark = useNativeLive ? isNativeSceneDark() : measureIsDark();
      const shouldFireFlash =
        flashMode === 'on' || (flashMode === 'auto' && isDark);

      // Case 0: Real native Camera2 live preview still capture (instant, full sensor resolution, true lens!)
      if (useNativeLive && hasNativeLivePreviewBridge()) {
        let usedScreenFlash = false;
        if (facingMode === 'user' && shouldFireFlash) {
          usedScreenFlash = true;
          setNativeScreenFlashBrightness(true);
          setScreenFlashBurst(true);
          await new Promise((r) => setTimeout(r, 220));
        }

        setShutterBlink(true);
        window.setTimeout(() => setShutterBlink(false), 140);

        try {
          const nativeFlash: 'off' | 'auto' | 'on' =
            facingMode === 'user' || flashMode === 'torch'
              ? 'off'
              : flashMode === 'on'
                ? 'on'
                : flashMode === 'auto'
                  ? 'auto'
                  : 'off';
          const file = await captureNativeLiveStill(nativeFlash, activeMmLabel);
          onCapture(file, selectedProfileId);
          onToast(`Captured ${activeMmLabel}`, 'success');
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Capture failed';
          onToast(msg, 'error');
        } finally {
          if (usedScreenFlash) {
            window.setTimeout(() => {
              setScreenFlashBurst(false);
              setNativeScreenFlashBrightness(false);
            }, 120);
          }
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
        setShutterBlink(true);
        window.setTimeout(() => setShutterBlink(false), 160);
        // Release WebView camera briefly so Camera2 can open the exact physical lens!
        await disableTorch();
        stopStream();
        try {
          const nativeFlash =
            flashMode === 'torch' ? 'off' : flashMode === 'on' ? 'on' : flashMode === 'auto' ? 'auto' : 'off';
          const file = await captureNativeSensorPhoto(
            selectedNativeSensor,
            nativeFlash,
            1,
            activeMmLabel,
          );
          onCapture(file, selectedProfileId);
          onToast(`Captured ${activeMmLabel}`, 'success');
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Native lens capture failed';
          onToast(`${msg} — retrying standard capture`, 'warning');
        } finally {
          await new Promise((r) => setTimeout(r, 180));
          await startCamera(facingMode, undefined, activeMmLabel);
        }
        return;
      }

      // Case B: Front camera Screen Flash burst (works on BOTH Android APK and Web!)
      let usedScreenFlash = false;
      if (facingMode === 'user' && shouldFireFlash) {
        usedScreenFlash = true;
        setNativeScreenFlashBrightness(true);
        setScreenFlashBurst(true);
        await new Promise((r) => setTimeout(r, 240));
      } else if (facingMode === 'environment' && shouldFireFlash) {
        // Brief rear torch pulse for WebView frame capture
        const lit = await enableTorch(selectedNativeSensor?.cameraId);
        if (lit) {
          await new Promise((r) => setTimeout(r, 220));
        }
      }

      const video = videoRef.current;
      if (!video || video.videoWidth === 0) return;

      setShutterBlink(true);
      window.setTimeout(() => setShutterBlink(false), 140);

      const vw = video.videoWidth;
      const vh = video.videoHeight;
      const cropW = Math.round(vw / previewCropScale);
      const cropH = Math.round(vh / previewCropScale);
      const sx = Math.round((vw - cropW) / 2);
      const sy = Math.round((vh - cropH) / 2);

      const canvas = document.createElement('canvas');
      canvas.width = cropW;
      canvas.height = cropH;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      if (facingMode === 'user') {
        ctx.translate(cropW, 0);
        ctx.scale(-1, 1);
      }
      ctx.drawImage(video, sx, sy, cropW, cropH, 0, 0, cropW, cropH);

      await new Promise<void>((resolve) => {
        canvas.toBlob(
          (blob) => {
            canvas.width = 0;
            canvas.height = 0;
            if (blob) {
              const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
              const safeMm = activeMmLabel.replace(/\s+/g, '');
              const file = new File([blob], `IMG_${stamp}_${safeMm}.jpg`, { type: 'image/jpeg' });
              onCapture(file, selectedProfileId);
              onToast(`Captured ${activeMmLabel}`, 'success');
            }
            resolve();
          },
          'image/jpeg',
          0.95,
        );
      });

      if (usedScreenFlash) {
        window.setTimeout(() => {
          setScreenFlashBurst(false);
          setNativeScreenFlashBrightness(false);
        }, 120);
      } else if (flashMode !== 'torch') {
        await disableTorch();
      }
    } finally {
      setIsCapturing(false);
    }
  }, [
    isCapturing,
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
    disableTorch,
    enableTorch,
    stopStream,
    startCamera,
    onCapture,
    onToast,
  ]);

  const handleShutterPress = () => {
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
  };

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

  const activeModeLabel =
    useNativeLive && activeNativeInfo?.state === 'streaming'
      ? activeNativeInfo.mode === 'zoom'
        ? `${activeMmLabel} · HAL`
        : activeMmLabel
      : activeMmLabel;

  return (
    <div
      className={`h-[100dvh] w-full flex flex-col relative overflow-hidden select-none ${
        useNativeLive ? 'bg-transparent' : 'bg-[#050506]'
      }`}
    >
      {/* Top Camera HUD Bar */}
      <header className="relative z-30 shrink-0 pt-safe px-3 sm:px-5 h-14 flex items-center justify-between gap-2 bg-gradient-to-b from-black/80 via-black/45 to-transparent">
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={cycleFlash}
            aria-label={`Flash mode: ${flashLabel}`}
            title={`Flash: ${flashLabel}`}
            className={`min-h-[44px] px-2.5 rounded-xl flex items-center gap-1.5 text-xs font-medium transition-colors ${
              flashMode !== 'off'
                ? 'text-[#f6b73c] bg-white/[0.12]'
                : 'text-[#e4e4e7] hover:bg-white/[0.08]'
            }`}
          >
            {flashIcon}
            <span className="hidden sm:inline">{flashLabel}</span>
          </button>

          <button
            type="button"
            onClick={cycleTimer}
            aria-label={`Timer: ${timerMode === 0 ? 'Off' : `${timerMode} seconds`}`}
            title="Self timer"
            className={`min-h-[44px] px-2.5 rounded-xl flex items-center gap-1 text-xs font-medium tabular-nums transition-colors ${
              timerMode > 0
                ? 'text-[#e85d2a] bg-white/[0.12]'
                : 'text-[#e4e4e7] hover:bg-white/[0.08]'
            }`}
          >
            <Timer className="w-[18px] h-[18px]" />
            {timerMode > 0 && <span>{timerMode}s</span>}
          </button>

          <button
            type="button"
            onClick={cycleGrid}
            aria-label={`Grid: ${gridMode}`}
            title="Composition grid"
            className={`min-h-[44px] min-w-[44px] rounded-xl flex items-center justify-center transition-colors ${
              gridMode !== 'off'
                ? 'text-[#e85d2a] bg-white/[0.12]'
                : 'text-[#e4e4e7] hover:bg-white/[0.08]'
            }`}
          >
            <Grid3X3 className="w-[18px] h-[18px]" />
          </button>
        </div>

        <span className="font-mono text-xs text-white/90 tabular-nums tracking-tight whitespace-nowrap">
          {activeModeLabel}
        </span>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setShowFilmTray((v) => !v)}
            aria-pressed={showFilmTray}
            aria-label="Live film look"
            title="Film look"
            className={`min-h-[44px] min-w-[44px] rounded-xl flex items-center justify-center transition-colors ${
              showFilmTray
                ? 'text-[#e85d2a] bg-white/[0.12]'
                : 'text-[#e4e4e7] hover:bg-white/[0.08]'
            }`}
          >
            <Film className="w-[18px] h-[18px]" />
          </button>

          <button
            type="button"
            onClick={onOpenGallery}
            aria-label="Import photos or RAW"
            title="Open gallery / RAW"
            className="min-h-[44px] min-w-[44px] rounded-xl text-[#e4e4e7] hover:bg-white/[0.08] flex items-center justify-center transition-colors"
          >
            <ImagePlus className="w-[18px] h-[18px]" />
          </button>

          {photos.length > 0 && (
            <button
              type="button"
              onClick={onOpenEditor}
              aria-label="Open photo editor"
              className="min-h-[38px] px-3 rounded-xl bg-[#e85d2a] hover:bg-[#f06d3d] text-white text-xs font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap"
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              Edit
            </button>
          )}
        </div>
      </header>

      {/* Main Live Viewfinder Canvas */}
      <div
        className={`flex-1 min-h-0 relative flex items-center justify-center overflow-hidden ${
          useNativeLive ? 'bg-transparent' : 'bg-[#050506]'
        }`}
        onPointerDown={handleTapFocus}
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
            {!useNativeLive && (
              <video
                ref={videoRef}
                playsInline
                muted
                autoPlay
                onLoadedMetadata={() => {
                  videoRef.current?.play().catch(() => {});
                }}
                onPlaying={() => {
                  setReady(true);
                  setSwitchingLabel(null);
                }}
                className="w-full h-full object-cover transition-transform duration-200"
                style={{
                  filter: LIVE_PROFILE_FILTERS[selectedProfileId],
                  transform: `${facingMode === 'user' ? 'scaleX(-1) ' : ''}scale(${previewCropScale})`,
                }}
              />
            )}

            {!ready && (
              <ApertureLoader
                label={switchingLabel || 'Opening camera…'}
                detail={activeMmLabel}
              />
            )}

            {/* Composition Grid */}
            {ready && gridMode !== 'off' && (
              <div
                className="pointer-events-none absolute inset-0 opacity-25"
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

            {/* Ultrawide native capture note (only when Android WebView hides 0.5x live stream) */}
            {ready && isUltrawideHint && (
              <div className="pointer-events-none absolute top-3 left-1/2 -translate-x-1/2 px-3 py-1 rounded-lg bg-black/65 backdrop-blur-md text-[11px] font-mono text-white/90 whitespace-nowrap">
                Full {activeMmLabel} lens opens on capture
              </div>
            )}

            {/* Tap-to-focus reticle */}
            {focusRing && (
              <div
                key={focusRing.key}
                className="pointer-events-none absolute w-16 h-16 -translate-x-1/2 -translate-y-1/2 border border-[#f6b73c] rounded-lg filmsim-focus-pop"
                style={{ left: focusRing.x, top: focusRing.y }}
              />
            )}

            {/* Countdown overlay */}
            {countdown !== null && (
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/20">
                <span className="font-mono text-8xl font-semibold text-white drop-shadow-[0_4px_24px_rgba(0,0,0,0.8)] tabular-nums">
                  {countdown}
                </span>
              </div>
            )}

            {/* Live Film Stock Tray */}
            {ready && showFilmTray && (
              <div
                className="absolute bottom-16 left-0 right-0 px-3 flex justify-center z-20"
                onPointerDown={(e) => e.stopPropagation()}
              >
                <div className="flex items-center gap-1.5 p-1.5 rounded-2xl bg-black/75 backdrop-blur-md border border-white/15 max-w-full overflow-x-auto no-scrollbar">
                  {FILM_PROFILES.map((p) => {
                    const isActive = p.id === selectedProfileId;
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => onSelectProfile(p.id)}
                        className={`shrink-0 px-3 py-2 rounded-xl text-xs font-medium flex items-center gap-2 transition-colors whitespace-nowrap ${
                          isActive
                            ? 'bg-[#e85d2a] text-white'
                            : 'text-[#e4e4e7] hover:bg-white/10'
                        }`}
                      >
                        <span
                          className="w-3 h-3 rounded-sm border border-white/25 shrink-0"
                          style={{
                            background: `linear-gradient(135deg, ${p.swatch[0]}, ${p.swatch[1]})`,
                          }}
                        />
                        {p.shortName}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Focal Length Sensor Selector (mm) */}
            {ready && visibleLenses.length > 0 && (
              <div
                className="absolute bottom-3 left-0 right-0 flex justify-center px-3 z-20 pointer-events-none"
                onPointerDown={(e) => e.stopPropagation()}
              >
                <div className="pointer-events-auto inline-flex items-center gap-1 p-1 rounded-2xl bg-black/65 backdrop-blur-md border border-white/15 max-w-full overflow-x-auto no-scrollbar">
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
                        className={`min-h-[38px] min-w-[54px] px-2.5 rounded-xl font-mono text-xs font-medium tabular-nums transition-colors whitespace-nowrap ${
                          isActive
                            ? 'bg-[#e85d2a] text-white'
                            : 'text-[#e4e4e7] hover:bg-white/[0.12]'
                        }`}
                      >
                        {lens.mmLabel}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </>
        )}

        {/* Shutter blink */}
        <div
          className={`pointer-events-none absolute inset-0 bg-black z-30 transition-opacity duration-100 ${
            shutterBlink ? 'opacity-75' : 'opacity-0'
          }`}
        />
      </div>

      {/* Front Screen Flash Full-Viewport Illumination Overlay */}
      {screenFlashBurst && (
        <div
          className="fixed inset-0 z-50 bg-[#fff8eb] pointer-events-none"
          aria-hidden="true"
        />
      )}

      {/* Bottom Shutter Dock */}
      <footer className="relative z-30 shrink-0 h-28 pb-safe bg-[#09090b] border-t border-white/[0.08] px-7 flex items-center justify-between">
        {/* Left: Last photo thumbnail (opens Editor) OR Gallery import */}
        {latestPhoto ? (
          <button
            type="button"
            onClick={onOpenEditor}
            aria-label={`Open editor (${photos.length} photos)`}
            className="relative w-14 h-14 rounded-xl overflow-hidden border border-white/25 hover:border-[#e85d2a] transition-colors shrink-0"
          >
            <img
              src={latestPhoto.thumbUrl}
              alt={latestPhoto.name}
              className="w-full h-full object-cover"
              draggable={false}
            />
            {photos.length > 1 && (
              <span className="absolute bottom-0.5 right-0.5 bg-black/80 px-1 rounded text-[10px] font-mono text-white tabular-nums">
                {photos.length}
              </span>
            )}
          </button>
        ) : (
          <button
            type="button"
            onClick={onOpenGallery}
            aria-label="Open gallery"
            className="w-14 h-14 rounded-xl bg-[#18181b] hover:bg-[#242429] border border-white/15 flex items-center justify-center text-[#f4f4f5] transition-colors shrink-0"
          >
            <ImagePlus className="w-5 h-5" />
          </button>
        )}

        {/* Center: Mechanical Shutter Button */}
        <button
          type="button"
          onClick={handleShutterPress}
          disabled={!ready || Boolean(error) || isCapturing}
          aria-label={countdown !== null ? 'Cancel timer' : 'Take photo'}
          className="w-[74px] h-[74px] rounded-full border-[3.5px] border-[#f4f4f5] p-1 flex items-center justify-center active:scale-95 transition-transform disabled:opacity-35 shrink-0"
        >
          <span
            className={`w-full h-full rounded-full block transition-colors ${
              isCapturing
                ? 'bg-[#e85d2a] animate-pulse'
                : countdown !== null
                  ? 'bg-[#e85d2a]'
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
          className="w-14 h-14 rounded-full bg-[#18181b] hover:bg-[#242429] border border-white/15 flex items-center justify-center text-[#f4f4f5] active:scale-95 transition-all disabled:opacity-30 shrink-0"
        >
          <RefreshCw className="w-5 h-5" />
        </button>
      </footer>
    </div>
  );
};
