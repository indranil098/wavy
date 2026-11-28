import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';

/**
 * A shelf's scrolling row with hover arrows that page by one viewport.
 * Edge-aware via a ResizeObserver + scroll measure. The vertical wheel
 * scrolls the row (native non-passive handler).
 */
export function ShelfScroller({
  rowClassName,
  wheelMode = 'horizontal',
  children
}: {
  rowClassName?: string;
  /** 'native' leaves a tall row to the page wheel; Shift+wheel still pages it. */
  wheelMode?: 'horizontal' | 'native';
  children: ReactNode;
}) {
  const viewport = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ start: true, end: false });

  const measure = useCallback(() => {
    const el = viewport.current;
    if (!el) return;
    const start = el.scrollLeft <= 2;
    const end = el.scrollLeft + el.clientWidth >= el.scrollWidth - 2;
    // scroll fires every frame; only re-render the row when an arrow actually
    // changes state. Returning `prev` makes React skip the render entirely.
    setEdges((prev) => (prev.start === start && prev.end === end ? prev : { start, end }));
  }, []);

  useEffect(() => {
    measure();
    const el = viewport.current;
    if (!el) return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [measure]);

  const page = (direction: 1 | -1) => {
    const el = viewport.current;
    if (!el) return;
    el.scrollBy({ left: direction * el.clientWidth, behavior: 'smooth' });
  };

  const onWheel = useCallback((e: WheelEvent) => {
    const el = viewport.current;
    if (!el) return;
    if (el.scrollWidth <= el.clientWidth) return;
    if (wheelMode === 'native' && !e.shiftKey) return;
    if (Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
    el.scrollLeft += e.deltaY;
    e.preventDefault();
  }, [wheelMode]);

  useEffect(() => {
    const el = viewport.current;
    if (!el) return;
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [onWheel]);

  return (
    <div className="shelf-scroller">
      <button
        className="shelf-arrow shelf-arrow-start"
        aria-label="Previous page"
        disabled={edges.start}
        onClick={() => page(-1)}
      >
        ‹
      </button>
      <div ref={viewport} className={`shelf-viewport ${rowClassName ?? ''}`} onScroll={measure}>
        {children}
      </div>
      <button
        className="shelf-arrow shelf-arrow-end"
        aria-label="Next page"
        disabled={edges.end}
        onClick={() => page(1)}
      >
        ›
      </button>
    </div>
  );
}
