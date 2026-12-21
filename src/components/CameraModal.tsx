import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Camera, RefreshCw, Upload, X } from 'lucide-react';

interface CameraModalProps {
  open: boolean;
  onClose: () => void;
  onCapture: (file: File) => void;
}

interface LensOption {
  id: string;
  deviceId: string;
  facing: 'environment' | 'user';
  focalMm: number;
  /** Concise label shown on chip, e.g. "13mm", "24mm", "70mm", "24mm M" */
  mmLabel: string;
  rawLabel: string;
  /** Optional hardware zoom factor when lens is accessed via logical camera zoom */
  zoomTarget?: number;
}

const BASE_REAR_MM = 24;
const BASE_FRONT_MM = 24;
const FALLBACK_REAR_ORDER_MM = [24, 13, 70, 120, 48, 240];
const FALLBACK_FRONT_ORDER_MM = [24, 18, 32];

function inferFacing(label: string, fallbackIndex: number): 'environment' | 'user' {
  const lower = label.toLowerCase();
  if (/(front|user|selfie|facing front|inner)/.test(lower)) return 'user';
  if (/(back|rear|environment|facing back|outer|wide|ultra|tele|macro|periscope)/.test(lower)) {
    return 'environment';
  }
  // Common Android/laptop fallback: index 0 is rear/primary, index 1 is front
  return fallbackIndex === 1 ? 'user' : 'environment';
}

function inferFocalMm(
  label: string,
  facing: 'environment' | 'user',
  usedMm: Set<number>,
  facingIndex: number,
): { mm: number; suffix: string } {
  const lower = label.toLowerCase();

  // 1. Honor explicit mm focal length if Android camera label reports it (e.g. "23mm", "77 mm")
  const explicit = lower.match(/\b(\d{2,3})\s*mm\b/);
  if (explicit) {
    const val = parseInt(explicit[1], 10);
    if (val >= 10 && val <= 400) {
      return { mm: val, suffix: /macro/.test(lower) ? ' M' : '' };
    }
  }

  // 2. Semantic lens names commonly emitted by Samsung / Xiaomi / OnePlus / Sony / Pixel WebViews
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

  // 3. Unlabeled Android secondary cameras (e.g. "camera2 2, facing back")
  const palette = facing === 'user' ? FALLBACK_FRONT_ORDER_MM : FALLBACK_REAR_ORDER_MM;
  const candidate = palette[facingIndex] ?? BASE_REAR_MM + facingIndex * 24;
  if (!usedMm.has(candidate)) return { mm: candidate, suffix: '' };
  for (const fallback of palette) {
    if (!usedMm.has(fallback)) return { mm: fallback, suffix: '' };
  }
  return { mm: candidate, suffix: '' };
}

function buildLensList(devices: MediaDeviceInfo[]): LensOption[] {
  const videoInputs = devices.filter((d) => d.kind === 'videoinput');
  if (videoInputs.length === 0) return [];

  const usedRearMm = new Set<number>();
  const usedFrontMm = new Set<number>();
  let rearIdx = 0;
  let frontIdx = 0;

  const parsed: LensOption[] = videoInputs.map((dev, idx) => {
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
      rawLabel: dev.label || `${facing === 'user' ? 'Front' : 'Rear'} lens ${fIdx + 1}`,
    };
  });

  // Sort lenses from widest focal length (lowest mm) to longest telephoto
  return parsed.sort((a, b) => a.focalMm - b.focalMm);
}

function buildZoomChips(
  baseDeviceId: string,
  facing: 'environment' | 'user',
  minZoom: number,
  maxZoom: number,
): LensOption[] {
  if (!(maxZoom > minZoom + 0.15)) return [];
  const baseMm = facing === 'user' ? BASE_FRONT_MM : BASE_REAR_MM;
  const stops = [0.55, 0.6, 1, 1.5, 2, 3, 5, 10];
  const options: LensOption[] = [];
  const seenMm = new Set<number>();

  for (const factor of stops) {
    if (factor < minZoom - 0.02 || factor > maxZoom + 0.02) continue;
    const clamped = Math.max(minZoom, Math.min(maxZoom, factor));
    const mm = factor <= 0.6 ? (minZoom <= 0.54 ? 13 : 15) : Math.round(baseMm * clamped);
    if (seenMm.has(mm)) continue;
    seenMm.add(mm);
    options.push({
      id: `zoom-${facing}-${clamped.toFixed(2)}`,
      deviceId: baseDeviceId,
      facing,
      focalMm: mm,
      mmLabel: `${mm}mm`,
      rawLabel: `Optical zoom ${mm}mm (${clamped.toFixed(1)}×)`,
      zoomTarget: clamped,
    });
  }

  return options.sort((a, b) => a.focalMm - b.focalMm);
}

export const CameraModal: React.FC<CameraModalProps> = ({
  open,
  onClose,
  onCapture,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const fallbackInputRef = useRef<HTMLInputElement | null>(null);
  const activeTrackRef = useRef<MediaStreamTrack | null>(null);

  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [lenses, setLenses] = useState<LensOption[]>([]);
  const [zoomOptions, setZoomOptions] = useState<LensOption[]>([]);
  const [activeLensId, setActiveLensId] = useState<string | null>(null);
  const [activeMmLabel, setActiveMmLabel] = useState<string>('24mm');
  const [error, setError] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [flash, setFlash] = useState(false);
  const [capturedCount, setCapturedCount] = useState(0);

  const stopStream = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    activeTrackRef.current = null;
    setReady(false);
  }, []);

  const inspectTrackCapabilities = useCallback(
    (stream: MediaStream, facing: 'environment' | 'user', deviceId: string) => {
      const track = stream.getVideoTracks()[0];
      activeTrackRef.current = track ?? null;
      if (!track || typeof track.getCapabilities !== 'function') {
        setZoomOptions([]);
        return;
      }
      try {
        const caps = track.getCapabilities() as MediaTrackCapabilities & {
          zoom?: { min?: number; max?: number; step?: number };
        };
        if (caps.zoom && typeof caps.zoom.min === 'number' && typeof caps.zoom.max === 'number') {
          setZoomOptions(buildZoomChips(deviceId, facing, caps.zoom.min, caps.zoom.max));
        } else {
          setZoomOptions([]);
        }
      } catch {
        setZoomOptions([]);
      }
    },
    [],
  );

  const startCamera = useCallback(
    async (mode: 'environment' | 'user', preferredDeviceId?: string, mmLabelHint?: string) => {
      stopStream();
      setError(null);

      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        setError('Live camera access is unavailable in this browser. Use the photo picker below.');
        return;
      }

      const buildConstraints = (deviceId?: string): MediaStreamConstraints => {
        const video: MediaTrackConstraints = {
          width: { ideal: 3840 },
          height: { ideal: 2880 },
        };
        if (deviceId) {
          video.deviceId = { exact: deviceId };
        } else {
          video.facingMode = { ideal: mode };
        }
        return { video, audio: false };
      };

      try {
        const stream = await navigator.mediaDevices.getUserMedia(buildConstraints(preferredDeviceId));
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
          setReady(true);
        }

        const track = stream.getVideoTracks()[0];
        const settings = track?.getSettings?.();
        const activeDeviceId = settings?.deviceId || preferredDeviceId || '';

        // Enumerate ALL physical lenses AFTER permission is granted (Android hides labels before!)
        let discovered: LensOption[] = [];
        try {
          const allDevices = await navigator.mediaDevices.enumerateDevices();
          discovered = buildLensList(allDevices);
          setLenses(discovered);
        } catch {
          // Keep existing lenses list
        }

        const matchedLens =
          discovered.find((l) => l.deviceId && l.deviceId === activeDeviceId) ??
          discovered.find((l) => l.facing === mode);

        if (matchedLens) {
          setActiveLensId(matchedLens.id);
          setActiveMmLabel(mmLabelHint || matchedLens.mmLabel);
        } else {
          setActiveLensId(activeDeviceId || null);
          setActiveMmLabel(mmLabelHint || `${mode === 'user' ? BASE_FRONT_MM : BASE_REAR_MM}mm`);
        }

        inspectTrackCapabilities(stream, mode, activeDeviceId);
      } catch (err) {
        try {
          const fallbackStream = await navigator.mediaDevices.getUserMedia({
            video: { facingMode: { ideal: mode } },
            audio: false,
          });
          streamRef.current = fallbackStream;
          if (videoRef.current) {
            videoRef.current.srcObject = fallbackStream;
            await videoRef.current.play();
            setReady(true);
          }
          const track = fallbackStream.getVideoTracks()[0];
          const devId = track?.getSettings?.().deviceId || '';
          inspectTrackCapabilities(fallbackStream, mode, devId);
        } catch {
          const msg =
            err instanceof DOMException && err.name === 'NotAllowedError'
              ? 'Camera permission was denied. Allow camera access or capture a photo using your device picker.'
              : 'Could not start the camera on this device. You can still pick or capture a photo below.';
          setError(msg);
        }
      }
    },
    [stopStream, inspectTrackCapabilities],
  );

  useEffect(() => {
    if (open) {
      setCapturedCount(0);
      setZoomOptions([]);
      startCamera(facingMode);
    } else {
      stopStream();
    }
    return () => {
      stopStream();
    };
  }, [open, facingMode, startCamera, stopStream]);

  // Show physical lenses for the current side (Rear vs Front), OR hardware zoom mm chips if
  // Android exposes only a single logical camera with multi-lens zoom!
  const visibleLenses = useMemo(() => {
    const physicalForSide = lenses.filter((l) => l.facing === facingMode);
    if (physicalForSide.length >= 2) return physicalForSide;
    if (zoomOptions.length >= 2) return zoomOptions;
    if (physicalForSide.length === 1) return physicalForSide;
    return zoomOptions;
  }, [lenses, facingMode, zoomOptions]);

  const handleSelectLens = async (lens: LensOption) => {
    if (typeof lens.zoomTarget === 'number' && activeTrackRef.current) {
      try {
        await activeTrackRef.current.applyConstraints({
          advanced: [{ zoom: lens.zoomTarget } as MediaTrackConstraintSet],
        });
        setActiveLensId(lens.id);
        setActiveMmLabel(lens.mmLabel);
      } catch {
        // Fallback: ignore unsupported zoom step
      }
      return;
    }

    setActiveLensId(lens.id);
    setActiveMmLabel(lens.mmLabel);
    await startCamera(lens.facing, lens.deviceId, lens.mmLabel);
  };

  const handleFlip = () => {
    setZoomOptions([]);
    setFacingMode((prev) => (prev === 'environment' ? 'user' : 'environment'));
  };

  const handleShutter = () => {
    const video = videoRef.current;
    if (!video || !ready || video.videoWidth === 0) return;

    setFlash(true);
    setTimeout(() => setFlash(false), 140);

    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    if (facingMode === 'user') {
      ctx.translate(canvas.width, 0);
      ctx.scale(-1, 1);
    }
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

    canvas.toBlob(
      (blob) => {
        canvas.width = 0;
        canvas.height = 0;
        if (!blob) return;
        const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
        const safeMm = activeMmLabel.replace(/\s+/g, '');
        const file = new File([blob], `IMG_${stamp}_${safeMm}.jpg`, { type: 'image/jpeg' });
        setCapturedCount((c) => c + 1);
        onCapture(file);
      },
      'image/jpeg',
      0.95,
    );
  };

  const handleFallbackFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    Array.from(files).forEach((file) => onCapture(file));
    e.target.value = '';
    onClose();
  };

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-[#050506] flex flex-col"
      role="dialog"
      aria-modal="true"
      aria-label="Live camera capture"
    >
      <div className="flex items-center justify-between px-4 h-14 pt-safe border-b border-white/[0.08] bg-[#0b0b0c]/90 backdrop-blur-md shrink-0">
        <button
          type="button"
          onClick={onClose}
          className="min-h-[44px] min-w-[44px] flex items-center justify-center text-[#f4f4f5] hover:text-white rounded-lg hover:bg-white/[0.06] transition-colors"
          aria-label="Close camera"
        >
          <X className="w-5 h-5" />
        </button>

        <div className="flex items-center gap-2 text-sm font-medium text-[#f4f4f5] tabular-nums">
          <span>{capturedCount > 0 ? `Camera · ${capturedCount} added` : 'Camera'}</span>
          <span className="font-mono text-[11px] px-1.5 py-0.5 rounded bg-white/[0.08] text-[#e85d2a]">
            {activeMmLabel}
          </span>
        </div>

        <button
          type="button"
          onClick={handleFlip}
          disabled={Boolean(error)}
          className="min-h-[44px] min-w-[44px] flex items-center justify-center text-[#f4f4f5] hover:text-white rounded-lg hover:bg-white/[0.06] transition-colors disabled:opacity-35"
          aria-label="Flip front and rear camera"
          title="Flip camera"
        >
          <RefreshCw className="w-5 h-5" />
        </button>
      </div>

      <div className="flex-1 min-h-0 relative flex items-center justify-center bg-black overflow-hidden">
        {error ? (
          <div className="max-w-sm mx-auto px-6 text-center space-y-5">
            <div className="w-12 h-12 rounded-full bg-white/[0.06] border border-white/10 flex items-center justify-center mx-auto text-[#a1a1aa]">
              <Camera className="w-5 h-5" />
            </div>
            <p className="text-sm text-[#d4d4d8] leading-relaxed">{error}</p>
            <div className="flex flex-col sm:flex-row items-center justify-center gap-3">
              <button
                type="button"
                onClick={() => fallbackInputRef.current?.click()}
                className="w-full sm:w-auto min-h-[44px] px-5 rounded-xl bg-[#e85d2a] hover:bg-[#f06d3d] text-white text-sm font-medium flex items-center justify-center gap-2 transition-colors whitespace-nowrap"
              >
                <Upload className="w-4 h-4" />
                Open device camera
              </button>
              <button
                type="button"
                onClick={() => startCamera(facingMode)}
                className="w-full sm:w-auto min-h-[44px] px-5 rounded-xl bg-[#1c1c1f] hover:bg-[#252529] text-[#f4f4f5] border border-white/10 text-sm font-medium transition-colors whitespace-nowrap"
              >
                Retry
              </button>
            </div>
            <input
              ref={fallbackInputRef}
              type="file"
              accept="image/*"
              capture="environment"
              onChange={handleFallbackFile}
              className="hidden"
            />
          </div>
        ) : (
          <>
            <video
              ref={videoRef}
              playsInline
              muted
              className={`w-full h-full object-contain ${
                facingMode === 'user' ? '-scale-x-100' : ''
              }`}
            />
            {!ready && (
              <div className="absolute inset-0 flex items-center justify-center bg-black/70 text-sm text-[#a1a1aa]">
                Starting camera…
              </div>
            )}
            {ready && (
              <div className="pointer-events-none absolute inset-0 grid grid-cols-3 grid-rows-3 opacity-20">
                <div className="border-r border-b border-white/60" />
                <div className="border-r border-b border-white/60" />
                <div className="border-b border-white/60" />
                <div className="border-r border-b border-white/60" />
                <div className="border-r border-b border-white/60" />
                <div className="border-b border-white/60" />
                <div className="border-r border-white/60" />
                <div className="border-r border-white/60" />
                <div />
              </div>
            )}

            {/* Focal-length lens switcher (physical Android lenses + hardware zoom stops in mm) */}
            {ready && visibleLenses.length > 0 && (
              <div className="absolute bottom-3 left-0 right-0 flex justify-center px-3 pointer-events-none">
                <div className="pointer-events-auto inline-flex items-center gap-1 p-1 rounded-xl bg-black/65 backdrop-blur-md border border-white/15 max-w-full overflow-x-auto no-scrollbar">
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
                        className={`min-h-[38px] min-w-[50px] px-2.5 rounded-lg font-mono text-xs font-medium tabular-nums transition-colors whitespace-nowrap ${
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

            <div
              className={`pointer-events-none absolute inset-0 bg-white transition-opacity duration-100 ${
                flash ? 'opacity-80' : 'opacity-0'
              }`}
            />
          </>
        )}
      </div>

      <div className="h-28 pb-safe bg-[#0b0b0c] border-t border-white/[0.08] flex items-center justify-between px-8 shrink-0">
        <button
          type="button"
          onClick={handleFlip}
          disabled={Boolean(error)}
          className="min-h-[44px] min-w-[44px] px-3 rounded-xl text-xs font-medium text-[#a1a1aa] hover:text-white hover:bg-white/[0.06] transition-colors disabled:opacity-30 whitespace-nowrap"
        >
          {facingMode === 'environment' ? 'Rear' : 'Front'}
        </button>

        <button
          type="button"
          onClick={handleShutter}
          disabled={!ready || Boolean(error)}
          aria-label="Capture photo"
          className="w-[70px] h-[70px] rounded-full border-[3px] border-[#f4f4f5] p-1 flex items-center justify-center active:scale-95 transition-transform disabled:opacity-35"
        >
          <span className="w-full h-full rounded-full bg-[#f4f4f5] block" />
        </button>

        <button
          type="button"
          onClick={onClose}
          className="min-h-[44px] min-w-[44px] px-3 rounded-xl text-xs font-medium text-[#f4f4f5] hover:text-[#e85d2a] hover:bg-white/[0.06] transition-colors whitespace-nowrap"
        >
          {capturedCount > 0 ? 'Done' : 'Cancel'}
        </button>
      </div>
    </div>
  );
};
