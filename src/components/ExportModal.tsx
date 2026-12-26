import React from 'react';
import { ExportProgress } from '../engine/types';

interface ExportModalProps {
  progress: ExportProgress;
  onCancel: () => void;
  onMinimize: () => void;
  onRestore: () => void;
}

export const ExportModal: React.FC<ExportModalProps> = ({
  progress,
  onCancel,
  onMinimize,
  onRestore,
}) => {
  if (!progress.active) return null;

  const fallbackPct =
    progress.total > 0
      ? Math.min(100, Math.round((progress.current / progress.total) * 100))
      : 0;
  const pct =
    typeof progress.percent === 'number' && Number.isFinite(progress.percent)
      ? Math.max(0, Math.min(100, Math.round(progress.percent)))
      : fallbackPct;

  const heading =
    progress.stage === 'saving'
      ? `Saving ${progress.current} / ${progress.total}…`
      : `Processing ${progress.current} / ${progress.total}…`;

  const threadsLabel =
    typeof progress.threads === 'number' && progress.threads > 1
      ? ` · ${progress.threads} cores`
      : '';
  const etaLabel =
    typeof progress.etaSeconds === 'number' && progress.etaSeconds > 0
      ? ` · ~${progress.etaSeconds}s left`
      : '';
  const stageLabel =
    progress.stage === 'saving'
      ? `Saving · ${pct}%${threadsLabel}${etaLabel}`
      : `Rendering · ${pct}%${threadsLabel}${etaLabel}`;

  // Compact non-blocking progress bar when running in background
  if (progress.minimized) {
    return (
      <div className="fixed top-3 left-3 right-3 z-50 flex justify-center pointer-events-none">
        <button
          type="button"
          onClick={onRestore}
          className="pointer-events-auto w-full max-w-sm bg-[#141416]/95 backdrop-blur-md border border-white/15 rounded-xl px-3.5 py-2.5 shadow-2xl text-left space-y-1.5"
          aria-label="Show export progress"
        >
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="font-medium text-[#f4f4f5] tabular-nums truncate">
              Exporting {progress.current} / {progress.total}
            </span>
            <span className="font-mono text-[#a1a1aa] tabular-nums shrink-0">
              {pct}%{etaLabel}
            </span>
          </div>
          <div className="w-full h-1 rounded-full bg-white/[0.1] overflow-hidden">
            <div
              className="h-full w-full bg-[#e85d2a] origin-left transition-transform duration-150 ease-out"
              style={{ transform: `scaleX(${pct / 100})` }}
            />
          </div>
        </button>
      </div>
    );
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Exporting photos"
    >
      <div className="w-full max-w-sm bg-[#141416] border border-white/10 rounded-2xl p-6 space-y-4 shadow-2xl">
        <div className="space-y-1">
          <h2 className="text-base font-semibold text-[#f4f4f5] tabular-nums">
            {heading}
          </h2>
          <p className="text-xs text-[#a1a1aa] truncate font-mono">
            {progress.currentName || 'Preparing full-resolution frame'}
          </p>
        </div>

        <div className="w-full h-1.5 rounded-full bg-white/[0.08] overflow-hidden">
          <div
            className="h-full w-full bg-[#e85d2a] origin-left transition-transform duration-150 ease-out"
            style={{ transform: `scaleX(${pct / 100})` }}
          />
        </div>

        <div className="flex items-center justify-between gap-2 pt-1">
          <span className="font-mono text-[11px] text-[#8a8a93] tabular-nums truncate">
            {stageLabel}
          </span>
        </div>

        <div className="grid grid-cols-2 gap-2 pt-0.5">
          <button
            type="button"
            onClick={onMinimize}
            className="min-h-[40px] px-3 rounded-xl bg-[#1c1c1f] hover:bg-[#27272a] border border-white/10 text-xs font-medium text-[#f4f4f5] transition-colors whitespace-nowrap"
          >
            Background
          </button>
          <button
            type="button"
            onClick={onCancel}
            disabled={progress.stage === 'saving'}
            className="min-h-[40px] px-3 rounded-xl bg-[#1c1c1f] hover:bg-[#27272a] border border-white/10 text-xs font-medium text-[#d4d4d8] transition-colors disabled:opacity-45 whitespace-nowrap"
          >
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
};
