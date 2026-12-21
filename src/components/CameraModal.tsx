import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Camera, RefreshCw, Upload, X } from 'lucide-react';

interface CameraModalProps {
  open: boolean;
  onClose: () => void;
  onCapture: (file: File) => void;
}

export const CameraModal: React.FC<CameraModalProps> = ({
  open,
  onClose,
  onCapture,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const fallbackInputRef = useRef<HTMLInputElement | null>(null);

  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [error, setError] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [flash, setFlash] = useState(false);
  const [capturedCount, setCapturedCount] = useState(0);

  const stopStream = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setReady(false);
  }, []);

  const startCamera = useCallback(
    async (mode: 'environment' | 'user') => {
      stopStream();
      setError(null);

      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        setError('Live camera access is unavailable in this browser. Use the photo picker below.');
        return;
      }

      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: mode },
            width: { ideal: 2560 },
            height: { ideal: 1920 },
          },
          audio: false,
        });
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
          setReady(true);
        }
      } catch (err) {
        try {
          const fallbackStream = await navigator.mediaDevices.getUserMedia({
            video: true,
            audio: false,
          });
          streamRef.current = fallbackStream;
          if (videoRef.current) {
            videoRef.current.srcObject = fallbackStream;
            await videoRef.current.play();
            setReady(true);
          }
        } catch {
          const msg =
            err instanceof DOMException && err.name === 'NotAllowedError'
              ? 'Camera permission was denied. Allow camera access or capture a photo using your device picker.'
              : 'Could not start the camera on this device. You can still pick or capture a photo below.';
          setError(msg);
        }
      }
    },
    [stopStream],
  );

  useEffect(() => {
    if (open) {
      setCapturedCount(0);
      startCamera(facingMode);
    } else {
      stopStream();
    }
    return () => {
      stopStream();
    };
  }, [open, facingMode, startCamera, stopStream]);

  const handleFlip = () => {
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
        const file = new File([blob], `IMG_${stamp}.jpg`, { type: 'image/jpeg' });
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

        <div className="text-sm font-medium text-[#f4f4f5] tabular-nums">
          {capturedCount > 0 ? `Camera · ${capturedCount} added` : 'Camera'}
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
