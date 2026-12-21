import React, { useRef } from 'react';
import { RotateCcw } from 'lucide-react';
import { GradeWheel } from '../engine/types';
import { DarkroomSlider } from './DarkroomSlider';

interface ColorWheelProps {
  label: string;
  value: GradeWheel;
  onChange: (next: GradeWheel) => void;
  onCommit: () => void;
}

export const ColorWheel: React.FC<ColorWheelProps> = ({
  label,
  value,
  onChange,
  onCommit,
}) => {
  const wheelRef = useRef<HTMLDivElement | null>(null);
  const draggingRef = useRef(false);

  const updateFromPointer = (clientX: number, clientY: number) => {
    const el = wheelRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const maxR = Math.max(1, rect.width / 2 - 4);
    const dx = clientX - cx;
    const dy = clientY - cy;
    const dist = Math.min(maxR, Math.hypot(dx, dy));
    const sat = Math.round((dist / maxR) * 100);
    const rad = Math.atan2(dy, dx);
    const deg = Math.round(((rad * 180) / Math.PI + 360) % 360);
    onChange({ ...value, h: deg, s: sat });
  };

  const handleDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    draggingRef.current = true;
    e.currentTarget.setPointerCapture(e.pointerId);
    updateFromPointer(e.clientX, e.clientY);
  };

  const handleMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    e.stopPropagation();
    updateFromPointer(e.clientX, e.clientY);
  };

  const handleUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    draggingRef.current = false;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore
    }
    onCommit();
  };

  const rad = (value.h * Math.PI) / 180;
  const rPct = (value.s / 100) * 44;
  const puckX = 50 + Math.cos(rad) * rPct;
  const puckY = 50 + Math.sin(rad) * rPct;

  const isEdited = value.s > 0.5 || Math.abs(value.l) > 0.5;

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs font-medium text-[#e4e4e7]">
          <span>{label}</span>
          <span className="font-mono text-[10px] text-[#8a8a93] tabular-nums">
            {value.s > 0 ? `${value.h}° · ${value.s}%` : 'Neutral'}
          </span>
        </div>
        {isEdited && (
          <button
            type="button"
            onClick={() => {
              onChange({ h: value.h, s: 0, l: 0 });
              onCommit();
            }}
            className="text-[11px] text-[#a1a1aa] hover:text-white flex items-center gap-1"
          >
            <RotateCcw className="w-3 h-3" />
            Reset
          </button>
        )}
      </div>

      <div
        ref={wheelRef}
        onPointerDown={handleDown}
        onPointerMove={handleMove}
        onPointerUp={handleUp}
        onPointerCancel={handleUp}
        onDoubleClick={() => {
          onChange({ ...value, s: 0 });
          onCommit();
        }}
        className="relative w-32 h-32 mx-auto rounded-full touch-none cursor-crosshair border border-white/15"
        style={{
          background:
            'radial-gradient(circle, rgba(24,24,27,1) 0%, rgba(24,24,27,0.35) 55%, rgba(24,24,27,0) 100%), conic-gradient(from 90deg, #ef4444, #f59e0b, #eab308, #22c55e, #06b6d4, #3b82f6, #8b5cf6, #ec4899, #ef4444)',
        }}
      >
        <span className="pointer-events-none absolute inset-0 rounded-full flex items-center justify-center">
          <span className="w-1 h-1 rounded-full bg-white/40" />
        </span>
        <span
          className="pointer-events-none absolute w-4 h-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white shadow-[0_1px_5px_rgba(0,0,0,0.85)]"
          style={{
            left: `${puckX}%`,
            top: `${puckY}%`,
            backgroundColor: value.s > 0 ? `hsl(${value.h}, ${Math.max(25, value.s)}%, 55%)` : '#27272a',
          }}
        />
      </div>

      <DarkroomSlider
        id={`grade-l-${label.toLowerCase()}`}
        label="Luminance"
        value={value.l}
        min={-100}
        max={100}
        step={1}
        defaultValue={0}
        centered
        formatValue={(v) => `${v > 0 ? '+' : ''}${Math.round(v)}`}
        onChange={(l) => onChange({ ...value, l })}
        onCommit={onCommit}
      />
    </div>
  );
};
