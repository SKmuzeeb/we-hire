import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/utils/cn";

/** Every grid shows 10 records per page. */
export const PAGE_SIZE = 10;

/** Page numbers to show: always first and last, the current page and its neighbours, "…" for gaps. */
function pageList(page: number, pageCount: number): (number | "…")[] {
  const keep = new Set(
    [1, pageCount, page - 1, page, page + 1].filter(
      (n) => n >= 1 && n <= pageCount,
    ),
  );
  const out: (number | "…")[] = [];
  let prev = 0;
  for (const n of [...keep].sort((a, b) => a - b)) {
    if (n - prev > 1) out.push("…");
    out.push(n);
    prev = n;
  }
  return out;
}

/** "Showing 11–20 of 34 interviews" with previous / page numbers / next. */
export function Pagination({
  page,
  pageSize = PAGE_SIZE,
  total,
  noun = "records",
  onPageChange,
  className,
}: {
  page: number;
  pageSize?: number;
  total: number;
  noun?: string;
  onPageChange: (page: number) => void;
  className?: string;
}) {
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  if (total === 0) return null;
  const from = (page - 1) * pageSize + 1;
  const to = Math.min(total, page * pageSize);
  return (
    <nav
      aria-label={`${noun} pages`}
      className={cn(
        "flex flex-wrap items-center justify-between gap-2 border-t border-border px-4 py-3 text-xs text-ink-muted",
        className,
      )}
    >
      <span className="tabular-nums">
        Showing {from}–{to} of {total} {noun}
      </span>
      {pageCount > 1 && (
        <div className="flex items-center gap-1">
          <Button
            variant="secondary"
            size="icon"
            className="size-8"
            aria-label="Previous page"
            disabled={page <= 1}
            onClick={() => onPageChange(page - 1)}
          >
            <ChevronLeft aria-hidden />
          </Button>
          {pageList(page, pageCount).map((n, i) =>
            n === "…" ? (
              <span key={`gap-${i}`} aria-hidden className="px-1">
                …
              </span>
            ) : (
              <Button
                key={n}
                variant={n === page ? "primary" : "ghost"}
                size="icon"
                className="size-8 tabular-nums"
                aria-label={`Page ${n}`}
                aria-current={n === page ? "page" : undefined}
                onClick={() => onPageChange(n)}
              >
                {n}
              </Button>
            ),
          )}
          <Button
            variant="secondary"
            size="icon"
            className="size-8"
            aria-label="Next page"
            disabled={page >= pageCount}
            onClick={() => onPageChange(page + 1)}
          >
            <ChevronRight aria-hidden />
          </Button>
        </div>
      )}
    </nav>
  );
}

/**
 * Client-side paging for a list the API returns in full. Polling refreshes keep the
 * current page (clamped if the list shrinks); a change of `resetKey` (filters) goes back to page 1.
 */
export function Paginated<T>({
  items,
  pageSize = PAGE_SIZE,
  noun,
  resetKey,
  footerClassName,
  children,
}: {
  items: readonly T[];
  pageSize?: number;
  noun?: string;
  resetKey?: unknown;
  footerClassName?: string;
  children: (pageItems: T[]) => ReactNode;
}) {
  const [page, setPage] = useState(1);
  useEffect(() => setPage(1), [resetKey]);
  const pageCount = Math.max(1, Math.ceil(items.length / pageSize));
  const current = Math.min(page, pageCount);
  const pageItems = useMemo(
    () => items.slice((current - 1) * pageSize, current * pageSize),
    [items, current, pageSize],
  );
  return (
    <>
      {children(pageItems)}
      <Pagination
        page={current}
        pageSize={pageSize}
        total={items.length}
        noun={noun}
        onPageChange={setPage}
        className={footerClassName}
      />
    </>
  );
}

/**
 * Lazy loading for long feeds in a scrolling panel: shows 10, then 10 more each
 * time the end of the list scrolls into view. A "Show more" button does the same
 * for keyboard users and browsers without IntersectionObserver.
 */
export function LazyList<T>({
  items,
  step = PAGE_SIZE,
  resetKey,
  children,
}: {
  items: readonly T[];
  step?: number;
  resetKey?: unknown;
  children: (visible: T[]) => ReactNode;
}) {
  const [count, setCount] = useState(step);
  const sentinel = useRef<HTMLDivElement>(null);
  useEffect(() => setCount(step), [resetKey, step]);
  const more = items.length > count;

  useEffect(() => {
    const el = sentinel.current;
    if (!more || !el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) setCount((c) => c + step);
    });
    io.observe(el);
    return () => io.disconnect();
  }, [more, step, count]);

  return (
    <>
      {children(items.slice(0, count) as T[])}
      {more && (
        <div ref={sentinel} className="flex justify-center py-2">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setCount((c) => c + step)}
          >
            Show more ({items.length - count} left)
          </Button>
        </div>
      )}
    </>
  );
}
