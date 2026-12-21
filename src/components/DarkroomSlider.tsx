import React, { useRef, useState } from 'react';

interface DarkroomSliderProps {
  id: string;
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  defaultValue?: number;
  formatValue?: (v: number) => string;
  centered?: boolean;
  trackGradient?: string;
  onChange: (value: number) => void;
  onCommit?: () => void;
  disabled?: boolean;
}

const DOUBLE_TAP_MS = 320;
const DOUBLE_TAP_DIST_PX = 32;

export const DarkroomSlider: React.FC<DarkroomSliderProps> = ({
  id,
  label,
  value,
  min,
  max,
  step = 1,
  defaultValue = 0,
  formatValue,
  centered = false,
  trackGradient,
  onChange,
  onCommit,
  disabled = false,
}) => {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const [dragging, setDragging] = useState(false);

  const dragRef = useRef<{
    pointerId: number;
    mode: 'thumb' | 'track';
    startX: number;
    startValue: number;
    width: number;
    lastValue: number;
  } | null>(null);

  const lastTapRef = useRef<{ time: number; x: number; y: number } | null>(null);

  const span = max - min || 1;
  const pct = Math.max(0, Math.min(100, ((value - min) / span) * 100));
  const zeroPct = Math.max(0, Math.min(100, ((defaultValue - min) / span) * 100));
  const fillLeft = centered ? Math.min(pct, zeroPct) : 0;
  const fillWidth = centered ? Math.abs(pct - zeroPct) : pct;
  const isModified = Math.abs(value - defaultValue) > step * 0.01;
  const display = formatValue ? formatValue(value) : `${value}`;

  const decimals = (step.toString().split('.')[1] || '').length;

  const snap = (raw: number): number => {
    const clamped = Math.max(min, Math.min(max, raw));
    const snapped = Math.round((clamped - min) / step) * step + min;
    return Number(Math.max(min, Math.min(max, snapped)).toFixed(decimals));
  };

  const resetToDefault = () => {
    if (disabled) return;
    if (Math.abs(value - defaultValue) > step * 0.001) {
      onChange(defaultValue);
      onCommit?.();
      try {
        navigator.vibrate?.(8);
      } catch {
        // Ignore unsupported haptics
      }
    }
  };

  const registerTap = (x: number, y: number) => {
    const now = performance.now();
    const prev = lastTapRef.current;
    if (
      prev &&
      now - prev.time < DOUBLE_TAP_MS &&
      Math.hypot(x - prev.x, y - prev.y) < DOUBLE_TAP_DIST_PX
    ) {
      lastTapRef.current = null;
      resetToDefault();
      return true;
    }
    lastTapRef.current = { time: now, x, y };
    return false;
  };

  const valueFromClientX = (clientX: number): number => {
    const el = trackRef.current;
    if (!el) return value;
    const rect = el.getBoundingClientRect();
    const w = Math.max(1, rect.width);
    return snap(min + ((clientX - rect.left) / w) * span);
  };

  // Thumb handle: static touch-action: none -> instant 1:1 silky drag on both Android & desktop!
  const handleThumbDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (disabled) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.stopPropagation();

    const width = Math.max(1, trackRef.current?.getBoundingClientRect().width ?? 1);
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = {
      pointerId: e.pointerId,
      mode: 'thumb',
      startX: e.clientX,
      startValue: value,
      width,
      lastValue: value,
    };
    setDragging(true);
  };

  const handleThumbMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const st = dragRef.current;
    if (!st || st.pointerId !== e.pointerId || st.mode !== 'thumb') return;
    e.stopPropagation();

    const dx = e.clientX - st.startX;
    const next = snap(st.startValue + (dx / st.width) * span);
    if (next !== st.lastValue) {
      st.lastValue = next;
      onChange(next);
    }
  };

  const handleThumbUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const st = dragRef.current;
    if (!st || st.pointerId !== e.pointerId) return;
    e.stopPropagation();
    const moved = Math.abs(e.clientX - st.startX) > 4;
    dragRef.current = null;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore if not captured
    }
    setDragging(false);

    if (moved) {
      onCommit?.();
    } else if (e.pointerType === 'touch') {
      registerTap(e.clientX, e.clientY);
    }
  };

  // Track area outside thumb: static touch-action: pan-y -> NEVER steals mobile scroll!
  // On desktop mouse, clicking/dragging anywhere on the track seeks smoothly.
  // On mobile touch, single-tap does NOT jump the slider; double-tap resets it.
  const handleTrackDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (disabled) return;
    if (e.pointerType === 'touch') {
      return;
    }
    if (e.button !== 0) return;

    const width = Math.max(1, e.currentTarget.getBoundingClientRect().width);
    const next = valueFromClientX(e.clientX);
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = {
      pointerId: e.pointerId,
      mode: 'track',
      startX: e.clientX,
      startValue: next,
      width,
      lastValue: next,
    };
    setDragging(true);
    if (next !== value) onChange(next);
  };

  const handleTrackMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const st = dragRef.current;
    if (!st || st.pointerId !== e.pointerId || st.mode !== 'track') return;
    const next = valueFromClientX(e.clientX);
    if (next !== st.lastValue) {
      st.lastValue = next;
      onChange(next);
    }
  };

  const handleTrackUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'touch') {
      registerTap(e.clientX, e.clientY);
      return;
    }
    const st = dragRef.current;
    if (!st || st.pointerId !== e.pointerId) return;
    dragRef.current = null;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore if not captured
    }
    setDragging(false);
    onCommit?.();
  };

  const handleCancel = (e: React.PointerEvent<HTMLDivElement>) => {
    const st = dragRef.current;
    if (!st || st.pointerId !== e.pointerId) return;
    dragRef.current = null;
    setDragging(false);
    onCommit?.();
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (disabled) return;
    const mult = e.shiftKey ? 10 : 1;
    let next: number | null = null;
    if (e.key === 'ArrowRight' || e.key === 'ArrowUp') next = snap(value + step * mult);
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') next = snap(value - step * mult);
    else if (e.key === 'Home') next = min;
    else if (e.key === 'End') next = max;
    else if (e.key === 'Backspace' || e.key === 'Delete') next = defaultValue;

    if (next !== null) {
      e.preventDefault();
      if (next !== value) {
        onChange(next);
        onCommit?.();
      }
    }
  };

  return (
    <div className={`select-none ${disabled ? 'opacity-45 pointer-events-none' : ''}`}>
      <div className="flex items-center justify-between gap-2 mb-0.5">
        <label
          htmlFor={id}
          onDoubleClick={resetToDefault}
          title="Double-tap or double-click to reset"
          className="text-[13px] font-medium text-[#d4d4d8] tracking-[0.005em] cursor-pointer py-0.5"
        >
          {label}
        </label>
        <button
          type="button"
          onClick={resetToDefault}
          onDoubleClick={resetToDefault}
          title={isModified ? `Reset ${label} to default` : 'Double-tap slider to reset'}
          className={`font-mono text-[12px] tabular-nums transition-colors py-0.5 ${
            isModified
              ? 'text-[#f4f4f5] hover:text-[#e85d2a]'
              : 'text-[#8a8a93]'
          }`}
        >
          {display}
        </button>
      </div>

      {/* Track zone: static touch-action: pan-y so vertical scrolling on Android NEVER drags sliders */}
      <div
        ref={trackRef}
        id={id}
        role="slider"
        tabIndex={disabled ? -1 : 0}
        aria-label={label}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={value}
        aria-valuetext={display}
        onPointerDown={handleTrackDown}
        onPointerMove={handleTrackMove}
        onPointerUp={handleTrackUp}
        onPointerCancel={handleCancel}
        onDoubleClick={resetToDefault}
        onKeyDown={handleKeyDown}
        className="relative flex items-center h-9 cursor-pointer outline-none group focus-visible:ring-1 focus-visible:ring-[#e85d2a]/60 rounded-lg touch-pan-y"
      >
        {/* Rail */}
        <div
          className={`absolute left-0 right-0 rounded-full pointer-events-none ${
            trackGradient ? 'h-[4px]' : 'h-[3px] bg-white/[0.12]'
          }`}
          style={trackGradient ? { background: trackGradient } : undefined}
        />

        {/* Center notch for bipolar sliders */}
        {centered && (
          <div
            className={`absolute w-[1.5px] h-3 pointer-events-none -translate-x-1/2 ${
              trackGradient ? 'bg-black/60 shadow-[0_0_0_1px_rgba(255,255,255,0.45)]' : 'bg-white/30'
            }`}
            style={{ left: `${zeroPct}%` }}
          />
        )}

        {/* Active fill */}
        {!trackGradient && (
          <div
            className="absolute h-[3px] rounded-full bg-[#e85d2a] pointer-events-none"
            style={{ left: `${fillLeft}%`, width: `${fillWidth}%` }}
          />
        )}

        {/* Dedicated 44x36 thumb grab handle with STATIC touch-action: none (no Android pointercancel!) */}
        <div
          onPointerDown={handleThumbDown}
          onPointerMove={handleThumbMove}
          onPointerUp={handleThumbUp}
          onPointerCancel={handleCancel}
          onDoubleClick={(e) => {
            e.stopPropagation();
            resetToDefault();
          }}
          className="absolute -translate-x-1/2 w-[44px] h-[36px] flex items-center justify-center touch-none cursor-grab active:cursor-grabbing z-10"
          style={{ left: `${pct}%` }}
        >
          <span
            className={`w-[20px] h-[20px] rounded-full bg-[#f4f4f5] border-2 border-[#0b0b0c] shadow-[0_1px_4px_rgba(0,0,0,0.65),0_0_0_1px_rgba(255,255,255,0.22)] pointer-events-none transition-transform duration-100 ${
              dragging
                ? 'scale-[1.22] bg-white ring-4 ring-[#e85d2a]/35'
                : 'group-hover:scale-[1.08]'
            }`}
          />
        </div>
      </div>
    </div>
  );
};
