import React, { useMemo, useRef, useState } from 'react';
import { RotateCcw } from 'lucide-react';
import { buildCurveLut256 } from '../engine/toneCurve';
import { CurveChannel, CurvePoint, isToneCurveIdentity, ToneCurveData } from '../engine/types';

interface ToneCurveEditorProps {
  curve: ToneCurveData;
  onChange: (next: ToneCurveData) => void;
  onCommit: () => void;
}

const CHANNELS: Array<{ id: CurveChannel; label: string; stroke: string; activeBg: string }> = [
  { id: 'rgb', label: 'RGB', stroke: '#f4f4f5', activeBg: 'bg-white/15 text-white' },
  { id: 'r', label: 'R', stroke: '#ef5350', activeBg: 'bg-red-500/25 text-red-200' },
  { id: 'g', label: 'G', stroke: '#66bb6a', activeBg: 'bg-emerald-500/25 text-emerald-200' },
  { id: 'b', label: 'B', stroke: '#42a5f5', activeBg: 'bg-sky-500/25 text-sky-200' },
];

const SIZE = 220;

export const ToneCurveEditor: React.FC<ToneCurveEditorProps> = ({
  curve,
  onChange,
  onCommit,
}) => {
  const [channel, setChannel] = useState<CurveChannel>('rgb');
  const svgRef = useRef<SVGSVGElement | null>(null);
  const dragIdxRef = useRef<number | null>(null);
  const lastTapRef = useRef<{ idx: number; time: number } | null>(null);

  const points = curve[channel] ?? [[0, 0], [1, 1]];
  const chMeta = CHANNELS.find((c) => c.id === channel)!;

  const polyline = useMemo(() => {
    const lut = buildCurveLut256(points);
    const step = 4;
    const coords: string[] = [];
    for (let i = 0; i < 256; i += step) {
      const x = (i / 255) * SIZE;
      const y = (1 - lut[i] / 255) * SIZE;
      coords.push(`${x.toFixed(1)},${y.toFixed(1)}`);
    }
    coords.push(`${SIZE},${((1 - lut[255] / 255) * SIZE).toFixed(1)}`);
    return coords.join(' ');
  }, [points]);

  const toNorm = (clientX: number, clientY: number): CurvePoint => {
    const rect = svgRef.current!.getBoundingClientRect();
    const x = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
    const y = Math.max(0, Math.min(1, 1 - (clientY - rect.top) / Math.max(1, rect.height)));
    return [x, y];
  };

  const setChannelPoints = (nextPts: CurvePoint[]) => {
    onChange({
      ...curve,
      [channel]: nextPts.sort((a, b) => a[0] - b[0]),
    });
  };

  const handlePointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    e.stopPropagation();
    const [nx, ny] = toNorm(e.clientX, e.clientY);

    // Hit-test existing point first
    let foundIdx = -1;
    let bestDist = 0.085;
    points.forEach(([px, py], i) => {
      const d = Math.hypot(px - nx, py - ny);
      if (d < bestDist) {
        bestDist = d;
        foundIdx = i;
      }
    });

    if (foundIdx >= 0) {
      // Double-tap interior point removes it
      const now = performance.now();
      const prev = lastTapRef.current;
      if (
        prev &&
        prev.idx === foundIdx &&
        now - prev.time < 320 &&
        points.length > 2 &&
        foundIdx > 0 &&
        foundIdx < points.length - 1
      ) {
        lastTapRef.current = null;
        const removed = points.filter((_, i) => i !== foundIdx);
        setChannelPoints(removed);
        onCommit();
        return;
      }
      lastTapRef.current = { idx: foundIdx, time: now };
      dragIdxRef.current = foundIdx;
    } else if (points.length < 8) {
      const next = [...points, [nx, ny] as CurvePoint].sort((a, b) => a[0] - b[0]);
      const insertedIdx = next.findIndex((p) => p[0] === nx && p[1] === ny);
      dragIdxRef.current = insertedIdx >= 0 ? insertedIdx : null;
      setChannelPoints(next);
    }

    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const idx = dragIdxRef.current;
    if (idx === null) return;
    e.stopPropagation();
    const [nx, ny] = toNorm(e.clientX, e.clientY);
    const next = points.map((p): CurvePoint => [p[0], p[1]]);
    if (!next[idx]) return;

    if (idx === 0) {
      next[idx] = [Math.min(0.4, nx), ny];
    } else if (idx === next.length - 1) {
      next[idx] = [Math.max(0.6, nx), ny];
    } else {
      const minX = next[idx - 1][0] + 0.03;
      const maxX = next[idx + 1][0] - 0.03;
      next[idx] = [Math.max(minX, Math.min(maxX, nx)), ny];
    }
    onChange({ ...curve, [channel]: next });
  };

  const handlePointerUp = (e: React.PointerEvent<SVGSVGElement>) => {
    if (dragIdxRef.current === null) return;
    dragIdxRef.current = null;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore
    }
    onCommit();
  };

  const handleResetChannel = () => {
    if (isToneCurveIdentity(points)) return;
    onChange({ ...curve, [channel]: [[0, 0], [1, 1]] });
    onCommit();
  };

  return (
    <div className="space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <div className="inline-flex items-center gap-1 p-0.5 rounded-lg bg-[#0b0b0c] border border-white/[0.08]">
          {CHANNELS.map((c) => (
            <button
              key={c.id}
              type="button"
              onClick={() => setChannel(c.id)}
              aria-pressed={channel === c.id}
              className={`min-h-[30px] min-w-[38px] px-2 rounded-md text-[11px] font-medium transition-colors ${
                channel === c.id ? c.activeBg : 'text-[#8a8a93] hover:text-white'
              }`}
            >
              {c.label}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={handleResetChannel}
          className="min-h-[30px] px-2.5 rounded-lg text-[11px] text-[#a1a1aa] hover:text-white hover:bg-white/[0.06] flex items-center gap-1 transition-colors"
        >
          <RotateCcw className="w-3 h-3" />
          Reset
        </button>
      </div>

      <div className="w-full max-w-[260px] mx-auto aspect-square rounded-xl bg-[#0b0b0c] border border-white/10 p-2 touch-none">
        <svg
          ref={svgRef}
          viewBox={`0 0 ${SIZE} ${SIZE}`}
          className="w-full h-full overflow-visible cursor-crosshair touch-none"
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
        >
          {/* Quarter grid */}
          {[0.25, 0.5, 0.75].map((t) => (
            <React.Fragment key={t}>
              <line
                x1={t * SIZE}
                y1={0}
                x2={t * SIZE}
                y2={SIZE}
                stroke="rgba(255,255,255,0.08)"
                strokeWidth="1"
              />
              <line
                x1={0}
                y1={t * SIZE}
                x2={SIZE}
                y2={t * SIZE}
                stroke="rgba(255,255,255,0.08)"
                strokeWidth="1"
              />
            </React.Fragment>
          ))}

          {/* Identity diagonal */}
          <line
            x1={0}
            y1={SIZE}
            x2={SIZE}
            y2={0}
            stroke="rgba(255,255,255,0.16)"
            strokeDasharray="3 3"
            strokeWidth="1"
          />

          {/* Smooth spline */}
          <polyline
            fill="none"
            stroke={chMeta.stroke}
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
            points={polyline}
          />

          {/* Draggable handles */}
          {points.map(([px, py], i) => (
            <circle
              key={`${channel}-${i}`}
              cx={px * SIZE}
              cy={(1 - py) * SIZE}
              r={6.5}
              fill="#0b0b0c"
              stroke={chMeta.stroke}
              strokeWidth="2.2"
            />
          ))}
        </svg>
      </div>
      <p className="text-[11px] text-[#8a8a93] text-center">
        Tap line to add point · double-tap point to remove
      </p>
    </div>
  );
};
