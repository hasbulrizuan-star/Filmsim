import React from 'react';
import { ExportProgress } from '../engine/types';

interface ExportModalProps {
  progress: ExportProgress;
  onCancel: () => void;
}

export const ExportModal: React.FC<ExportModalProps> = ({ progress, onCancel }) => {
  if (!progress.active) return null;

  const pct =
    progress.total > 0
      ? Math.min(100, Math.round((progress.current / progress.total) * 100))
      : 0;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Exporting batch"
    >
      <div className="w-full max-w-sm bg-[#141416] border border-white/10 rounded-2xl p-6 space-y-4 shadow-2xl">
        <div className="space-y-1">
          <h2 className="text-base font-semibold text-[#f4f4f5] tabular-nums">
            {progress.stage === 'zipping'
              ? 'Packaging ZIP archive…'
              : `Processing ${progress.current} / ${progress.total}…`}
          </h2>
          <p className="text-xs text-[#a1a1aa] truncate font-mono">
            {progress.currentName || 'Preparing full-resolution frame'}
          </p>
        </div>

        <div className="w-full h-1.5 rounded-full bg-white/[0.08] overflow-hidden">
          <div
            className="h-full bg-[#e85d2a] transition-[width] duration-200 ease-out"
            style={{ width: `${progress.stage === 'zipping' ? 96 : pct}%` }}
          />
        </div>

        <div className="flex items-center justify-between pt-1">
          <span className="font-mono text-xs text-[#8a8a93] tabular-nums">
            {progress.stage === 'zipping' ? 'Compressing' : `${pct}%`}
          </span>
          <button
            type="button"
            onClick={onCancel}
            className="min-h-[40px] px-4 rounded-xl bg-[#1c1c1f] hover:bg-[#27272a] border border-white/10 text-xs font-medium text-[#f4f4f5] transition-colors"
          >
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
};
