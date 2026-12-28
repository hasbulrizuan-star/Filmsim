import React, { useEffect, useState } from 'react';
import { Check, Copy, X } from 'lucide-react';
import {
  COPY_SELECTION_FIELDS,
  CopySelection,
  countCopySelection,
} from '../engine/batchSync';

interface CopySettingsModalProps {
  open: boolean;
  initialSelection: CopySelection;
  hasMasks: boolean;
  onClose: () => void;
  onConfirm: (selection: CopySelection) => void;
}

const ALL_OFF: CopySelection = {
  profile: false,
  exposure: false,
  tone: false,
  toneCurve: false,
  wb: false,
  color: false,
  effects: false,
  detail: false,
  optics: false,
  crop: false,
  masks: false,
};

const ALL_ON: CopySelection = {
  profile: true,
  exposure: true,
  tone: true,
  toneCurve: true,
  wb: true,
  color: true,
  effects: true,
  detail: true,
  optics: true,
  crop: true,
  masks: true,
};

const LOOK_ONLY: CopySelection = {
  ...ALL_OFF,
  profile: true,
  toneCurve: true,
  color: true,
  effects: true,
};

const TONE_ONLY: CopySelection = {
  ...ALL_OFF,
  exposure: true,
  tone: true,
  toneCurve: true,
};

const WB_ONLY: CopySelection = {
  ...ALL_OFF,
  wb: true,
};

export const CopySettingsModal: React.FC<CopySettingsModalProps> = ({
  open,
  initialSelection,
  hasMasks,
  onClose,
  onConfirm,
}) => {
  const [selection, setSelection] = useState<CopySelection>(initialSelection);

  useEffect(() => {
    if (open) {
      setSelection({ ...initialSelection });
    }
  }, [open, initialSelection]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const selectedCount = countCopySelection(selection);

  const toggle = (key: keyof CopySelection) => {
    setSelection((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  return (
    <div
      className="fixed inset-0 z-[60] bg-black/70 backdrop-blur-sm flex items-end sm:items-center justify-center sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-label="Choose settings to copy"
    >
      <div className="w-full sm:max-w-md max-h-[86dvh] bg-[#141416] border-t sm:border border-white/10 rounded-t-3xl sm:rounded-2xl flex flex-col overflow-hidden shadow-2xl">
        <div className="sm:hidden w-10 h-1 rounded-full bg-white/20 mx-auto mt-2.5 shrink-0" />

        <div className="shrink-0 px-4 pt-3 pb-2.5 border-b border-white/[0.08] flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-[#f4f4f5] tracking-tight">
              Copy edits
            </h2>
            <p className="text-xs text-[#8a8a93] mt-0.5">
              Choose which settings to copy
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close copy settings"
            className="min-w-[44px] min-h-[44px] -mr-2 rounded-xl text-[#a1a1aa] hover:text-white hover:bg-white/[0.08] flex items-center justify-center transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="shrink-0 px-4 pt-3 pb-2 flex items-center gap-1.5 overflow-x-auto">
          {[
            { label: 'All', preset: ALL_ON },
            { label: 'Look', preset: LOOK_ONLY },
            { label: 'Tone', preset: TONE_ONLY },
            { label: 'WB only', preset: WB_ONLY },
            { label: 'None', preset: ALL_OFF },
          ].map((item) => (
            <button
              key={item.label}
              type="button"
              onClick={() => setSelection({ ...item.preset })}
              className="shrink-0 min-h-[34px] px-3 rounded-lg bg-[#1c1c1f] hover:bg-[#27272b] border border-white/10 text-xs font-medium text-[#d4d4d8] hover:text-white transition-colors whitespace-nowrap"
            >
              {item.label}
            </button>
          ))}
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto px-4 pb-2">
          <div className="divide-y divide-white/[0.06] border-t border-b border-white/[0.06]">
            {COPY_SELECTION_FIELDS.map(({ key, label, description }) => {
              const checked = selection[key];
              const note = key === 'masks' && !hasMasks ? 'No masks on current photo' : description;
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => toggle(key)}
                  role="checkbox"
                  aria-checked={checked}
                  className="w-full min-h-[50px] py-2 flex items-center justify-between gap-3 text-left hover:bg-white/[0.02] transition-colors"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-[#f4f4f5]">{label}</p>
                    <p className="text-[11px] text-[#8a8a93] truncate">{note}</p>
                  </div>
                  <span
                    aria-hidden="true"
                    className={`w-6 h-6 rounded-md border flex items-center justify-center shrink-0 transition-colors ${
                      checked
                        ? 'bg-[#e85d2a] border-[#e85d2a] text-white'
                        : 'bg-transparent border-white/25 text-transparent'
                    }`}
                  >
                    <Check className="w-3.5 h-3.5 stroke-[2.5]" />
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="shrink-0 px-4 py-3 pb-safe border-t border-white/[0.08] bg-[#101012] grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] px-4 rounded-xl bg-[#1c1c1f] hover:bg-[#252529] border border-white/10 text-sm font-medium text-[#d4d4d8] hover:text-white transition-colors"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => onConfirm(selection)}
            disabled={selectedCount === 0}
            className="min-h-[44px] px-4 rounded-xl bg-[#e85d2a] hover:bg-[#f06d3d] text-white text-sm font-medium flex items-center justify-center gap-1.5 disabled:opacity-40 whitespace-nowrap tabular-nums transition-colors"
          >
            <Copy className="w-4 h-4" />
            Copy ({selectedCount})
          </button>
        </div>
      </div>
    </div>
  );
};
