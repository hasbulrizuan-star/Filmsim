import React from 'react';
import { ToastMessage } from '../engine/types';

interface ToastStackProps {
  toasts: ToastMessage[];
  onDismiss: (id: string) => void;
}

export const ToastStack: React.FC<ToastStackProps> = ({ toasts, onDismiss }) => {
  if (toasts.length === 0) return null;

  return (
    <div
      className="fixed top-14 left-1/2 -translate-x-1/2 z-50 flex flex-col items-center gap-2 pointer-events-none px-4 w-full max-w-md"
      aria-live="polite"
    >
      {toasts.map((t) => {
        const borderTone =
          t.tone === 'error'
            ? 'border-red-500/40 text-red-100'
            : t.tone === 'warning'
              ? 'border-amber-500/40 text-amber-100'
              : t.tone === 'success'
                ? 'border-emerald-500/35 text-emerald-50'
                : 'border-white/15 text-[#f4f4f5]';
        return (
          <button
            key={t.id}
            type="button"
            onClick={() => onDismiss(t.id)}
            className={`pointer-events-auto px-4 py-2.5 rounded-xl bg-[#141416]/95 backdrop-blur-md border text-xs font-medium shadow-xl transition-opacity ${borderTone}`}
          >
            {t.text}
          </button>
        );
      })}
    </div>
  );
};
