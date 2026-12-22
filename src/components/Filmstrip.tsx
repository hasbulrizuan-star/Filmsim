import React from 'react';
import { Plus, Trash2, X } from 'lucide-react';
import { PhotoItem, PhotoStatus } from '../engine/types';
import { HorizontalScroller } from './HorizontalScroller';

interface FilmstripProps {
  photos: PhotoItem[];
  activeId: string | null;
  onSelect: (id: string) => void;
  onRemove: (id: string) => void;
  onClearAll: () => void;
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
      return { text: 'Queued', tone: 'text-[#d4d4d8]' };
  }
}

export const Filmstrip: React.FC<FilmstripProps> = ({
  photos,
  activeId,
  onSelect,
  onRemove,
  onClearAll,
  onAddMore,
}) => {
  const activeIndex = photos.findIndex((p) => p.id === activeId);

  return (
    <div className="h-[82px] shrink-0 bg-[#101012] border-t border-white/[0.08] flex items-center gap-2 px-3">
      <button
        type="button"
        onClick={onAddMore}
        aria-label="Add more photos"
        title="Add photos"
        className="w-12 h-14 shrink-0 rounded-lg border border-dashed border-white/20 hover:border-[#e85d2a] text-[#a1a1aa] hover:text-[#f4f4f5] flex items-center justify-center transition-colors"
      >
        <Plus className="w-5 h-5" />
      </button>

      <HorizontalScroller
        showArrows
        showScrollbar
        stepPx={220}
        ariaLabel="Loaded photos"
        className="flex-1 min-w-0"
        scrollerClassName="flex items-center gap-2 py-1.5"
      >
        {photos.map((photo, idx) => {
          const isActive = photo.id === activeId;
          const badge = statusLabel(photo.status);
          return (
            <div
              key={photo.id}
              className={`relative w-14 h-14 shrink-0 rounded-lg overflow-hidden border transition-colors group ${
                isActive
                  ? 'border-[#e85d2a] ring-1 ring-[#e85d2a]'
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
                <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/90 via-black/60 to-transparent px-1 pt-2 pb-0.5 flex items-center justify-between">
                  <span className="font-mono text-[9px] text-white/75 tabular-nums">
                    {idx + 1}
                  </span>
                  <span className={`font-mono text-[9px] leading-none ${badge.tone}`}>
                    {badge.text}
                  </span>
                </div>
                {photo.isRaw && (
                  <span className="absolute top-0.5 left-0.5 bg-black/75 px-1 py-[1px] rounded text-[8px] font-mono text-amber-200 tracking-tight">
                    RAW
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

      <div className="shrink-0 flex items-center gap-1.5 pl-1 border-l border-white/[0.08]">
        <span className="font-mono text-[11px] text-[#8a8a93] tabular-nums hidden sm:inline px-1">
          {activeIndex >= 0 ? activeIndex + 1 : 0}/{photos.length}
        </span>
        <button
          type="button"
          onClick={onClearAll}
          aria-label="Clear all photos"
          title="Clear all"
          className="min-w-[40px] min-h-[40px] rounded-lg text-[#8a8a93] hover:text-red-400 hover:bg-white/[0.05] flex items-center justify-center transition-colors"
        >
          <Trash2 className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
};
