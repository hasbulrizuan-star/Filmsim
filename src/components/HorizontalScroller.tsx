import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';

interface HorizontalScrollerProps {
  children: React.ReactNode;
  className?: string;
  scrollerClassName?: string;
  showArrows?: boolean;
  showScrollbar?: boolean;
  arrowVariant?: 'dark' | 'overlay';
  stepPx?: number;
  ariaLabel?: string;
}

/**
 * Windows 11 & desktop-friendly horizontal scroller:
 * - Vertical mouse wheel scrolls horizontally
 * - Click-and-drag horizontal panning (with click-safe threshold)
 * - Left / Right chevron scroll buttons + subtle overflow fades
 * - Thin darkroom scrollbar on fine-pointer desktop devices
 */
export const HorizontalScroller: React.FC<HorizontalScrollerProps> = ({
  children,
  className = '',
  scrollerClassName = '',
  showArrows = true,
  showScrollbar = false,
  arrowVariant = 'dark',
  stepPx = 200,
  ariaLabel,
}) => {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [canLeft, setCanLeft] = useState(false);
  const [canRight, setCanRight] = useState(false);
  const dragStateRef = useRef<{
    active: boolean;
    startX: number;
    startScrollLeft: number;
    moved: boolean;
  }>({ active: false, startX: 0, startScrollLeft: 0, moved: false });
  const suppressClickRef = useRef(false);

  const updateEdges = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const maxScroll = el.scrollWidth - el.clientWidth;
    setCanLeft(el.scrollLeft > 2);
    setCanRight(maxScroll - el.scrollLeft > 2);
  }, []);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    updateEdges();

    el.addEventListener('scroll', updateEdges, { passive: true });
    const ro = new ResizeObserver(updateEdges);
    ro.observe(el);
    if (el.firstElementChild) {
      Array.from(el.children).forEach((child) => ro.observe(child));
    }

    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) return;
      const maxScroll = el.scrollWidth - el.clientWidth;
      if (maxScroll <= 1) return;
      if (Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
      const delta = e.deltaMode === 1 ? e.deltaY * 32 : e.deltaMode === 2 ? e.deltaY * el.clientWidth : e.deltaY;
      const next = el.scrollLeft + delta;
      const atStart = el.scrollLeft <= 0 && delta < 0;
      const atEnd = el.scrollLeft >= maxScroll - 1 && delta > 0;
      if (atStart || atEnd) return;
      e.preventDefault();
      e.stopPropagation();
      el.scrollLeft = Math.max(0, Math.min(maxScroll, next));
    };

    el.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      el.removeEventListener('scroll', updateEdges);
      el.removeEventListener('wheel', onWheel);
      ro.disconnect();
    };
  }, [updateEdges, children]);

  const scrollByStep = (dir: -1 | 1) => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollBy({ left: dir * stepPx, behavior: 'smooth' });
  };

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType !== 'mouse' || e.button !== 0) return;
    const el = scrollRef.current;
    if (!el || el.scrollWidth <= el.clientWidth + 1) return;
    dragStateRef.current = {
      active: true,
      startX: e.clientX,
      startScrollLeft: el.scrollLeft,
      moved: false,
    };
    suppressClickRef.current = false;
  };

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const st = dragStateRef.current;
    if (!st.active) return;
    const dx = e.clientX - st.startX;
    if (Math.abs(dx) > 6) {
      st.moved = true;
      suppressClickRef.current = true;
      const el = scrollRef.current;
      if (el) {
        el.scrollLeft = st.startScrollLeft - dx;
      }
    }
  };

  const endDrag = () => {
    dragStateRef.current.active = false;
    if (suppressClickRef.current) {
      window.setTimeout(() => {
        suppressClickRef.current = false;
      }, 0);
    }
  };

  const onClickCapture = (e: React.MouseEvent<HTMLDivElement>) => {
    if (suppressClickRef.current) {
      e.preventDefault();
      e.stopPropagation();
      suppressClickRef.current = false;
    }
  };

  const arrowBtnClass =
    arrowVariant === 'overlay'
      ? 'bg-black/80 hover:bg-[#e85d2a] text-white border border-white/20 shadow-lg'
      : 'bg-[#1a1a1e]/95 hover:bg-[#e85d2a] text-[#e4e4e7] hover:text-white border border-white/15 shadow-md';

  const fadeLeftClass =
    arrowVariant === 'overlay'
      ? 'from-black/85 via-black/40 to-transparent'
      : 'from-[#141416] via-[#141416]/80 to-transparent';

  const fadeRightClass =
    arrowVariant === 'overlay'
      ? 'from-black/85 via-black/40 to-transparent'
      : 'from-[#141416] via-[#141416]/80 to-transparent';

  return (
    <div className={`relative group/hscroll min-w-0 ${className}`}>
      <div
        ref={scrollRef}
        aria-label={ariaLabel}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onPointerLeave={endDrag}
        onClickCapture={onClickCapture}
        className={`overflow-x-auto ${
          showScrollbar ? 'desktop-scrollbar' : 'no-scrollbar'
        } ${scrollerClassName}`}
      >
        {children}
      </div>

      {canLeft && (
        <div
          className={`pointer-events-none absolute inset-y-0 left-0 w-9 bg-gradient-to-r ${fadeLeftClass} flex items-center justify-start pl-0.5 rounded-l-xl`}
        >
          {showArrows && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                scrollByStep(-1);
              }}
              aria-label="Scroll left"
              title="Scroll left"
              className={`pointer-events-auto w-6 h-6 rounded-full flex items-center justify-center transition-colors ${arrowBtnClass}`}
            >
              <ChevronLeft className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      )}

      {canRight && (
        <div
          className={`pointer-events-none absolute inset-y-0 right-0 w-9 bg-gradient-to-l ${fadeRightClass} flex items-center justify-end pr-0.5 rounded-r-xl`}
        >
          {showArrows && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                scrollByStep(1);
              }}
              aria-label="Scroll right"
              title="Scroll right"
              className={`pointer-events-auto w-6 h-6 rounded-full flex items-center justify-center transition-colors ${arrowBtnClass}`}
            >
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      )}
    </div>
  );
};
