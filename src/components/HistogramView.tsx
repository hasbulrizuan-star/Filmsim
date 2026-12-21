import React, { useEffect, useRef } from 'react';

interface HistogramViewProps {
  sourceCanvasRef: React.RefObject<HTMLCanvasElement | null>;
  refreshToken: unknown;
}

export const HistogramView: React.FC<HistogramViewProps> = ({
  sourceCanvasRef,
  refreshToken,
}) => {
  const histCanvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const src = sourceCanvasRef.current;
    const dst = histCanvasRef.current;
    if (!src || !dst || src.width === 0 || src.height === 0) return;

    const timer = window.setTimeout(() => {
      try {
        const tmp = document.createElement('canvas');
        const sw = 96;
        const sh = Math.max(24, Math.round((src.height / src.width) * sw));
        tmp.width = sw;
        tmp.height = sh;
        const tctx = tmp.getContext('2d', { willReadFrequently: true });
        if (!tctx) return;
        tctx.drawImage(src, 0, 0, sw, sh);
        const data = tctx.getImageData(0, 0, sw, sh).data;
        tmp.width = 0;
        tmp.height = 0;

        const rHist = new Uint32Array(64);
        const gHist = new Uint32Array(64);
        const bHist = new Uint32Array(64);
        const lHist = new Uint32Array(64);

        for (let i = 0; i < data.length; i += 4) {
          const r = data[i];
          const g = data[i + 1];
          const b = data[i + 2];
          const l = Math.round(0.2126 * r + 0.7152 * g + 0.0722 * b);
          rHist[r >> 2]++;
          gHist[g >> 2]++;
          bHist[b >> 2]++;
          lHist[Math.min(63, l >> 2)]++;
        }

        let maxVal = 1;
        for (let i = 1; i < 63; i++) {
          if (rHist[i] > maxVal) maxVal = rHist[i];
          if (gHist[i] > maxVal) maxVal = gHist[i];
          if (bHist[i] > maxVal) maxVal = bHist[i];
          if (lHist[i] > maxVal) maxVal = lHist[i];
        }

        const w = dst.width;
        const h = dst.height;
        const ctx = dst.getContext('2d');
        if (!ctx) return;
        ctx.clearRect(0, 0, w, h);

        ctx.strokeStyle = 'rgba(255,255,255,0.08)';
        ctx.lineWidth = 1;
        [0.25, 0.5, 0.75].forEach((f) => {
          ctx.beginPath();
          ctx.moveTo(f * w, 0);
          ctx.lineTo(f * w, h);
          ctx.stroke();
        });

        const drawChannel = (bins: Uint32Array, fill: string) => {
          ctx.fillStyle = fill;
          ctx.beginPath();
          ctx.moveTo(0, h);
          for (let i = 0; i < 64; i++) {
            const x = (i / 63) * w;
            const y = h - Math.min(1, bins[i] / maxVal) * (h - 3);
            ctx.lineTo(x, y);
          }
          ctx.lineTo(w, h);
          ctx.closePath();
          ctx.fill();
        };

        ctx.globalCompositeOperation = 'screen';
        drawChannel(rHist, 'rgba(239, 68, 68, 0.52)');
        drawChannel(gHist, 'rgba(34, 197, 94, 0.52)');
        drawChannel(bHist, 'rgba(59, 130, 246, 0.52)');
        ctx.globalCompositeOperation = 'source-over';
        drawChannel(lHist, 'rgba(244, 244, 245, 0.16)');
      } catch {
        // Ignore cross-origin or WebGL read errors gracefully
      }
    }, 60);

    return () => window.clearTimeout(timer);
  }, [sourceCanvasRef, refreshToken]);

  return (
    <canvas
      ref={histCanvasRef}
      width={180}
      height={52}
      aria-label="Live RGB histogram"
      className="w-[152px] h-[44px] rounded-lg bg-black/75 backdrop-blur-md border border-white/15 pointer-events-none"
    />
  );
};
