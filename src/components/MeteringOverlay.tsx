import React, { useEffect, useState } from 'react';
import { SceneAnalysis } from '../engine/types';

interface MeteringOverlayProps {
  visible: boolean;
  canvasRef: React.RefObject<HTMLCanvasElement | null>;
  analysis: SceneAnalysis;
}

interface Rect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export const MeteringOverlay: React.FC<MeteringOverlayProps> = ({
  visible,
  canvasRef,
  analysis,
}) => {
  const [rect, setRect] = useState<Rect | null>(null);

  useEffect(() => {
    if (!visible) return;
    const canvas = canvasRef.current;
    if (!canvas || !canvas.parentElement) return;

    const measure = () => {
      const parentRect = canvas.parentElement!.getBoundingClientRect();
      const cRect = canvas.getBoundingClientRect();
      if (cRect.width < 2 || cRect.height < 2) return;
      setRect({
        left: cRect.left - parentRect.left,
        top: cRect.top - parentRect.top,
        width: cRect.width,
        height: cRect.height,
      });
    };

    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(canvas);
    ro.observe(canvas.parentElement);
    window.addEventListener('resize', measure);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [visible, canvasRef, analysis]);

  if (!visible || !rect) return null;

  const box = analysis.subjectBox;
  const skinBox = analysis.skinBox;
  const skinTag = analysis.skinTone
    ? `${analysis.skinTone.label} skin · ITA ${analysis.skinTone.itaDeg}°`
    : null;
  const subjectTitle =
    analysis.subjectType === 'animal' && analysis.subjectDetail
      ? `Animal · ${analysis.subjectDetail}`
      : analysis.subjectType === 'object' && analysis.subjectDetail
        ? `Object · ${analysis.subjectDetail}`
        : `Subject · ${analysis.sceneLabel}`;

  return (
    <div
      className="pointer-events-none absolute overflow-hidden"
      style={{
        left: `${rect.left}px`,
        top: `${rect.top}px`,
        width: `${rect.width}px`,
        height: `${rect.height}px`,
      }}
      aria-hidden="true"
    >
      {/* Ignored bright light sources (Sun / Lamps) */}
      {analysis.lightSources.map((src, idx) => {
        const d = Math.max(24, src.r * 2 * rect.width);
        const cx = src.x * rect.width;
        const cy = src.y * rect.height;
        const isSun = src.kind === 'sun';
        return (
          <div
            key={`${src.kind}-${idx}`}
            className="absolute -translate-x-1/2 -translate-y-1/2 rounded-full border border-dashed flex items-end justify-center"
            style={{
              left: `${cx}px`,
              top: `${cy}px`,
              width: `${d}px`,
              height: `${d}px`,
              borderColor: isSun ? 'rgba(251, 191, 36, 0.9)' : 'rgba(251, 146, 60, 0.85)',
              background: isSun ? 'rgba(251, 191, 36, 0.08)' : 'rgba(251, 146, 60, 0.07)',
            }}
          >
            <span className="translate-y-full mt-1 px-1.5 py-0.5 rounded bg-black/75 font-mono text-[9px] leading-none text-amber-200 whitespace-nowrap">
              {isSun ? 'Sun (ignored)' : 'Lamp (ignored)'}
            </span>
          </div>
        );
      })}

      {/* Detected subject framing brackets */}
      {box && (
        <div
          className="absolute"
          style={{
            left: `${box.x * 100}%`,
            top: `${box.y * 100}%`,
            width: `${box.w * 100}%`,
            height: `${box.h * 100}%`,
          }}
        >
          <span className="absolute top-0 left-0 w-4 h-4 border-t-2 border-l-2 border-emerald-400/95" />
          <span className="absolute top-0 right-0 w-4 h-4 border-t-2 border-r-2 border-emerald-400/95" />
          <span className="absolute bottom-0 left-0 w-4 h-4 border-b-2 border-l-2 border-emerald-400/95" />
          <span className="absolute bottom-0 right-0 w-4 h-4 border-b-2 border-r-2 border-emerald-400/95" />
          <span className="absolute -top-5 left-0 px-1.5 py-0.5 rounded bg-black/80 font-mono text-[9px] leading-none text-emerald-300 border border-emerald-500/35 whitespace-nowrap">
            {subjectTitle}
            {analysis.meterEngine === 'ai' ? ' · AI' : ''}
          </span>
        </div>
      )}

      {/* Detected skin-tone metering zone */}
      {skinBox && skinTag && (
        <div
          className="absolute"
          style={{
            left: `${skinBox.x * 100}%`,
            top: `${skinBox.y * 100}%`,
            width: `${skinBox.w * 100}%`,
            height: `${skinBox.h * 100}%`,
          }}
        >
          <span className="absolute top-0 left-0 w-3 h-3 border-t-2 border-l-2 border-amber-300/95" />
          <span className="absolute top-0 right-0 w-3 h-3 border-t-2 border-r-2 border-amber-300/95" />
          <span className="absolute bottom-0 left-0 w-3 h-3 border-b-2 border-l-2 border-amber-300/95" />
          <span className="absolute bottom-0 right-0 w-3 h-3 border-b-2 border-r-2 border-amber-300/95" />
          <span className="absolute -bottom-5 left-0 px-1.5 py-0.5 rounded bg-black/80 font-mono text-[9px] leading-none text-amber-200 border border-amber-400/35 whitespace-nowrap">
            {skinTag}
          </span>
        </div>
      )}
    </div>
  );
};
