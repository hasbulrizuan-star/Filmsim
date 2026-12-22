import React, { useEffect, useRef, useState } from 'react';
import {
  getCachedMaskRaster,
  setCachedMaskRaster,
} from '../engine/smartMasking';
import {
  LinearMaskParams,
  MaskItem,
  RadialMaskParams,
} from '../engine/types';

export interface BrushToolSettings {
  mode: 'add' | 'erase';
  size: number; // 4..100 (% of shorter edge / 2)
  feather: number; // 0..100
  flow: number; // 10..100
}

interface MaskOverlayProps {
  visible: boolean;
  photoId: string;
  sourceWidth: number;
  sourceHeight: number;
  activeMask: MaskItem | null;
  brushSettings: BrushToolSettings;
  colorPickActive: boolean;
  onUpdateLinear: (params: LinearMaskParams, commit: boolean) => void;
  onUpdateRadial: (params: RadialMaskParams, commit: boolean) => void;
  onBrushStroke: (dataUrl?: string, commit?: boolean) => void;
  onPickColor: (normX: number, normY: number) => void;
}

const BRUSH_TEX_MAX = 384;

export const MaskOverlay: React.FC<MaskOverlayProps> = ({
  visible,
  photoId,
  sourceWidth,
  sourceHeight,
  activeMask,
  brushSettings,
  colorPickActive,
  onUpdateLinear,
  onUpdateRadial,
  onBrushStroke,
  onPickColor,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const brushCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const draggingRef = useRef<null | {
    kind: 'linear-0' | 'linear-1' | 'linear-mid' | 'radial-move' | 'radial-rx' | 'radial-ry' | 'radial-rot' | 'brush';
    startX: number;
    startY: number;
    origLinear?: LinearMaskParams;
    origRadial?: RadialMaskParams;
  }>(null);
  const lastBrushPtRef = useRef<{ x: number; y: number } | null>(null);
  const [cursorPt, setCursorPt] = useState<{ x: number; y: number } | null>(null);

  // Sync offscreen brush canvas whenever active brush mask changes
  useEffect(() => {
    if (!visible || !activeMask || activeMask.target !== 'brush') return;
    const scale = Math.min(1, BRUSH_TEX_MAX / Math.max(1, Math.max(sourceWidth, sourceHeight)));
    const bw = Math.max(64, Math.round(sourceWidth * scale));
    const bh = Math.max(64, Math.round(sourceHeight * scale));

    const c = document.createElement('canvas');
    c.width = bw;
    c.height = bh;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    if (ctx) {
      const cached = getCachedMaskRaster(photoId, activeMask.id);
      if (cached && cached.w > 0 && cached.h > 0) {
        const tmp = document.createElement('canvas');
        tmp.width = cached.w;
        tmp.height = cached.h;
        const tctx = tmp.getContext('2d');
        if (tctx) {
          const img = tctx.createImageData(cached.w, cached.h);
          for (let i = 0; i < cached.data.length; i++) {
            const v = cached.data[i];
            img.data[i * 4] = 255;
            img.data[i * 4 + 1] = 255;
            img.data[i * 4 + 2] = 255;
            img.data[i * 4 + 3] = v;
          }
          tctx.putImageData(img, 0, 0);
          ctx.drawImage(tmp, 0, 0, bw, bh);
        }
        tmp.width = 0;
        tmp.height = 0;
      }
    }
    brushCanvasRef.current = c;
    return () => {
      c.width = 0;
      c.height = 0;
      if (brushCanvasRef.current === c) brushCanvasRef.current = null;
    };
  }, [visible, photoId, activeMask?.id, activeMask?.target, sourceWidth, sourceHeight]);

  if (!visible || !activeMask) return null;

  const isBrush = activeMask.target === 'brush';
  const isLinear = activeMask.target === 'linear' && Boolean(activeMask.linear);
  const isRadial = activeMask.target === 'radial' && Boolean(activeMask.radial);
  const isInteractive = isBrush || isLinear || isRadial || colorPickActive;
  if (!isInteractive) return null;

  const getNormPt = (clientX: number, clientY: number) => {
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect || rect.width === 0 || rect.height === 0) return { x: 0.5, y: 0.5 };
    return {
      x: Math.max(0, Math.min(1, (clientX - rect.left) / rect.width)),
      y: Math.max(0, Math.min(1, (clientY - rect.top) / rect.height)),
    };
  };

  const stampBrush = (nx: number, ny: number, pressure = 1) => {
    const c = brushCanvasRef.current;
    if (!c) return;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    if (!ctx) return;

    const shortSide = Math.min(c.width, c.height);
    const radius = Math.max(2, (brushSettings.size / 100) * (shortSide * 0.28));
    const feather = Math.max(0, Math.min(1, brushSettings.feather / 100));
    const alpha = Math.max(0.05, Math.min(1, (brushSettings.flow / 100) * pressure));
    const cx = nx * c.width;
    const cy = ny * c.height;

    const innerR = radius * (1 - feather * 0.92);
    const grad = ctx.createRadialGradient(cx, cy, innerR, cx, cy, radius);
    grad.addColorStop(0, `rgba(255,255,255,${alpha})`);
    grad.addColorStop(1, 'rgba(255,255,255,0)');

    ctx.save();
    ctx.globalCompositeOperation =
      brushSettings.mode === 'erase' ? 'destination-out' : 'source-over';
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  };

  const flushBrushCache = (commit: boolean) => {
    const c = brushCanvasRef.current;
    if (!c) return;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    if (!ctx) return;
    const px = ctx.getImageData(0, 0, c.width, c.height).data;
    const out = new Uint8Array(c.width * c.height);
    for (let i = 0; i < out.length; i++) out[i] = px[i * 4 + 3];
    setCachedMaskRaster(photoId, activeMask.id, c.width, c.height, out);
    onBrushStroke(commit ? c.toDataURL('image/png') : undefined, commit);
  };

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    // Allow pinch-zoom on 2 fingers to bubble through cleanly
    if (!e.isPrimary) return;

    const pt = getNormPt(e.clientX, e.clientY);

    if (colorPickActive) {
      e.stopPropagation();
      onPickColor(pt.x, pt.y);
      return;
    }

    if (isBrush) {
      e.stopPropagation();
      e.currentTarget.setPointerCapture(e.pointerId);
      draggingRef.current = { kind: 'brush', startX: pt.x, startY: pt.y };
      lastBrushPtRef.current = pt;
      stampBrush(pt.x, pt.y, e.pressure > 0 ? Math.min(1, e.pressure * 1.15) : 1);
      flushBrushCache(false);
    }
  };

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const pt = getNormPt(e.clientX, e.clientY);
    if (isBrush || colorPickActive) {
      setCursorPt(pt);
    }

    const drag = draggingRef.current;
    if (!drag) return;
    e.stopPropagation();

    if (drag.kind === 'brush') {
      const prev = lastBrushPtRef.current ?? pt;
      const dist = Math.hypot(pt.x - prev.x, pt.y - prev.y);
      const step = Math.max(0.004, (brushSettings.size / 100) * 0.055);
      const steps = Math.max(1, Math.min(24, Math.ceil(dist / step)));
      const pVal = e.pressure > 0 ? Math.min(1, e.pressure * 1.15) : 1;
      for (let i = 1; i <= steps; i++) {
        const t = i / steps;
        stampBrush(prev.x + (pt.x - prev.x) * t, prev.y + (pt.y - prev.y) * t, pVal);
      }
      lastBrushPtRef.current = pt;
      flushBrushCache(false);
      return;
    }

    if (drag.origLinear && isLinear) {
      const o = drag.origLinear;
      const dx = pt.x - drag.startX;
      const dy = pt.y - drag.startY;
      if (drag.kind === 'linear-0') {
        onUpdateLinear({ ...o, x0: Math.max(0, Math.min(1, o.x0 + dx)), y0: Math.max(0, Math.min(1, o.y0 + dy)) }, false);
      } else if (drag.kind === 'linear-1') {
        onUpdateLinear({ ...o, x1: Math.max(0, Math.min(1, o.x1 + dx)), y1: Math.max(0, Math.min(1, o.y1 + dy)) }, false);
      } else if (drag.kind === 'linear-mid') {
        onUpdateLinear(
          {
            x0: Math.max(-0.2, Math.min(1.2, o.x0 + dx)),
            y0: Math.max(-0.2, Math.min(1.2, o.y0 + dy)),
            x1: Math.max(-0.2, Math.min(1.2, o.x1 + dx)),
            y1: Math.max(-0.2, Math.min(1.2, o.y1 + dy)),
          },
          false,
        );
      }
      return;
    }

    if (drag.origRadial && isRadial) {
      const o = drag.origRadial;
      const dx = pt.x - drag.startX;
      const dy = pt.y - drag.startY;
      if (drag.kind === 'radial-move') {
        onUpdateRadial(
          {
            ...o,
            cx: Math.max(0, Math.min(1, o.cx + dx)),
            cy: Math.max(0, Math.min(1, o.cy + dy)),
          },
          false,
        );
      } else if (drag.kind === 'radial-rx') {
        const d = Math.hypot(pt.x - o.cx, pt.y - o.cy);
        onUpdateRadial({ ...o, rx: Math.max(0.04, Math.min(1.2, d)) }, false);
      } else if (drag.kind === 'radial-ry') {
        const d = Math.hypot(pt.x - o.cx, pt.y - o.cy);
        onUpdateRadial({ ...o, ry: Math.max(0.04, Math.min(1.2, d)) }, false);
      } else if (drag.kind === 'radial-rot') {
        const ang = (Math.atan2(pt.y - o.cy, pt.x - o.cx) * 180) / Math.PI;
        onUpdateRadial({ ...o, angle: ang }, false);
      }
    }
  };

  const onPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = draggingRef.current;
    if (!drag) return;
    e.stopPropagation();
    draggingRef.current = null;
    lastBrushPtRef.current = null;
    if (drag.kind === 'brush') {
      flushBrushCache(true);
    } else if (isLinear && activeMask.linear) {
      onUpdateLinear(activeMask.linear, true);
    } else if (isRadial && activeMask.radial) {
      onUpdateRadial(activeMask.radial, true);
    }
  };

  const startHandleDrag = (
    e: React.PointerEvent<HTMLElement>,
    kind: NonNullable<typeof draggingRef.current>['kind'],
  ) => {
    e.stopPropagation();
    const pt = getNormPt(e.clientX, e.clientY);
    draggingRef.current = {
      kind,
      startX: pt.x,
      startY: pt.y,
      origLinear: activeMask.linear ? { ...activeMask.linear } : undefined,
      origRadial: activeMask.radial ? { ...activeMask.radial } : undefined,
    };
    try {
      containerRef.current?.setPointerCapture(e.pointerId);
    } catch {
      // Ignore capture errors
    }
  };

  const lin = activeMask.linear;
  const rad = activeMask.radial;
  const radAngle = rad ? (rad.angle * Math.PI) / 180 : 0;
  const rxPt = rad ? { x: rad.cx + Math.cos(radAngle) * rad.rx, y: rad.cy + Math.sin(radAngle) * rad.rx } : null;
  const ryPt = rad ? { x: rad.cx - Math.sin(radAngle) * rad.ry, y: rad.cy + Math.cos(radAngle) * rad.ry } : null;

  return (
    <div
      ref={containerRef}
      className={`absolute inset-0 z-10 ${
        colorPickActive
          ? 'cursor-crosshair'
          : isBrush
            ? 'cursor-none'
            : 'pointer-events-none'
      }`}
      style={{ touchAction: 'none' }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onPointerLeave={() => setCursorPt(null)}
    >
      {/* Brush cursor preview circle */}
      {isBrush && cursorPt && (
        <div
          className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 rounded-full border-2 shadow-[0_0_0_1px_rgba(0,0,0,0.75)]"
          style={{
            left: `${cursorPt.x * 100}%`,
            top: `${cursorPt.y * 100}%`,
            width: `${Math.max(12, brushSettings.size * 0.56)}px`,
            height: `${Math.max(12, brushSettings.size * 0.56)}px`,
            borderColor: brushSettings.mode === 'erase' ? '#f6b73c' : '#ffffff',
          }}
        />
      )}

      {/* Linear gradient interactive handles */}
      {isLinear && lin && (
        <>
          <svg className="absolute inset-0 w-full h-full pointer-events-none" viewBox="0 0 100 100" preserveAspectRatio="none">
            <line
              x1={lin.x0 * 100}
              y1={lin.y0 * 100}
              x2={lin.x1 * 100}
              y2={lin.y1 * 100}
              stroke="rgba(255,255,255,0.8)"
              strokeWidth="0.45"
              strokeDasharray="1.5 1.2"
            />
          </svg>
          <button
            type="button"
            aria-label="Drag gradient start"
            onPointerDown={(e) => startHandleDrag(e, 'linear-0')}
            className="pointer-events-auto absolute -translate-x-1/2 -translate-y-1/2 w-5 h-5 rounded-full bg-[#e85d2a] border-2 border-white shadow-lg cursor-grab active:cursor-grabbing"
            style={{ left: `${lin.x0 * 100}%`, top: `${lin.y0 * 100}%` }}
          />
          <button
            type="button"
            aria-label="Move entire linear gradient"
            onPointerDown={(e) => startHandleDrag(e, 'linear-mid')}
            className="pointer-events-auto absolute -translate-x-1/2 -translate-y-1/2 w-6 h-6 rounded-full bg-black/75 border-2 border-white/90 shadow-lg cursor-move"
            style={{
              left: `${((lin.x0 + lin.x1) / 2) * 100}%`,
              top: `${((lin.y0 + lin.y1) / 2) * 100}%`,
            }}
          />
          <button
            type="button"
            aria-label="Drag gradient end"
            onPointerDown={(e) => startHandleDrag(e, 'linear-1')}
            className="pointer-events-auto absolute -translate-x-1/2 -translate-y-1/2 w-5 h-5 rounded-full bg-white/25 border-2 border-white shadow-lg cursor-grab active:cursor-grabbing"
            style={{ left: `${lin.x1 * 100}%`, top: `${lin.y1 * 100}%` }}
          />
        </>
      )}

      {/* Radial gradient interactive ellipse + handles */}
      {isRadial && rad && rxPt && ryPt && (
        <>
          <svg className="absolute inset-0 w-full h-full pointer-events-none" viewBox="0 0 100 100" preserveAspectRatio="none">
            <ellipse
              cx={rad.cx * 100}
              cy={rad.cy * 100}
              rx={rad.rx * 100}
              ry={rad.ry * 100}
              transform={`rotate(${rad.angle} ${rad.cx * 100} ${rad.cy * 100})`}
              fill="none"
              stroke="rgba(255,255,255,0.88)"
              strokeWidth="0.45"
            />
            <ellipse
              cx={rad.cx * 100}
              cy={rad.cy * 100}
              rx={rad.rx * Math.max(0.05, 1 - rad.feather / 100) * 100}
              ry={rad.ry * Math.max(0.05, 1 - rad.feather / 100) * 100}
              transform={`rotate(${rad.angle} ${rad.cx * 100} ${rad.cy * 100})`}
              fill="none"
              stroke="rgba(255,255,255,0.45)"
              strokeWidth="0.35"
              strokeDasharray="1.4 1.2"
            />
          </svg>
          <button
            type="button"
            aria-label="Move radial gradient"
            onPointerDown={(e) => startHandleDrag(e, 'radial-move')}
            className="pointer-events-auto absolute -translate-x-1/2 -translate-y-1/2 w-6 h-6 rounded-full bg-[#e85d2a] border-2 border-white shadow-lg cursor-move"
            style={{ left: `${rad.cx * 100}%`, top: `${rad.cy * 100}%` }}
          />
          <button
            type="button"
            aria-label="Resize radial width"
            onPointerDown={(e) => startHandleDrag(e, 'radial-rx')}
            className="pointer-events-auto absolute -translate-x-1/2 -translate-y-1/2 w-4 h-4 rounded-full bg-white border border-black/50 shadow cursor-ew-resize"
            style={{ left: `${rxPt.x * 100}%`, top: `${rxPt.y * 100}%` }}
          />
          <button
            type="button"
            aria-label="Resize radial height"
            onPointerDown={(e) => startHandleDrag(e, 'radial-ry')}
            className="pointer-events-auto absolute -translate-x-1/2 -translate-y-1/2 w-4 h-4 rounded-full bg-white border border-black/50 shadow cursor-ns-resize"
            style={{ left: `${ryPt.x * 100}%`, top: `${ryPt.y * 100}%` }}
          />
        </>
      )}
    </div>
  );
};
