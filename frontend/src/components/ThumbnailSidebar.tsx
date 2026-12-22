import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronRight, LayoutGrid, ListTree, X } from 'lucide-react';

interface ThumbnailSidebarProps {
  pdf: any; // pdfjs PDFDocumentProxy
  totalPages: number;
  currentPage: number;
  onPageSelect: (page: number) => void;
  /** Follows a table-of-contents entry */
  onNavigateDest: (dest: unknown) => void;
  onClose: () => void;
  darkMode: boolean;
}

// Polyfill requestIdleCallback for Safari/older browsers
const scheduleIdle =
  typeof window !== 'undefined' && 'requestIdleCallback' in window
    ? (cb: () => void) => (window as any).requestIdleCallback(cb, { timeout: 2000 })
    : (cb: () => void) => setTimeout(cb, 32);

// Head start for the page being read, which shares the PDF worker with the thumbnails
const START_DELAY_MS = 500;

// Rendered thumbnails per document (a few KB each), kept while the document is open
const thumbnailCache = new WeakMap<object, Map<number, string>>();

function cacheFor(pdf: object): Map<number, string> {
  let cache = thumbnailCache.get(pdf);
  if (!cache) thumbnailCache.set(pdf, (cache = new Map()));
  return cache;
}

/**
 * Renders thumbnails one at a time, the most recently requested first. Requests for
 * thumbnails that were scrolled past are withdrawn before any work is done on them.
 */
class ThumbnailQueue {
  private pending = new Map<number, (url: string) => void>();
  private running = false;
  private closed = false;
  private started = false;

  constructor(private pdf: any) {}

  start() {
    this.started = true;
    this.next();
  }

  request(page: number, onReady: (url: string) => void) {
    this.pending.set(page, onReady);
    this.next();
  }

  withdraw(page: number) {
    this.pending.delete(page);
  }

  close() {
    this.closed = true;
    this.pending.clear();
  }

  private next() {
    if (!this.started || this.running || this.closed || this.pending.size === 0) return;
    this.running = true;
    scheduleIdle(async () => {
      const job = [...this.pending].pop();
      if (job && !this.closed) {
        const [pageNum, onReady] = job;
        this.pending.delete(pageNum);
        try {
          const url = await this.render(pageNum);
          cacheFor(this.pdf).set(pageNum, url);
          onReady(url);
        } catch {
          // The blank placeholder stays; scrolling back requests it again
        }
      }
      this.running = false;
      this.next();
    });
  }

  private async render(pageNum: number): Promise<string> {
    const page = await this.pdf.getPage(pageNum);
    // Twice the 150px display width, for sharp thumbnails on high-DPI screens
    const unscaled = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: 300 / unscaled.width });
    const canvas = document.createElement('canvas');
    canvas.width = viewport.width;
    canvas.height = viewport.height;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, viewport }).promise;
    const url = canvas.toDataURL('image/jpeg', 0.7);
    // Release canvas backing memory immediately after converting to data URL
    canvas.width = 0;
    canvas.height = 0;
    return url;
  }
}

interface ThumbnailProps {
  key?: React.Key;
  pdf: any;
  queue: ThumbnailQueue;
  page: number;
  isActive: boolean;
  darkMode: boolean;
  onSelect: (page: number) => void;
}

const Thumbnail = memo(function Thumbnail({ pdf, queue, page, isActive, darkMode, onSelect }: ThumbnailProps) {
  const ref = useRef<HTMLButtonElement>(null);
  const [url, setUrl] = useState<string | undefined>(() => cacheFor(pdf).get(page));

  useEffect(() => {
    if (url || !ref.current) return;
    const observer = new IntersectionObserver(
      (entries) =>
        // Entries may be batched: only the last one is the current state
        entries[entries.length - 1].isIntersecting ? queue.request(page, setUrl) : queue.withdraw(page),
      // rootMargin only applies to the explicit root, not to a scroll container in between
      { root: ref.current.closest('[data-thumbnail-scroll]'), rootMargin: '300px 0px' }
    );
    observer.observe(ref.current);
    return () => {
      observer.disconnect();
      queue.withdraw(page);
    };
  }, [url, queue, page]);

  return (
    <button
      ref={ref}
      type="button"
      data-page={page}
      onClick={() => onSelect(page)}
      aria-label={`Page ${page}`}
      aria-current={isActive ? 'page' : undefined}
      className="group w-full flex flex-col items-center gap-1.5 select-none outline-none"
    >
      <div
        className={`w-[150px] max-w-full overflow-hidden bg-white ${
          isActive
            ? 'outline-2 outline-offset-2 outline-[var(--reader-accent)]'
            : 'shadow-[var(--shadow-paper)] group-hover:outline-1 group-hover:outline-offset-2 group-hover:outline-stone-300 group-focus-visible:outline-2 group-focus-visible:outline-[var(--reader-accent)]'
        }`}
      >
        {url ? (
          <img
            src={url}
            alt=""
            className={`w-full h-auto block ${darkMode ? 'invert-[0.92] hue-rotate-180' : ''}`}
            draggable={false}
          />
        ) : (
          <div className="w-full aspect-[3/4] bg-white" />
        )}
      </div>
      <span
        className={`text-[11px] tabular-nums ${isActive ? 'text-[var(--reader-accent)] font-semibold' : 'text-stone-500'}`}
      >
        {page}
      </span>
    </button>
  );
});

function ThumbnailList({
  pdf,
  totalPages,
  currentPage,
  onPageSelect,
  darkMode,
}: Pick<ThumbnailSidebarProps, 'pdf' | 'totalPages' | 'currentPage' | 'onPageSelect' | 'darkMode'>) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [queue, setQueue] = useState<ThumbnailQueue | null>(null);

  useEffect(() => {
    const next = new ThumbnailQueue(pdf);
    setQueue(next);
    const timer = setTimeout(() => next.start(), START_DELAY_MS);
    return () => {
      clearTimeout(timer);
      next.close();
    };
  }, [pdf]);

  // Stable identity, so a page change re-renders two thumbnails instead of all of them
  const onPageSelectRef = useRef(onPageSelect);
  onPageSelectRef.current = onPageSelect;
  const handleSelect = useCallback((page: number) => onPageSelectRef.current(page), []);

  const pages = useMemo(() => Array.from({ length: totalPages }, (_, i) => i + 1), [totalPages]);

  // Keep the active thumbnail in view
  useEffect(() => {
    const container = containerRef.current;
    const target = container?.querySelector(`[data-page="${currentPage}"]`);
    if (!container || !target) return;
    const containerRect = container.getBoundingClientRect();
    const targetRect = target.getBoundingClientRect();
    if (targetRect.top < containerRect.top || targetRect.bottom > containerRect.bottom) {
      const distance = targetRect.top - containerRect.top;
      container.scrollTo({
        top: container.scrollTop + distance - 60,
        // Animating across hundreds of pages would request every thumbnail on the way
        behavior: Math.abs(distance) > 2 * containerRect.height ? 'auto' : 'smooth',
      });
    }
  }, [currentPage, queue]);

  return (
    <div ref={containerRef} data-thumbnail-scroll className="flex-1 min-h-0 overflow-y-auto custom-scrollbar">
      <div className="flex flex-col items-center gap-5 py-5 px-4">
        {queue &&
          pages.map((page) => (
            <Thumbnail
              key={page}
              pdf={pdf}
              queue={queue}
              page={page}
              isActive={page === currentPage}
              darkMode={darkMode}
              onSelect={handleSelect}
            />
          ))}
      </div>
    </div>
  );
}

// ─── Table of contents (the PDF outline) ─────────────────────────────────────

interface OutlineItem {
  title: string;
  dest?: unknown;
  url?: string | null;
  items?: OutlineItem[];
}

function OutlineNode({
  item,
  depth,
  onNavigateDest,
}: {
  key?: React.Key;
  item: OutlineItem;
  depth: number;
  onNavigateDest: (dest: unknown) => void;
}) {
  const hasChildren = (item.items?.length ?? 0) > 0;
  const [open, setOpen] = useState(depth === 0 && (item.items?.length ?? 0) <= 12);
  return (
    <li>
      <div className="flex items-start rounded-md hover:bg-[var(--surface-hover)]" style={{ paddingLeft: depth * 14 }}>
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          aria-label={open ? 'Collapse' : 'Expand'}
          aria-expanded={hasChildren ? open : undefined}
          tabIndex={hasChildren ? 0 : -1}
          className={`w-6 h-7 shrink-0 flex items-center justify-center text-stone-500 ${hasChildren ? '' : 'invisible'}`}
        >
          <ChevronRight size={13} className={`transition-transform ${open ? 'rotate-90' : ''}`} />
        </button>
        {item.url ? (
          <a
            href={item.url}
            target="_blank"
            rel="noopener noreferrer"
            className="flex-1 py-1.5 pr-2 text-[13px] leading-snug text-[var(--text)]"
          >
            {item.title}
          </a>
        ) : (
          <button
            type="button"
            onClick={() => item.dest && onNavigateDest(item.dest)}
            className="flex-1 py-1.5 pr-2 text-left text-[13px] leading-snug text-[var(--text)]"
          >
            {item.title}
          </button>
        )}
      </div>
      {hasChildren && open && (
        <ul>
          {item.items!.map((child, i) => (
            <OutlineNode key={i} item={child} depth={depth + 1} onNavigateDest={onNavigateDest} />
          ))}
        </ul>
      )}
    </li>
  );
}

function OutlineList({
  outline,
  onNavigateDest,
}: {
  outline: OutlineItem[] | null;
  onNavigateDest: (dest: unknown) => void;
}) {
  if (outline === null) return <p className="p-5 text-xs text-stone-500">Loading…</p>;
  if (outline.length === 0) {
    return <p className="p-5 text-xs text-stone-500 leading-relaxed">This document has no table of contents.</p>;
  }
  return (
    <div className="flex-1 min-h-0 overflow-y-auto custom-scrollbar">
      <ul className="py-2 px-2">
        {outline.map((item, i) => (
          <OutlineNode key={i} item={item} depth={0} onNavigateDest={onNavigateDest} />
        ))}
      </ul>
    </div>
  );
}

// ─── Sidebar ─────────────────────────────────────────────────────────────────

type SidebarTab = 'pages' | 'contents';

export default function ThumbnailSidebar({
  pdf,
  totalPages,
  currentPage,
  onPageSelect,
  onNavigateDest,
  onClose,
  darkMode,
}: ThumbnailSidebarProps) {
  const [outline, setOutline] = useState<OutlineItem[] | null>(null);
  const [tab, setTab] = useState<SidebarTab>('pages');

  useEffect(() => {
    let isMounted = true;
    setOutline(null);
    pdf
      .getOutline()
      .then((items: OutlineItem[] | null) => {
        if (isMounted) setOutline(items ?? []);
      })
      .catch(() => {
        if (isMounted) setOutline([]);
      });
    return () => {
      isMounted = false;
    };
  }, [pdf]);

  const tabs: { id: SidebarTab; label: string; icon: React.ReactNode }[] = [
    { id: 'pages', label: 'Pages', icon: <LayoutGrid size={15} /> },
    { id: 'contents', label: 'Contents', icon: <ListTree size={15} /> },
  ];

  return (
    <aside
      aria-label="Document navigation"
      className="w-60 h-full pt-[var(--safe-top)] md:pt-0 flex-shrink-0 flex flex-col border-r border-[var(--line)] bg-[var(--reader-chrome)]"
    >
      <div className="h-10 shrink-0 flex items-center gap-0.5 px-1.5 border-b border-[var(--line)]" role="tablist">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            onClick={() => setTab(t.id)}
            className={`h-7 px-2.5 rounded-md flex items-center gap-1.5 text-xs transition-colors ${
              tab === t.id
                ? 'bg-[var(--surface-hover)] text-[var(--text)] font-semibold'
                : 'text-stone-500 hover:bg-[var(--surface-hover)] hover:text-[var(--text)]'
            }`}
          >
            {t.icon}
            {t.label}
          </button>
        ))}
        <button
          type="button"
          onClick={onClose}
          title="Close sidebar"
          className="ml-auto w-7 h-7 rounded-md flex items-center justify-center text-stone-500 hover:bg-[var(--surface-hover)] hover:text-[var(--text)]"
        >
          <X size={14} />
        </button>
      </div>

      {tab === 'pages' ? (
        <ThumbnailList
          pdf={pdf}
          totalPages={totalPages}
          currentPage={currentPage}
          onPageSelect={onPageSelect}
          darkMode={darkMode}
        />
      ) : (
        <OutlineList outline={outline} onNavigateDest={onNavigateDest} />
      )}
    </aside>
  );
}
