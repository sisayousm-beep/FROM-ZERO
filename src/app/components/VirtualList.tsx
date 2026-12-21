import { useEffect, useRef, useState, type ReactNode } from 'react';

/**
 * Renders only the rows that are visible (listings can be thousands of
 * lines long). Rows have a fixed height.
 */
export function VirtualList({
  count,
  rowHeight = 20,
  render,
  scrollTo,
  className,
  header,
  scrollKey,
  onView,
}: {
  count: number;
  rowHeight?: number;
  render: (i: number) => ReactNode;
  /** Bring this row into view when it changes. */
  scrollTo?: number | null;
  className?: string;
  header?: ReactNode;
  /** Change this to scroll to `scrollTo` again even if the row number did not change. */
  scrollKey?: number;
  /** Told which rows are on screen (first, last exclusive) whenever that changes. */
  onView?: (first: number, last: number) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [top, setTop] = useState(0);
  const [h, setH] = useState(400);
  useEffect(() => {
    const el = ref.current!;
    const ro = new ResizeObserver(() => setH(el.clientHeight));
    ro.observe(el);
    setH(el.clientHeight);
    return () => ro.disconnect();
  }, []);
  useEffect(() => {
    const el = ref.current;
    if (!el || scrollTo === null || scrollTo === undefined || scrollTo < 0) return;
    const y = scrollTo * rowHeight;
    if (y < el.scrollTop || y > el.scrollTop + el.clientHeight - rowHeight * 2) el.scrollTop = Math.max(0, y - el.clientHeight / 3);
  }, [scrollTo, rowHeight, scrollKey]);
  const visFirst = Math.floor(top / rowHeight);
  const visLast = Math.min(count, Math.ceil((top + h) / rowHeight));
  useEffect(() => onView?.(visFirst, visLast), [visFirst, visLast, onView]);
  const first = Math.max(0, Math.floor(top / rowHeight) - 10);
  const last = Math.min(count, Math.ceil((top + h) / rowHeight) + 10);
  const rows: ReactNode[] = [];
  for (let i = first; i < last; i++) rows.push(render(i));
  return (
    <div ref={ref} className={'vlist ' + (className ?? '')} onScroll={(e) => setTop((e.target as HTMLDivElement).scrollTop)}>
      {header}
      <div style={{ height: count * rowHeight, position: 'relative' }}>
        <div style={{ position: 'absolute', top: first * rowHeight, left: 0, right: 0 }}>{rows}</div>
      </div>
    </div>
  );
}
