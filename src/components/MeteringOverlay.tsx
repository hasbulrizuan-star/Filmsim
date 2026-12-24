import React, { useEffect, useState } from 'react';
import { DetectedSubject, SceneAnalysis } from '../engine/types';

interface MeteringOverlayProps {
  visible: boolean;
  canvasRef: React.RefObject<HTMLCanvasElement | null>;
  analysis: SceneAnalysis;
  busy?: boolean;
  llmEnabled?: boolean;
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
  busy = false,
  llmEnabled = false,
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

  const subjects: DetectedSubject[] =
    analysis.subjects && analysis.subjects.length > 0
      ? analysis.subjects
      : analysis.subjectBox
        ? [
            {
              label: analysis.subjectDetail || analysis.sceneLabel,
              kind: analysis.subjectType || 'scenery',
              box: analysis.subjectBox,
            },
          ]
        : [];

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
      {/* Clean top-left status badge */}
      <div className="absolute top-2 left-2 px-2 py-1 rounded-md bg-black/75 border border-white/15 font-mono text-[10px] leading-none text-zinc-100 flex items-center gap-1.5 backdrop-blur-sm">
        <span
          className={`w-1.5 h-1.5 rounded-full ${
            busy
              ? 'bg-amber-400 animate-pulse'
              : analysis.meterEngine === 'llm'
                ? 'bg-emerald-400'
                : 'bg-zinc-400'
          }`}
        />
        <span>
          {busy
            ? 'LLM detecting subjects…'
            : analysis.meterEngine === 'llm'
              ? `LLM · ${analysis.sceneLabel}${subjects.length > 0 ? ` (${subjects.length})` : ''}`
              : llmEnabled
                ? `Metered · ${analysis.sceneLabel}`
                : 'Photometric · Enable AI vision LLM for boxes'}
        </span>
      </div>

      {/* Verified light sources (only drawn when confirmed by a vision LLM) */}
      {analysis.lightSources.map((src, idx) => {
        const d = Math.max(24, Math.min(rect.width * 0.28, src.r * 2 * rect.width));
        const cx = src.x * rect.width;
        const cy = src.y * rect.height;
        const isSun = src.kind === 'sun';
        const placeLabelAbove = cy + d * 0.5 + 18 > rect.height;
        return (
          <div
            key={`${src.kind}-${idx}`}
            className="absolute -translate-x-1/2 -translate-y-1/2 rounded-full border border-dashed flex items-center justify-center"
            style={{
              left: `${cx}px`,
              top: `${cy}px`,
              width: `${d}px`,
              height: `${d}px`,
              borderColor: isSun ? 'rgba(251, 191, 36, 0.9)' : 'rgba(251, 146, 60, 0.85)',
              background: isSun ? 'rgba(251, 191, 36, 0.08)' : 'rgba(251, 146, 60, 0.07)',
            }}
          >
            <span
              className={`absolute px-1.5 py-0.5 rounded bg-black/80 font-mono text-[9px] leading-none text-amber-200 whitespace-nowrap ${
                placeLabelAbove ? '-top-5' : '-bottom-5'
              }`}
            >
              {isSun ? 'Sun (ignored)' : 'Lamp (ignored)'}
            </span>
          </div>
        );
      })}

      {/* All LLM-detected subject bounding boxes (multi-person / multi-object safe) */}
      {subjects.map((subj, idx) => {
        const box = subj.box;
        const labelInside = box.y < 0.065;
        const isHuman = subj.kind === 'human';
        const bracketColor = isHuman ? 'border-emerald-400/95' : 'border-sky-400/95';
        const tagClass = isHuman
          ? 'text-emerald-200 border-emerald-500/40'
          : 'text-sky-200 border-sky-500/40';
        const alignRight = box.x > 0.72;
        return (
          <div
            key={`${subj.kind}-${subj.label}-${idx}`}
            className="absolute"
            style={{
              left: `${box.x * 100}%`,
              top: `${box.y * 100}%`,
              width: `${box.w * 100}%`,
              height: `${box.h * 100}%`,
            }}
          >
            <span className={`absolute top-0 left-0 w-4 h-4 border-t-2 border-l-2 ${bracketColor}`} />
            <span className={`absolute top-0 right-0 w-4 h-4 border-t-2 border-r-2 ${bracketColor}`} />
            <span className={`absolute bottom-0 left-0 w-4 h-4 border-b-2 border-l-2 ${bracketColor}`} />
            <span className={`absolute bottom-0 right-0 w-4 h-4 border-b-2 border-r-2 ${bracketColor}`} />
            <span
              className={`absolute px-1.5 py-0.5 rounded bg-black/80 font-mono text-[9px] leading-none border whitespace-nowrap ${tagClass} ${
                labelInside ? 'top-1' : '-top-5'
              } ${alignRight ? 'right-0' : 'left-0'}`}
            >
              {subj.label}
              {subjects.length > 1 ? ` ${idx + 1}` : ''}
            </span>
          </div>
        );
      })}
    </div>
  );
};
