import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';

/**
 * A shelf's scrolling row with hover arrows that page by one viewport.
 * Edge-aware via a ResizeObserver + scroll measure.
 *
 * The vertical wheel is deliberately left to the page: an earlier version
 * translated it into scrollLeft and called preventDefault(), which turned every
 * shelf into a dead zone — the page stopped scrolling whenever the cursor was
 * over a row, and stayed stuck at the row's end. Horizontal paging is the
 * trackpad's own deltaX, Shift+wheel (Chromium's axis swap), or the arrows.
 */
export function ShelfScroller({
  rowClassName,
  children
}: {
  rowClassName?: string;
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
