import React from 'react';
import { Loader2 } from 'lucide-react';

export interface ActivityProgress {
  active: boolean;
  title: string;
  detail: string;
  /** 0..100 for determinate bar, null for smooth animated indeterminate bar */
  percent: number | null;
}

interface ActivityOverlayProps {
  progress: ActivityProgress;
}

export const ActivityOverlay: React.FC<ActivityOverlayProps> = ({ progress }) => {
  if (!progress.active) return null;

  const isDeterminate = progress.percent !== null && Number.isFinite(progress.percent);
  const pct = isDeterminate
    ? Math.max(0, Math.min(100, Math.round(progress.percent as number)))
    : 0;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
      role="status"
      aria-live="polite"
      aria-label={progress.title}
    >
      <div className="w-full max-w-xs sm:max-w-sm bg-[#141416] border border-white/10 rounded-2xl p-5 space-y-4 shadow-2xl">
        <div className="flex items-start gap-3">
          <Loader2 className="w-5 h-5 text-[#e85d2a] animate-spin shrink-0 mt-0.5" />
          <div className="min-w-0 flex-1 space-y-1">
            <h2 className="text-[15px] font-semibold text-[#f4f4f5] leading-snug tabular-nums">
              {progress.title}
            </h2>
            {progress.detail && (
              <p className="text-xs text-[#a1a1aa] truncate font-mono">
                {progress.detail}
              </p>
            )}
          </div>
        </div>

        <div className="w-full h-1.5 rounded-full bg-white/[0.08] overflow-hidden relative">
          {isDeterminate ? (
            <div
              className="h-full bg-[#e85d2a] transition-[width] duration-150 ease-out"
              style={{ width: `${pct}%` }}
            />
          ) : (
            <div className="absolute inset-y-0 w-2/5 rounded-full bg-[#e85d2a] filmsim-indeterminate" />
          )}
        </div>

        <div className="flex items-center justify-between font-mono text-[11px] text-[#8a8a93] tabular-nums">
          <span>Please wait…</span>
          <span>{isDeterminate ? `${pct}%` : 'Working'}</span>
        </div>
      </div>
    </div>
  );
};
