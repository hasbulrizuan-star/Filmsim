import React, { useRef } from 'react';
import { aspectRatioValue } from '../engine/cropGeometry';
import { CropData } from '../engine/types';

interface CropOverlayProps {
  visible: boolean;
  crop: CropData;
  imageWidth: number;
  imageHeight: number;
  onChange: (next: CropData) => void;
  onCommit: () => void;
}

type HandleMode = 'move' | 'tl' | 'tr' | 'bl' | 'br';

export const CropOverlay: React.FC<CropOverlayProps> = ({
  visible,
  crop,
  imageWidth,
  imageHeight,
  onChange,
  onCommit,
}) => {
  const boxRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<{
    mode: HandleMode;
    startX: number;
    startY: number;
    startCrop: CropData;
    width: number;
    height: number;
  } | null>(null);

  if (!visible) return null;

  const startDrag = (mode: HandleMode, e: React.PointerEvent) => {
    e.stopPropagation();
    const el = boxRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    dragRef.current = {
      mode,
      startX: e.clientX,
      startY: e.clientY,
      startCrop: { ...crop },
      width: Math.max(1, rect.width),
      height: Math.max(1, rect.height),
    };
  };

  const onMove = (e: React.PointerEvent) => {
    const st = dragRef.current;
    if (!st) return;
    e.stopPropagation();
    const dx = (e.clientX - st.startX) / st.width;
    const dy = (e.clientY - st.startY) / st.height;
    const s = st.startCrop;
    const minSize = 0.14;

    if (st.mode === 'move') {
      const x = Math.max(0, Math.min(1 - s.w, s.x + dx));
      const y = Math.max(0, Math.min(1 - s.h, s.y + dy));
      onChange({ ...s, x, y });
      return;
    }

    let x = s.x;
    let y = s.y;
    let w = s.w;
    let h = s.h;

    if (st.mode === 'tl') {
      const nx = Math.max(0, Math.min(s.x + s.w - minSize, s.x + dx));
      const ny = Math.max(0, Math.min(s.y + s.h - minSize, s.y + dy));
      w = s.x + s.w - nx;
      h = s.y + s.h - ny;
      x = nx;
      y = ny;
    } else if (st.mode === 'tr') {
      const ny = Math.max(0, Math.min(s.y + s.h - minSize, s.y + dy));
      w = Math.max(minSize, Math.min(1 - s.x, s.w + dx));
      h = s.y + s.h - ny;
      y = ny;
    } else if (st.mode === 'bl') {
      const nx = Math.max(0, Math.min(s.x + s.w - minSize, s.x + dx));
      w = s.x + s.w - nx;
      h = Math.max(minSize, Math.min(1 - s.y, s.h + dy));
      x = nx;
    } else if (st.mode === 'br') {
      w = Math.max(minSize, Math.min(1 - s.x, s.w + dx));
      h = Math.max(minSize, Math.min(1 - s.y, s.h + dy));
    }

    const lockedRatio =
      crop.aspect === 'free' ? null : aspectRatioValue(crop.aspect, imageWidth, imageHeight);
    if (lockedRatio) {
      const imgRatio = imageWidth / Math.max(1, imageHeight);
      const normRatio = lockedRatio / imgRatio;
      const targetH = w / normRatio;
      if (y + targetH <= 1 && targetH >= minSize) {
        h = targetH;
      } else {
        h = Math.min(1 - y, Math.max(minSize, h));
        w = Math.min(1 - x, h * normRatio);
      }
    }

    onChange({ ...s, x, y, w, h });
  };

  const endDrag = (e: React.PointerEvent) => {
    if (!dragRef.current) return;
    dragRef.current = null;
    try {
      (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
    } catch {
      // Ignore
    }
    onCommit();
  };

  return (
    <div
      ref={boxRef}
      className="absolute inset-0 pointer-events-none select-none touch-none"
      onPointerMove={onMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
    >
      {/* Dimmed exterior mask */}
      <div
        className="absolute inset-0 bg-black/55"
        style={{
          clipPath: `polygon(
            0% 0%, 100% 0%, 100% 100%, 0% 100%,
            0% ${crop.y * 100}%,
            ${crop.x * 100}% ${crop.y * 100}%,
            ${crop.x * 100}% ${(crop.y + crop.h) * 100}%,
            ${(crop.x + crop.w) * 100}% ${(crop.y + crop.h) * 100}%,
            ${(crop.x + crop.w) * 100}% ${crop.y * 100}%,
            0% ${crop.y * 100}%
          )`,
        }}
      />

      {/* Interactive crop frame */}
      <div
        onPointerDown={(e) => startDrag('move', e)}
        className="pointer-events-auto absolute border border-white/90 cursor-move touch-none"
        style={{
          left: `${crop.x * 100}%`,
          top: `${crop.y * 100}%`,
          width: `${crop.w * 100}%`,
          height: `${crop.h * 100}%`,
        }}
      >
        {/* Rule of thirds */}
        <div className="pointer-events-none w-full h-full grid grid-cols-3 grid-rows-3 opacity-45">
          <div className="border-r border-b border-white/80" />
          <div className="border-r border-b border-white/80" />
          <div className="border-b border-white/80" />
          <div className="border-r border-b border-white/80" />
          <div className="border-r border-b border-white/80" />
          <div className="border-b border-white/80" />
          <div className="border-r border-white/80" />
          <div className="border-r border-white/80" />
          <div />
        </div>

        {/* Corner handles (large invisible hit targets for easy finger dragging) */}
        <div
          onPointerDown={(e) => startDrag('tl', e)}
          className="absolute -top-3 -left-3 w-8 h-8 flex items-start justify-start p-2 cursor-nwse-resize touch-none"
        >
          <span className="w-4 h-4 border-t-[3px] border-l-[3px] border-white block" />
        </div>
        <div
          onPointerDown={(e) => startDrag('tr', e)}
          className="absolute -top-3 -right-3 w-8 h-8 flex items-start justify-end p-2 cursor-nesw-resize touch-none"
        >
          <span className="w-4 h-4 border-t-[3px] border-r-[3px] border-white block" />
        </div>
        <div
          onPointerDown={(e) => startDrag('bl', e)}
          className="absolute -bottom-3 -left-3 w-8 h-8 flex items-end justify-start p-2 cursor-nesw-resize touch-none"
        >
          <span className="w-4 h-4 border-b-[3px] border-l-[3px] border-white block" />
        </div>
        <div
          onPointerDown={(e) => startDrag('br', e)}
          className="absolute -bottom-3 -right-3 w-8 h-8 flex items-end justify-end p-2 cursor-nwse-resize touch-none"
        >
          <span className="w-4 h-4 border-b-[3px] border-r-[3px] border-white block" />
        </div>
      </div>
    </div>
  );
};
