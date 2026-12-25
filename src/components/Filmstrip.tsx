import React, { useEffect, useRef } from 'react';
import { Check, Layers, Plus, X } from 'lucide-react';
import { PhotoItem, PhotoStatus } from '../engine/types';
import { HorizontalScroller } from './HorizontalScroller';

interface FilmstripProps {
  photos: PhotoItem[];
  activeId: string | null;
  selectedIds: Set<string>;
  onSelect: (id: string) => void;
  onRemove: (id: string) => void;
  onOpenBatch: () => void;
  onAddMore: () => void;
}

function statusLabel(status: PhotoStatus): { text: string; tone: string } {
  switch (status) {
    case 'auto-adjusted':
      return { text: 'Auto', tone: 'text-amber-300' };
    case 'processing':
      return { text: 'Busy', tone: 'text-sky-300' };
    case 'done':
      return { text: 'Done', tone: 'text-emerald-300' };
    case 'error':
      return { text: 'Error', tone: 'text-red-300' };
    case 'queued':
    default:
      return { text: '', tone: 'text-[#d4d4d8]' };
  }
}

export const Filmstrip: React.FC<FilmstripProps> = ({
  photos,
  activeId,
  selectedIds,
  onSelect,
  onRemove,
  onOpenBatch,
  onAddMore,
}) => {
  const activeIndex = photos.findIndex((p) => p.id === activeId);
  const itemRefs = useRef<Map<string, HTMLDivElement>>(new Map());

  // Auto-center active thumbnail when stepping through a large catalog
  useEffect(() => {
    if (!activeId) return;
    const el = itemRefs.current.get(activeId);
    if (el && typeof el.scrollIntoView === 'function') {
      el.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
    }
  }, [activeId]);

  const selCount = selectedIds.size;

  return (
    <div className="h-[78px] shrink-0 bg-[#101012] border-t border-white/[0.08] flex items-center gap-2 px-2.5 sm:px-3">
      <button
        type="button"
        onClick={onAddMore}
        aria-label="Add more photos"
        title="Add photos"
        className="w-11 h-14 shrink-0 rounded-lg border border-dashed border-white/20 hover:border-[#e85d2a] text-[#a1a1aa] hover:text-[#f4f4f5] flex items-center justify-center transition-colors"
      >
        <Plus className="w-5 h-5" />
      </button>

      <HorizontalScroller
        showArrows
        showScrollbar
        stepPx={240}
        ariaLabel="Loaded photos"
        className="flex-1 min-w-0"
        scrollerClassName="flex items-center gap-2 py-1.5"
      >
        {photos.map((photo, idx) => {
          const isActive = photo.id === activeId;
          const isSelected = selectedIds.has(photo.id);
          const badge = statusLabel(photo.status);
          return (
            <div
              key={photo.id}
              ref={(el) => {
                if (el) itemRefs.current.set(photo.id, el);
                else itemRefs.current.delete(photo.id);
              }}
              className={`relative w-14 h-14 shrink-0 rounded-lg overflow-hidden border transition-colors group ${
                isActive
                  ? 'border-[#e85d2a] ring-1 ring-[#e85d2a]'
                  : isSelected
                    ? 'border-amber-300/80'
                    : 'border-white/10 hover:border-white/30'
              }`}
            >
              <button
                type="button"
                onClick={() => onSelect(photo.id)}
                aria-label={`Select photo ${idx + 1}: ${photo.name}`}
                aria-current={isActive ? 'true' : undefined}
                className="w-full h-full block bg-[#1c1c1f] focus-visible:outline-none"
              >
                <img
                  src={photo.thumbUrl}
                  alt={photo.name}
                  className="w-full h-full object-cover"
                  draggable={false}
                />
                <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/90 via-black/55 to-transparent px-1 pt-2 pb-0.5 flex items-center justify-between">
                  <span className="font-mono text-[9px] text-white/80 tabular-nums">
                    {idx + 1}
                  </span>
                  {badge.text && (
                    <span className={`font-mono text-[9px] leading-none ${badge.tone}`}>
                      {badge.text}
                    </span>
                  )}
                </div>
                {photo.isRaw && (
                  <span className="absolute top-0.5 left-0.5 bg-black/75 px-1 py-[1px] rounded text-[8px] font-mono text-amber-200 tracking-tight">
                    RAW
                  </span>
                )}
                {isSelected && !isActive && (
                  <span
                    aria-hidden="true"
                    className="absolute top-0.5 right-0.5 w-4 h-4 rounded-full bg-[#e85d2a] text-white flex items-center justify-center"
                  >
                    <Check className="w-2.5 h-2.5 stroke-[3]" />
                  </span>
                )}
              </button>

              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onRemove(photo.id);
                }}
                aria-label={`Remove ${photo.name}`}
                title="Remove photo"
                className={`absolute top-0.5 right-0.5 w-5 h-5 rounded bg-black/75 hover:bg-red-600 text-white flex items-center justify-center transition-opacity ${
                  isActive ? 'opacity-100' : 'opacity-0 group-hover:opacity-100 focus-visible:opacity-100'
                }`}
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          );
        })}
      </HorizontalScroller>

      <div className="shrink-0 pl-1.5 border-l border-white/[0.08]">
        <button
          type="button"
          onClick={onOpenBatch}
          aria-label="Open batch studio"
          title="Batch select, sync & export"
          className={`min-h-[46px] px-2.5 sm:px-3 rounded-xl border flex flex-col items-center justify-center gap-0.5 transition-colors whitespace-nowrap tabular-nums ${
            selCount > 0
              ? 'bg-[#e85d2a]/20 border-[#e85d2a]/60 text-white'
              : 'bg-[#1c1c1f] hover:bg-[#252529] border-white/10 text-[#f4f4f5]'
          }`}
        >
          <span className="flex items-center gap-1 text-[11px] font-medium leading-none">
            <Layers className="w-3.5 h-3.5 text-[#e85d2a]" />
            Batch
          </span>
          <span className="font-mono text-[10px] text-[#a1a1aa] leading-none">
            {selCount > 0
              ? `${selCount} sel`
              : `${activeIndex >= 0 ? activeIndex + 1 : 0}/${photos.length}`}
          </span>
        </button>
      </div>
    </div>
  );
};
