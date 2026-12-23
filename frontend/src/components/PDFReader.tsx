import React, { useEffect, useLayoutEffect, useRef, useState, useCallback, useMemo } from 'react';
import { flushSync } from 'react-dom';
import * as pdfjsLib from 'pdfjs-dist';
import {
  ChevronLeft,
  ChevronRight,
  ZoomIn,
  ZoomOut,
  Highlighter,
  MessageSquare,
  MousePointer,
  Trash2,
  X,
  Maximize,
  Minimize,
  Pen,
  Square,
  Circle,
  Minus,
  MoveRight,
  Type,
  AlignJustify,
  Eraser,
  Spline,
  ScrollText,
  FileText,
  ChevronDown,
  Shapes,
  Search,
  ChevronUp,
  MoreHorizontal,
  Check,
  Lock,
} from 'lucide-react';
import {
  PdfSource,
  StickyNote,
  ShapeKind,
} from '../types';
import ThumbnailSidebar from './ThumbnailSidebar';
import PixelPet, { PetSprite, PET_KINDS, type PetKind } from './reader/PixelPet';
import PDFPageItem, { ToolMode, AnnotationData, AnnotationHandlers, PageBase, getDisplaySize } from './PDFPageItem';
import { notifyAuthExpired } from '../lib/api';
import { isGatewayStatus, reportServerTrouble } from '../lib/connection';
import { EraserMode } from '../lib/eraser';
import { searchDocument, resolveDestPage, SearchHit } from '../lib/pdfSearch';

/** Shared empty list, so pages without a search do not re-render on every reader render */
const NO_HITS: SearchHit[] = [];

// ─── Bottom tool pill ───────────────────────────────────────────────────────
type MenuPos = { bottom: number; left: number };

/** Where a menu of this width opens above its button, kept inside the window */
const above = (el: HTMLElement, width: number, alignRight = false): MenuPos => {
  const r = el.getBoundingClientRect();
  const left = alignRight ? r.right - width : r.left + r.width / 2 - width / 2;
  return {
    bottom: window.innerHeight - r.top + 10,
    left: Math.max(8, Math.min(left, window.innerWidth - width - 8)),
  };
};

const pillIcon =
  'w-[30px] h-8 sm:w-9 sm:h-9 shrink-0 rounded-full grid place-items-center cursor-pointer text-[var(--text-muted)] transition-colors hover:text-[var(--text)] hover:bg-black/[.05] dark:hover:bg-white/10 disabled:opacity-30 disabled:pointer-events-none';
const pillActive = '!text-[var(--app-bg)] !bg-[var(--text)]';
const menuBox =
  'fixed z-50 p-1.5 rounded-2xl bg-[var(--surface)] border border-black/5 dark:border-white/10 shadow-[0_12px_40px_-12px_rgba(0,0,0,.3)] animate-fade-up';
const menuRow =
  'w-full flex items-center gap-3 rounded-xl px-3 py-2 cursor-pointer disabled:cursor-default text-[14px] text-[var(--text)] [&>svg]:text-[var(--text-muted)] hover:bg-black/[.04] dark:hover:bg-white/[.06] disabled:opacity-40';
const menuRowActive = 'bg-black/[.05] dark:bg-white/[.08]';

pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
  'pdfjs-dist/build/pdf.worker.min.mjs',
  import.meta.url
).toString();

// ─── Configuration ──────────────────────────────────────────────────────────
// How many pages to render above and below the current page in continuous mode.
// A wider window (5) prevents unmounting pages currently within user view or close by,
// eliminating scroll stutter, abrupt height changes, and canvas re-renders.
const PRELOAD_WINDOW = 5;

// Time without a page turn or zoom step before the expensive work for it starts
const SETTLE_MS = 180;

const MIN_ZOOM = 0.3;
const MAX_ZOOM = 3.0;

/** A spot on a page, and where on the screen it should be while zooming */
interface ZoomFocus {
  page: number;
  /** Position on the page, 0–1 */
  fx: number;
  fy: number;
  clientX: number;
  clientY: number;
}

/** Tools that draw with one finger: a second one must not zoom in the middle of a stroke */
const DRAWING_TOOLS: ToolMode[] = ['highlight', 'ink', 'eraser', 'shape'];

/** `value`, once it has stopped changing for SETTLE_MS. */
function useSettled<T>(value: T): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), SETTLE_MS);
    return () => clearTimeout(timer);
  }, [value]);
  return settled;
}

/** Keeps the place of a page that is not mounted, with the same layout as PDFPageItem. */
const PageSpacer = React.memo(function PageSpacer({
  pageNum, width, height,
}: { key?: React.Key; pageNum: number; width: number; height: number }) {
  return (
    <div data-page-number={pageNum} className="pdf-page-container flex flex-col mb-6 relative">
      <div className="text-[11px] font-mono font-medium text-zinc-400 mb-1.5 self-start ml-2 flex items-center gap-1.5 opacity-50">
        <span className="w-2 h-2 rounded-full bg-zinc-400/30 inline-block" />
        Page {pageNum}
      </div>
      <div className="mx-auto border border-[var(--line)] bg-[var(--surface)]/40" style={{ width, height }} />
    </div>
  );
});

// ─── Types ───────────────────────────────────────────────────────────────────

interface PDFReaderProps extends AnnotationData, AnnotationHandlers {
  source: PdfSource;
  currentPage: number;
  onChangePage: (page: number) => void;
  onDocumentLoad?: (numPages: number) => void;
  darkMode: boolean;
  selectedNoteId?: string | null;
  onClearSelectedNoteId?: () => void;
}

// ─── Component ────────────────────────────────────────────────────────────────

export default function PDFReader({
  source,
  currentPage,
  onChangePage,
  highlights,
  notes,
  inkStrokes,
  shapes,
  textBoxes,
  onAddHighlight,
  onDeleteHighlight,
  onAddNote,
  onDeleteNote,
  onAddInkStroke,
  onDeleteInkStroke,
  onAddShape,
  onDeleteShape,
  onAddTextBox,
  onDeleteTextBox,
  onDocumentLoad,
  darkMode,
  selectedNoteId,
  onClearSelectedNoteId,
}: PDFReaderProps) {
  // ── Refs ──────────────────────────────────────────────────────────────────
  const containerRef = useRef<HTMLDivElement>(null);
  const isScrollingProgrammatically = useRef<boolean>(false);
  const scrollTimeoutRef = useRef<any>(null);
  /** Topmost visible page and how far it is scrolled (continuous mode) */
  const viewAnchor = useRef<{ page: number; offset: number } | null>(null);
  const resizeDebounceRef = useRef<any>(null);

  // ── PDF state ─────────────────────────────────────────────────────────────
  const [pdf, setPdf] = useState<any>(null);
  const [totalPages, setTotalPages] = useState<number>(1);
  const [loading, setLoading] = useState<boolean>(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [containerWidth, setContainerWidth] = useState<number>(() =>
    typeof window !== 'undefined' ? window.innerWidth : 800
  );

  // ── Page sizes at scale 1, so unmounted pages keep the right height ────────
  // Pages not seen yet are assumed to be as large as the first one opened.
  const pageBases = useRef<Map<number, PageBase>>(new Map());
  const [defaultBase, setDefaultBase] = useState<PageBase>({ w: 595, h: 842 });
  const handlePageBase = useCallback((num: number, base: PageBase) => {
    const known = pageBases.current.get(num);
    if (!known || known.w !== base.w || known.h !== base.h) pageBases.current.set(num, base);
  }, []);

  // ── View Mode: Continuous Scroll vs Single Page (Default: Single Page) ───
  const [isContinuous, setIsContinuous] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('cloudreader_is_continuous');
      if (saved !== null) {
        return saved === 'true';
      }
    } catch (e) {
      console.error('Failed to read scroll mode preference:', e);
    }
    return false; // Default is single page mode
  });

  // ── Tool & zoom state ─────────────────────────────────────────────────────
  const [toolMode, setToolMode] = useState<ToolMode>('view');
  const [activeShape, setActiveShape] = useState<ShapeKind>('rect');
  const [eraserMode, setEraserMode] = useState<EraserMode>(() => {
    try {
      return localStorage.getItem('cloudreader_eraser_mode') === 'partial' ? 'partial' : 'stroke';
    } catch {
      return 'stroke';
    }
  });
  const chooseEraser = (mode: EraserMode) => {
    setEraserMode(mode);
    try {
      localStorage.setItem('cloudreader_eraser_mode', mode);
    } catch {
      /* the choice then lasts until the page is reloaded */
    }
  };
  const [zoom, setZoom] = useState<number>(1.0);
  // Locked: the zoom and the sideways position stay as they are, the page only scrolls up and down
  const [viewLocked, setViewLocked] = useState<boolean>(false);
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);
  // Closed by default: the page gets the whole width; "More" opens it
  const [thumbnailOpen, setThumbnailOpen] = useState<boolean>(false);

  // ── Annotation colours & sizes ────────────────────────────────────────────
  const [annotColor, setAnnotColor] = useState<string>('#fbbf24');
  const [hlColor, setHlColor] = useState<string>('#fbbf24');
  // The palette edits the colour of the tool in hand: highlights or everything else
  const editsHighlight = toolMode === 'highlight';
  const activeColor = editsHighlight ? hlColor : annotColor;
  const [inkWidth, setInkWidth] = useState<number>(3);
  const [hlWidth, setHlWidth] = useState<number>(18);

  // ── Dropdown menus for cleaner compact toolbar ───────────────────────────
  const [shapesDropdownOpen, setShapesDropdownOpen] = useState<boolean>(false);
  const [paletteOpen, setPaletteOpen] = useState<boolean>(false);
  const [moreOpen, setMoreOpen] = useState<boolean>(false);
  const [eraserMenuOpen, setEraserMenuOpen] = useState<boolean>(false);
  // The pixel pet on the pill: frog, cat, rat or goat, or none; picked in More
  const [pet, setPetState] = useState<PetKind | 'off'>(() => {
    try {
      const saved = localStorage.getItem('cloudreader_pet');
      if (saved === 'off') return 'off';
      return PET_KINDS.some((p) => p.id === saved) ? (saved as PetKind) : 'frog';
    } catch {
      return 'frog';
    }
  });
  const setPet = (next: PetKind | 'off') => {
    setPetState(next);
    try {
      localStorage.setItem('cloudreader_pet', next);
    } catch {}
  };
  const [eraserMenuPos, setEraserMenuPos] = useState<MenuPos | null>(null);
  const eraserBtnRef = useRef<HTMLButtonElement>(null);
  const [shapesMenuPos, setShapesMenuPos] = useState<MenuPos | null>(null);
  const [paletteMenuPos, setPaletteMenuPos] = useState<MenuPos | null>(null);
  const [moreMenuPos, setMoreMenuPos] = useState<MenuPos | null>(null);
  const shapesBtnRef = useRef<HTMLButtonElement>(null);
  const paletteBtnRef = useRef<HTMLButtonElement>(null);
  const moreBtnRef = useRef<HTMLButtonElement>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);

  // ── Selected shape (for delete) ───────────────────────────────────────────
  const [selectedShapeId, setSelectedShapeId] = useState<string | null>(null);

  // ── Selected note card popup state ────────────────────────────────────────
  const [selectedNote, setSelectedNote] = useState<StickyNote | null>(null);

  // ─── Load PDF ────────────────────────────────────────────────────────────
  // pdf.js fetches the file itself, in ranges: the page being read shows long before
  // a large book has been downloaded completely.
  const [attempt, setAttempt] = useState(0);
  /** Share of the file fetched so far, when it is downloaded as a whole */
  const [downloaded, setDownloaded] = useState<number | null>(null);
  const loadRef = useRef({ currentPage, onDocumentLoad, onChangePage });
  loadRef.current = { currentPage, onDocumentLoad, onChangePage };
  useEffect(() => {
    let isCancelled = false;
    setLoading(true);
    setLoadError(null);
    // Drop the previous document so no page renders against it once it is destroyed
    setPdf(null);
    setSelectedNote(null);
    pageBases.current.clear();

    let task: ReturnType<typeof pdfjsLib.getDocument> | null = null;
    let blobUrl = '';
    setDownloaded(null);

    (async () => {
      try {
        const at = source.open ? await source.open((share) => !isCancelled && setDownloaded(share)) : source;
        if (at.url.startsWith('blob:')) blobUrl = at.url;
        if (isCancelled) {
          URL.revokeObjectURL(blobUrl);
          return;
        }
        task = pdfjsLib.getDocument({
          url: at.url,
          httpHeaders: at.httpHeaders,
          withCredentials: true,
          rangeChunkSize: 256 * 1024,
          // Fetch only the ranges the pages being read need, instead of downloading the
          // whole book in the background (bandwidth and memory a long PDF does not need)
          disableAutoFetch: true,
          disableStream: true,
          verbosity: 0,
          cMapUrl: '/pdfjs-cmaps/',
          cMapPacked: true,
          standardFontDataUrl: '/pdfjs-standard-fonts/',
          wasmUrl: '/pdfjs-wasm/',
        });
        const doc = await task.promise;
        const pageNum = Math.min(loadRef.current.currentPage, doc.numPages);
        const viewport = (await doc.getPage(pageNum)).getViewport({ scale: 1.0 });
        if (isCancelled) return;
        const base = { w: viewport.width, h: viewport.height };
        pageBases.current.set(pageNum, base);
        setDefaultBase(base);
        setPdf(doc);
        setTotalPages(doc.numPages);
        setLoading(false);
        loadRef.current.onDocumentLoad?.(doc.numPages);
        if (loadRef.current.currentPage > doc.numPages) loadRef.current.onChangePage(1);
      } catch (err: any) {
        if (isCancelled) return;
        if (err?.status === 401) {
          notifyAuthExpired();
          return;
        }
        console.error('PDF load error:', err);
        // If the backend is gone, the store moves on and hands over another source
        if (source.isRemote && (isGatewayStatus(err?.status) || err?.status === 500)) reportServerTrouble();
        setLoadError(
          err?.status === 404
            ? 'This file no longer exists in Google Drive, or the app has no access to it.'
            : err?.status
              ? `The server could not load this file (error ${err.status}).`
              : err?.message || 'This file could not be opened as a PDF.'
        );
        setLoading(false);
      }
    })();

    return () => {
      isCancelled = true;
      task?.destroy().catch(() => {});
      if (blobUrl) URL.revokeObjectURL(blobUrl);
    };
  }, [source, attempt]);

  // ─── Container resize observer (debounced to avoid thrashing) ────────────
  const isFirstResize = useRef<boolean>(true);
  useEffect(() => {
    if (!containerRef.current) return;
    const ro = new ResizeObserver((entries) => {
      for (const e of entries) {
        if (e.contentRect.width > 0) {
          const newWidth = e.contentRect.width;
          if (isFirstResize.current) {
            isFirstResize.current = false;
            setContainerWidth(newWidth);
            return;
          }
          // Debounce: only commit width after 150ms of no resize events
          if (resizeDebounceRef.current) clearTimeout(resizeDebounceRef.current);
          resizeDebounceRef.current = setTimeout(() => {
            setContainerWidth((prev) => {
              // Only update if width meaningfully changed (> 5px) to avoid
              // triggering canvas re-renders for hairline layout changes
              if (Math.abs(newWidth - prev) > 5) return newWidth;
              return prev;
            });
          }, 150);
        }
      }
    });
    ro.observe(containerRef.current);
    return () => {
      ro.disconnect();
      if (resizeDebounceRef.current) clearTimeout(resizeDebounceRef.current);
    };
  }, []);

  // ─── Zoom around a point: Ctrl + wheel, trackpad or touch pinch, buttons ───
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  const toolModeRef = useRef(toolMode);
  toolModeRef.current = toolMode;
  const viewLockedRef = useRef(viewLocked);
  viewLockedRef.current = viewLocked;
  const isContinuousRef = useRef(isContinuous);
  isContinuousRef.current = isContinuous;
  const turnPageRef = useRef((step: number) => {});
  turnPageRef.current = (step) => {
    const page = currentPage + step;
    if (page >= 1 && page <= totalPages) onChangePage(page);
  };
  const zoomJob = useRef<{ zoom: number; focus: ZoomFocus | null } | null>(null);
  const isZooming = useRef(false);

  /** The spot of the document at a screen position (default: the middle of the view) */
  const focusAt = useCallback((x?: number, y?: number): ZoomFocus | null => {
    const container = containerRef.current;
    if (!container) return null;
    const view = container.getBoundingClientRect();
    const px = x ?? view.left + view.width / 2;
    const py = y ?? view.top + view.height / 2;
    let best: ZoomFocus | null = null;
    let distance = Infinity;
    for (const paper of container.querySelectorAll<HTMLElement>('.pdf-paper')) {
      // Neighbours prepared by the single-page view are not on screen
      if (paper.closest('[aria-hidden="true"]')) continue;
      const box = paper.getBoundingClientRect();
      const clientX = Math.max(box.left, Math.min(px, box.right));
      const clientY = Math.max(box.top, Math.min(py, box.bottom));
      const d = Math.hypot(px - clientX, py - clientY);
      if (d >= distance || !box.width || !box.height) continue;
      distance = d;
      best = {
        page: Number(paper.closest<HTMLElement>('[data-page-number]')?.dataset.pageNumber),
        fx: (clientX - box.left) / box.width,
        fy: (clientY - box.top) / box.height,
        clientX,
        clientY,
      };
    }
    return best;
  }, []);

  /** Zooms at most once per frame, and scrolls so that `focus` stays where it is on screen */
  const zoomTo = useCallback((next: number, focus: ZoomFocus | null) => {
    if (viewLockedRef.current) return;
    const isScheduled = zoomJob.current !== null;
    zoomJob.current = { zoom: Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, next)), focus };
    if (isScheduled) return;
    requestAnimationFrame(() => {
      const job = zoomJob.current;
      const container = containerRef.current;
      zoomJob.current = null;
      if (!job || !container) return;
      // Size and scroll position change in the same frame, or the page would jitter
      isZooming.current = true;
      flushSync(() => setZoom(job.zoom));
      isZooming.current = false;
      if (!job.focus) return;
      const box = container
        .querySelector(`[data-page-number="${job.focus.page}"] .pdf-paper`)
        ?.getBoundingClientRect();
      if (!box) return;
      container.scrollLeft += box.left + job.focus.fx * box.width - job.focus.clientX;
      container.scrollTop += box.top + job.focus.fy * box.height - job.focus.clientY;
    });
  }, []);
  /** The zoom including a step that is not on screen yet */
  const latestZoom = () => zoomJob.current?.zoom ?? zoomRef.current;

  // The browser's own zoom, which would scale the whole window, is kept out of the reader:
  // the wheel by preventDefault, touch by `touch-action` on the reader (`.pdf-reader-root`).
  useEffect(() => {
    const container = containerRef.current;
    const root = container?.closest<HTMLElement>('.pdf-reader-root');
    if (!container || !root) return;

    // A trackpad pinch arrives as a wheel event with ctrlKey, too
    const handleWheel = (e: WheelEvent) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      // A mouse notch is about 100 px, a trackpad step a few: limit the first to about 13%
      const delta = e.deltaMode === WheelEvent.DOM_DELTA_PIXEL ? e.deltaY : e.deltaY * 33;
      const step = Math.max(-12, Math.min(12, delta));
      zoomTo(latestZoom() * Math.exp(-step / 100), focusAt(e.clientX, e.clientY));
    };

    let pinch: { distance: number; zoom: number; x: number; y: number; focus: ZoomFocus | null } | null = null;
    let lastTapTime = 0;
    /** A finger that may be turning the page (single-page view, page not wider than the screen) */
    let swipe: { x: number; y: number; time: number } | null = null;
    const measure = ([a, b]: TouchList | Touch[]) => ({
      distance: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY),
      x: (a.clientX + b.clientX) / 2,
      y: (a.clientY + b.clientY) / 2,
    });

    const handleTouchStart = (e: TouchEvent) => {
      if (e.touches.length !== 1) lastTapTime = 0;
      const [finger] = e.touches;
      const canSwipe =
        e.touches.length === 1 &&
        toolModeRef.current === 'view' &&
        !isContinuousRef.current &&
        container.scrollWidth <= container.clientWidth + 1 &&
        // The edges belong to the phone's own back gesture
        finger.clientX > 24 &&
        finger.clientX < window.innerWidth - 24;
      swipe = canSwipe ? { x: finger.clientX, y: finger.clientY, time: Date.now() } : null;
      if (e.touches.length === 2 && !DRAWING_TOOLS.includes(toolModeRef.current)) {
        const now = measure(e.touches);
        pinch = now.distance > 0 ? { ...now, zoom: latestZoom(), focus: focusAt(now.x, now.y) } : null;
        return;
      }
      pinch = null;
      if (e.touches.length !== 1 || toolModeRef.current !== 'view') return;
      // Do not double-tap zoom if user is tapping or selecting text inside the text layer!
      const target = e.target as HTMLElement | null;
      if (target?.closest('.textLayer, .text-selection-bar, button, input')) return;
      const now = Date.now();
      if (now - lastTapTime < 300) {
        // Double-tap toggle between fit-to-width (1.0) and comfortable mobile reading zoom (1.6)
        const { clientX, clientY } = e.touches[0];
        zoomTo(latestZoom() <= 1.1 ? 1.6 : 1.0, focusAt(clientX, clientY));
        lastTapTime = 0;
      } else {
        lastTapTime = now;
      }
    };

    const handleTouchMove = (e: TouchEvent) => {
      if (!pinch || e.touches.length !== 2) return;
      if (e.cancelable) e.preventDefault();
      const now = measure(e.touches);
      if (viewLockedRef.current) {
        // No zoom, but two fingers still scroll
        container.scrollTop += pinch.y - now.y;
        pinch.y = now.y;
        return;
      }
      // The page follows the fingers: it grows between them and moves along with them
      const focus = pinch.focus && {
        ...pinch.focus,
        clientX: pinch.focus.clientX + now.x - pinch.x,
        clientY: pinch.focus.clientY + now.y - pinch.y,
      };
      zoomTo((pinch.zoom * now.distance) / pinch.distance, focus);
    };

    const handleTouchEnd = (e: TouchEvent) => {
      pinch = null;
      const from = swipe;
      swipe = null;
      const finger = e.changedTouches[0];
      if (!from || e.type === 'touchcancel' || !finger || Date.now() - from.time > 600) return;
      const dx = finger.clientX - from.x;
      const isSideways = Math.abs(dx) > 60 && Math.abs(dx) > 2 * Math.abs(finger.clientY - from.y);
      if (isSideways && window.getSelection()?.isCollapsed !== false) turnPageRef.current(dx < 0 ? 1 : -1);
    };
    // iOS Safari announces a pinch with its own event as well
    const handleGesture = (e: Event) => {
      if (pinch) e.preventDefault();
    };

    root.addEventListener('wheel', handleWheel, { passive: false });
    root.addEventListener('gesturestart', handleGesture);
    container.addEventListener('touchstart', handleTouchStart, { passive: true });
    container.addEventListener('touchmove', handleTouchMove, { passive: false });
    container.addEventListener('touchend', handleTouchEnd, { passive: true });
    container.addEventListener('touchcancel', handleTouchEnd, { passive: true });

    return () => {
      root.removeEventListener('wheel', handleWheel);
      root.removeEventListener('gesturestart', handleGesture);
      container.removeEventListener('touchstart', handleTouchStart);
      container.removeEventListener('touchmove', handleTouchMove);
      container.removeEventListener('touchend', handleTouchEnd);
      container.removeEventListener('touchcancel', handleTouchEnd);
    };
  }, [focusAt, zoomTo]);

  // ─── Fullscreen listener ──────────────────────────────────────────────────
  useEffect(() => {
    const handler = () => setIsFullscreen(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', handler);
    return () => document.removeEventListener('fullscreenchange', handler);
  }, []);

  // Deselect shape when clicking outside; close toolbar dropdowns on outside click / resize / toolbar scroll
  const toolbarRef = useRef<HTMLDivElement>(null);
  const pillRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const handler = (e: MouseEvent) => {
      setSelectedShapeId(null);
      const target = e.target as Node;
      if (
        (!toolbarRef.current || !toolbarRef.current.contains(target)) &&
        (!dropdownRef.current || !dropdownRef.current.contains(target))
      ) {
        setShapesDropdownOpen(false);
        setEraserMenuOpen(false);
        setPaletteOpen(false);
        setMoreOpen(false);
      }
    };
    const closeDropdowns = () => {
      setShapesDropdownOpen(false);
      setEraserMenuOpen(false);
      setPaletteOpen(false);
      setMoreOpen(false);
    };
    const toolbar = toolbarRef.current;
    document.addEventListener('click', handler);
    window.addEventListener('resize', closeDropdowns);
    toolbar?.addEventListener('scroll', closeDropdowns, { passive: true });
    return () => {
      document.removeEventListener('click', handler);
      window.removeEventListener('resize', closeDropdowns);
      toolbar?.removeEventListener('scroll', closeDropdowns);
    };
  }, []);

  const toggleFullscreen = () => {
    const el = document.getElementById('pdf-reader-root');
    if (!el) return;
    if (!document.fullscreenElement) {
      el.requestFullscreen().then(() => setIsFullscreen(true)).catch(console.error);
    } else {
      document.exitFullscreen().then(() => setIsFullscreen(false));
    }
  };

  // ─── Continuous Scroll: Scroll spy to update currentPage ──────────────────
  useEffect(() => {
    if (!isContinuous || !containerRef.current) return;

    const container = containerRef.current;
    let ticking = false;

    const handleScroll = () => {
      if (ticking) return;
      ticking = true;
      window.requestAnimationFrame(() => {
        ticking = false;
        const pages = container.querySelectorAll<HTMLElement>('.pdf-page-container');
        if (!pages.length) return;
        const view = container.getBoundingClientRect();

        // Pages are in order: find the first visible one without measuring all of them
        let low = 0;
        let high = pages.length - 1;
        while (low < high) {
          const mid = (low + high) >> 1;
          if (pages[mid].getBoundingClientRect().bottom > view.top) high = mid;
          else low = mid + 1;
        }
        const first = pages[low].getBoundingClientRect();
        viewAnchor.current = { page: low + 1, offset: (view.top - first.top) / Math.max(1, first.height) };
        if (isScrollingProgrammatically.current) return;

        // The current page is the visible one that starts closest to the upper third
        const target = view.top + view.height / 3;
        let best = low;
        let distance = Math.abs(first.top - target);
        for (let i = low + 1; i < pages.length; i++) {
          const top = pages[i].getBoundingClientRect().top;
          if (top >= view.bottom) break;
          if (Math.abs(top - target) < distance) {
            distance = Math.abs(top - target);
            best = i;
          }
        }
        if (best + 1 !== currentPage) {
          lastScrolledPage.current = best + 1;
          onChangePage(best + 1);
        }
      });
    };

    container.addEventListener('scroll', handleScroll, { passive: true });
    return () => container.removeEventListener('scroll', handleScroll);
  }, [isContinuous, currentPage, totalPages, onChangePage, pdf]);

  // Zooming or resizing changes the height of every page: stay at the same spot
  useLayoutEffect(() => {
    const container = containerRef.current;
    const anchor = viewAnchor.current;
    // zoomTo keeps the point under the cursor or fingers in place by itself
    if (!isContinuous || !container || !anchor || isZooming.current) return;
    const el = container.querySelector(`[data-page-number="${anchor.page}"]`);
    if (!el) return;
    const rect = el.getBoundingClientRect();
    container.scrollTop += rect.top + anchor.offset * rect.height - container.getBoundingClientRect().top;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [zoom, containerWidth]);

  // ─── Scroll target page into view on page change ──────────────────────────
  const scrollToPage = useCallback((pageNum: number, requested: ScrollBehavior = 'smooth') => {
    if (!containerRef.current) return;
    const targetEl = containerRef.current.querySelector<HTMLElement>(
      `[data-page-number="${pageNum}"]`
    );
    if (targetEl) {
      isScrollingProgrammatically.current = true;
      if (scrollTimeoutRef.current) clearTimeout(scrollTimeoutRef.current);

      const containerTop = containerRef.current.scrollTop;
      const containerRect = containerRef.current.getBoundingClientRect();
      const targetRect = targetEl.getBoundingClientRect();
      const targetScrollTop = containerTop + (targetRect.top - containerRect.top);

      // Animating over a long distance would render every page on the way
      const isFar = Math.abs(targetScrollTop - containerTop) > 3 * containerRect.height;
      const behavior = isFar ? 'auto' : requested;

      containerRef.current.scrollTo({
        top: Math.max(0, targetScrollTop - 16),
        behavior,
      });

      scrollTimeoutRef.current = setTimeout(() => {
        isScrollingProgrammatically.current = false;
      }, behavior === 'auto' ? 250 : 700);
    }
  }, []);

  // ─── Toggle Scroll Mode & Save User Preference ───────────────────────────
  const handleToggleContinuous = useCallback(() => {
    setIsContinuous((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('cloudreader_is_continuous', String(next));
      } catch (e) {
        console.error('Failed to save scroll mode preference:', e);
      }
      if (next) {
        setTimeout(() => {
          scrollToPage(currentPage, 'auto');
        }, 60);
      } else if (containerRef.current) {
        containerRef.current.scrollTop = 0;
      }
      return next;
    });
  }, [currentPage, scrollToPage]);

  // ─── Restore last read page upon document load ────────────────────────────
  const initialScrollDoneRef = useRef(false);
  const lastScrolledPage = useRef(currentPage);

  // Reset initial scroll flag when switching to a different PDF document
  useEffect(() => {
    initialScrollDoneRef.current = false;
    lastScrolledPage.current = 0;
    viewAnchor.current = null;
  }, [source]);

  // A page turned in single-page mode starts at its top
  useLayoutEffect(() => {
    if (!isContinuous && containerRef.current) containerRef.current.scrollTop = 0;
  }, [isContinuous, currentPage]);

  useEffect(() => {
    if (loading || !pdf || totalPages === 0 || initialScrollDoneRef.current) return;

    if (currentPage > 1 && currentPage <= totalPages && isContinuous) {
      isScrollingProgrammatically.current = true;

      let attempts = 0;
      const tryScrollToPage = () => {
        if (!containerRef.current || initialScrollDoneRef.current) return;
        const targetEl = containerRef.current.querySelector<HTMLElement>(
          `[data-page-number="${currentPage}"]`
        );
        if (targetEl) {
          scrollToPage(currentPage, 'auto');
          initialScrollDoneRef.current = true;
          lastScrolledPage.current = currentPage;
          setTimeout(() => {
            isScrollingProgrammatically.current = false;
          }, 350);
        } else if (attempts < 6) {
          attempts++;
          setTimeout(tryScrollToPage, 50);
        } else {
          initialScrollDoneRef.current = true;
          isScrollingProgrammatically.current = false;
        }
      };

      const timer = setTimeout(tryScrollToPage, 40);
      return () => clearTimeout(timer);
    } else {
      initialScrollDoneRef.current = true;
      lastScrolledPage.current = currentPage;
    }
  }, [loading, pdf, totalPages, currentPage, isContinuous, scrollToPage]);

  // ─── External page change sync (from AnnotationPanel, search, sidebar, etc.) ─
  useEffect(() => {
    // Only invoke programmatic scrollToPage if this page change was NOT caused by user continuous scrolling
    if (initialScrollDoneRef.current && lastScrolledPage.current !== currentPage) {
      lastScrolledPage.current = currentPage;
      if (isContinuous && !isScrollingProgrammatically.current) {
        scrollToPage(currentPage, 'smooth');
      }
    }
  }, [currentPage, isContinuous, scrollToPage]);

  // ─── Selected Note sync (open note card and jump to note on click) ──────────
  // Runs only when a new note id is selected. Depending on currentPage here used to
  // snap the reader back to the note's page on every navigation until the card closed.
  const noteSyncRef = useRef({ notes, currentPage, isContinuous, onChangePage, scrollToPage, onClearSelectedNoteId });
  noteSyncRef.current = { notes, currentPage, isContinuous, onChangePage, scrollToPage, onClearSelectedNoteId };
  useEffect(() => {
    if (!selectedNoteId) return;
    const ctx = noteSyncRef.current;
    const match = ctx.notes.find((n) => n.id === selectedNoteId);
    if (match) {
      setSelectedNote(match);
      if (match.page !== ctx.currentPage) ctx.onChangePage(match.page);
      if (ctx.isContinuous) ctx.scrollToPage(match.page, 'smooth');
    }
    // Consume the request so selecting the same note again re-triggers the jump
    ctx.onClearSelectedNoteId?.();
  }, [selectedNoteId]);

  const handlePageSelectAndScroll = (pageNum: number) => {
    if (pageNum >= 1 && pageNum <= totalPages) {
      onChangePage(pageNum);
      if (isContinuous) {
        scrollToPage(pageNum, 'smooth');
      }
    }
  };

  // ─── Keyboard page navigation (single-page mode) ──────────────────────────
  useEffect(() => {
    if (isContinuous) return;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (
        e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey ||
        (t && t.closest('input, textarea, select, [contenteditable="true"]'))
      ) return;
      if (e.key === 'ArrowRight' || e.key === 'PageDown') {
        if (currentPage < totalPages) { e.preventDefault(); onChangePage(currentPage + 1); }
      } else if (e.key === 'ArrowLeft' || e.key === 'PageUp') {
        if (currentPage > 1) { e.preventDefault(); onChangePage(currentPage - 1); }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isContinuous, currentPage, totalPages, onChangePage]);

  // ─── Page-jump input keeps a local draft so it can be cleared while typing ─
  const [pageDraft, setPageDraft] = useState<string>(String(currentPage));
  useEffect(() => setPageDraft(String(currentPage)), [currentPage]);
  const commitPageDraft = () => {
    const v = parseInt(pageDraft, 10);
    if (!isNaN(v)) {
      const clamped = Math.max(1, Math.min(totalPages, v));
      if (clamped !== currentPage) handlePageSelectAndScroll(clamped);
      setPageDraft(String(clamped));
    } else {
      setPageDraft(String(currentPage));
    }
  };

  // ─── Links and outline entries: jump to the page a destination points at ──
  const navRef = useRef(handlePageSelectAndScroll);
  navRef.current = handlePageSelectAndScroll;
  const pdfRef = useRef(pdf);
  pdfRef.current = pdf;
  const handleNavigateDest = useCallback((dest: unknown) => {
    const doc = pdfRef.current;
    if (!doc || dest == null) return;
    resolveDestPage(doc, dest).then((page) => {
      if (page && pdfRef.current === doc) navRef.current(page);
    });
  }, []);

  // ─── Find bar ─────────────────────────────────────────────────────────────
  const [findOpen, setFindOpen] = useState(false);
  const [findQuery, setFindQuery] = useState('');
  const [searchHits, setSearchHits] = useState<SearchHit[]>(NO_HITS);
  const [activeHitIndex, setActiveHitIndex] = useState(-1);
  const [searching, setSearching] = useState(false);
  const findInputRef = useRef<HTMLInputElement>(null);

  const openFind = useCallback(() => {
    setFindOpen(true);
    // Focus after the bar has mounted; select so a new query replaces the old one
    requestAnimationFrame(() => {
      findInputRef.current?.focus();
      findInputRef.current?.select();
    });
  }, []);

  const closeFind = useCallback(() => {
    setFindOpen(false);
    setFindQuery('');
  }, []);

  // A new document starts without a search
  useEffect(() => {
    setFindOpen(false);
    setFindQuery('');
  }, [source]);

  // Search, debounced, and cancelled when the query or document changes
  useEffect(() => {
    const query = findQuery.trim();
    if (!pdf || !findOpen || !query) {
      setSearchHits(NO_HITS);
      setActiveHitIndex(-1);
      setSearching(false);
      return;
    }
    const controller = new AbortController();
    let pickedFirst = false;
    const timer = setTimeout(() => {
      setSearching(true);
      // Start on the first match at or after the page being read
      const startPage = loadRef.current.currentPage;
      const pick = (hits: SearchHit[]) => {
        if (pickedFirst) return;
        const i = hits.findIndex((h) => h.page >= startPage);
        if (i >= 0) {
          pickedFirst = true;
          setActiveHitIndex(i);
        }
      };
      searchDocument(pdf, query, controller.signal, (hits) => {
        setSearchHits(hits);
        pick(hits);
      })
        .then((hits) => {
          if (controller.signal.aborted) return;
          setSearchHits(hits.length ? hits : NO_HITS);
          // Every match is before the page being read: wrap to the first
          if (!pickedFirst) setActiveHitIndex(hits.length ? 0 : -1);
        })
        .finally(() => {
          if (!controller.signal.aborted) setSearching(false);
        });
    }, 250);
    return () => {
      clearTimeout(timer);
      controller.abort();
      setActiveHitIndex(-1);
    };
  }, [pdf, findOpen, findQuery]);

  const activeHit = activeHitIndex >= 0 ? searchHits[activeHitIndex] ?? null : null;

  // ─── View lock: hold the sideways position ────────────────────────────────
  // `overflow-x: hidden` stops fingers, wheel and arrow keys. The browser still scrolls a
  // hidden axis by itself, e.g. when a text selection is dragged to the edge: undo that.
  const lockedLeft = useRef(0);
  const lockedWidth = useRef(containerWidth);
  // A search match may be out of sight at the sides: show it, and go back once the search closes
  const holdsLeft = viewLocked && !activeHit;
  const toggleViewLock = () => {
    lockedLeft.current = containerRef.current?.scrollLeft ?? 0;
    lockedWidth.current = containerWidth;
    setViewLocked((locked) => !locked);
  };
  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!container || !holdsLeft) return;
    // Pages are fitted to the width, so after turning the phone the same spot is further along
    lockedLeft.current *= containerWidth / lockedWidth.current;
    lockedWidth.current = containerWidth;
    const hold = () => {
      if (Math.abs(container.scrollLeft - lockedLeft.current) > 1) container.scrollLeft = lockedLeft.current;
    };
    hold();
    container.addEventListener('scroll', hold, { passive: true });
    return () => container.removeEventListener('scroll', hold);
    // A narrower page or a reload moves the view to the left: hold again after each of them
  }, [holdsLeft, containerWidth, currentPage, isContinuous, pdf, loading]);

  // Bring the page of the active match into view; the page then scrolls to the match
  const activeHitPage = activeHit?.page ?? 0;
  useEffect(() => {
    if (activeHitPage && activeHitPage !== loadRef.current.currentPage) {
      navRef.current(activeHitPage);
    }
  }, [activeHitPage, activeHitIndex]);

  const stepHit = useCallback((dir: 1 | -1) => {
    setActiveHitIndex((i) => {
      const n = searchHits.length;
      if (n === 0) return -1;
      return ((i < 0 ? (dir === 1 ? -1 : 0) : i) + dir + n) % n;
    });
  }, [searchHits.length]);

  // Ctrl/Cmd+F opens the find bar instead of the browser's, which cannot see the canvas
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'f') {
        if (!pdfRef.current) return;
        e.preventDefault();
        openFind();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [openFind]);

  // ─── Zoom helpers ─────────────────────────────────────────────────────────
  const fitToWidth = useCallback(() => {
    setZoom(1.0);
  }, []);

  const fitToPage = useCallback(() => {
    if (!pdf || !containerRef.current) return;
    pdf.getPage(currentPage).then((page: any) => {
      const vp = page.getViewport({ scale: 1.0 });
      const containerH = containerRef.current!.clientHeight - 32;
      const effectiveW = (containerWidth > 0 ? containerWidth : containerRef.current!.clientWidth) - 32;

      const widthScale = effectiveW / vp.width;
      const heightScale = containerH / vp.height;

      const targetZoom = Math.min(widthScale, heightScale) / widthScale;
      setZoom(Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, targetZoom)));
    }).catch(console.error);
  }, [pdf, currentPage, containerWidth]);

  // ─── Stabilised annotation callbacks (React.memo equality) ───────────────
  // Identity-stable wrappers that always call the LATEST handler (via ref).
  // Previously useCallback(fn, []) froze the first-render handler, so after
  // switching books annotations could be written with stale book/state.
  const handlersRef = useRef({
    onAddHighlight, onDeleteHighlight, onAddNote, onDeleteNote,
    onAddInkStroke, onDeleteInkStroke, onAddShape, onDeleteShape,
    onAddTextBox, onDeleteTextBox,
  });
  handlersRef.current = {
    onAddHighlight, onDeleteHighlight, onAddNote, onDeleteNote,
    onAddInkStroke, onDeleteInkStroke, onAddShape, onDeleteShape,
    onAddTextBox, onDeleteTextBox,
  };
  const stableOnAddHighlight = useCallback((h: Parameters<typeof onAddHighlight>[0]) => handlersRef.current.onAddHighlight(h), []);
  const stableOnDeleteHighlight = useCallback((id: string) => handlersRef.current.onDeleteHighlight(id), []);
  const stableOnAddNote = useCallback((n: Parameters<typeof onAddNote>[0]) => handlersRef.current.onAddNote(n), []);
  const stableOnDeleteNote = useCallback((id: string) => handlersRef.current.onDeleteNote(id), []);
  const stableOnAddInkStroke = useCallback((s: Parameters<typeof onAddInkStroke>[0]) => handlersRef.current.onAddInkStroke(s), []);
  const stableOnDeleteInkStroke = useCallback((id: string) => handlersRef.current.onDeleteInkStroke(id), []);
  const stableOnAddShape = useCallback((s: Parameters<typeof onAddShape>[0]) => handlersRef.current.onAddShape(s), []);
  const stableOnDeleteShape = useCallback((id: string) => handlersRef.current.onDeleteShape(id), []);
  const stableOnAddTextBox = useCallback((t: Parameters<typeof onAddTextBox>[0]) => handlersRef.current.onAddTextBox(t), []);
  const stableOnDeleteTextBox = useCallback((id: string) => handlersRef.current.onDeleteTextBox(id), []);
  const stableOnSelectShapeId = useCallback(setSelectedShapeId, []);
  const stableOnSelectNote = useCallback(setSelectedNote, []);

  // ─── Palette & toolbar helpers ────────────────────────────────────────────
  const paletteColors = [
    '#fbbf24', '#e5565c', '#10b981', '#f97316',
    '#3b82f6', '#9061ff', '#ec4899', '#000000',
  ];

  // The narrowest phones have no room for the page arrows next to the colour button
  const pageArrows = toolMode === 'view' ? '' : 'max-[389px]:hidden';

  const toolBtn = (
    id: string,
    mode: ToolMode,
    icon: React.ReactNode,
    label: string,
    extraActive?: boolean
  ) => {
    const active = toolMode === mode || extraActive;
    return (
      <button
        id={id}
        onClick={() => {
          setToolMode(mode);
          setSelectedShapeId(null);
          setEraserMenuOpen(false);
        }}
        title={label}
        aria-label={label}
        aria-pressed={active}
        className={`${pillIcon} ${active ? pillActive : ''}`}
      >
        {icon}
      </button>
    );
  };


  // ─── Virtualization: which pages are mounted ──────────────────────────────
  // Continuous: a window around the current page, spacers for the rest.
  // Single page: the neighbours are rendered in advance, so turning a page is instant.
  const renderZoom = useSettled(zoom);
  const settledPage = useSettled(currentPage);
  const mountedPages = useMemo((): number[] => {
    const [center, reach] = isContinuous ? [currentPage, PRELOAD_WINDOW] : [settledPage, 1];
    const pages = new Set([currentPage]);
    for (let i = center - reach; i <= center + reach; i++) pages.add(i);
    return [...pages].filter((p) => p >= 1 && p <= totalPages).sort((a, b) => a - b);
  }, [isContinuous, currentPage, settledPage, totalPages]);

  // ─── Shared props object (memoised to avoid object identity churn) ─────────
  const sharedItemProps = useMemo(() => ({
    pdf,
    zoom,
    renderZoom,
    containerWidth,
    darkMode,
    toolMode,
    activeShape,
    eraserMode,
    annotColor,
    hlColor,
    inkWidth,
    hlWidth,
    highlights,
    notes,
    inkStrokes,
    shapes,
    textBoxes,
    onAddHighlight: stableOnAddHighlight,
    onDeleteHighlight: stableOnDeleteHighlight,
    onAddNote: stableOnAddNote,
    onDeleteNote: stableOnDeleteNote,
    onAddInkStroke: stableOnAddInkStroke,
    onDeleteInkStroke: stableOnDeleteInkStroke,
    onAddShape: stableOnAddShape,
    onDeleteShape: stableOnDeleteShape,
    onAddTextBox: stableOnAddTextBox,
    onDeleteTextBox: stableOnDeleteTextBox,
    selectedShapeId,
    onSelectShapeId: stableOnSelectShapeId,
    onSelectNote: stableOnSelectNote,
    onPageBase: handlePageBase,
    searchHits,
    activeHit,
    onNavigateDest: handleNavigateDest,
  }), [
    pdf, zoom, renderZoom, containerWidth, darkMode, toolMode, activeShape, eraserMode,
    annotColor, hlColor, inkWidth, hlWidth,
    searchHits, activeHit, handleNavigateDest,
    highlights, notes, inkStrokes, shapes, textBoxes,
    selectedShapeId,
    stableOnAddHighlight, stableOnDeleteHighlight,
    stableOnAddNote, stableOnDeleteNote,
    stableOnAddInkStroke, stableOnDeleteInkStroke,
    stableOnAddShape, stableOnDeleteShape,
    stableOnAddTextBox, stableOnDeleteTextBox,
    stableOnSelectShapeId, stableOnSelectNote,
    handlePageBase,
  ]);

  // ─── Render ───────────────────────────────────────────────────────────────
  return (
    <div
      id="pdf-reader-root"
      className="pdf-reader-root flex flex-col h-full bg-transparent text-(--color-on-surface) transition-colors duration-300 overflow-hidden relative"
    >
      {/* ── Reading tools: one floating pill at the bottom, the rest behind "More" ── */}
      <div ref={pillRef} className="absolute z-40 bottom-[calc(1rem+var(--safe-bottom))] sm:bottom-6 left-1/2 -translate-x-1/2 w-max max-w-[calc(100%-16px)] cursor-default">
        <div
          ref={toolbarRef}
          role="toolbar"
          aria-label="Reading tools"
          className="flex items-center sm:gap-0.5 h-12 px-1 sm:px-1.5 rounded-full bg-[var(--surface)] border border-black/5 dark:border-white/10 shadow-[0_14px_40px_-14px_rgba(0,0,0,.35)] overflow-x-auto no-scrollbar select-none"
        >
          {/* Page */}
          <button
            id="reader-prev-btn"
            onClick={() => handlePageSelectAndScroll(currentPage - 1)}
            disabled={currentPage <= 1 || loading}
            className={`${pillIcon} ${pageArrows}`}
            title="Previous page"
            aria-label="Previous page"
          >
            <ChevronLeft size={18} strokeWidth={1.75} />
          </button>
          <div className="flex items-center text-[14px] tabular-nums shrink-0">
            <input
              id="reader-page-jump"
              type="text"
              inputMode="numeric"
              aria-label="Current page"
              value={pageDraft}
              onChange={(e) => setPageDraft(e.target.value.replace(/[^0-9]/g, ''))}
              onBlur={commitPageDraft}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  commitPageDraft();
                  (e.target as HTMLInputElement).blur();
                } else if (e.key === 'Escape') {
                  setPageDraft(String(currentPage));
                  (e.target as HTMLInputElement).blur();
                }
              }}
              style={{ width: `${Math.max(2, String(totalPages).length) + 1}ch` }}
              className="text-center bg-transparent outline-none font-medium text-[var(--text)] rounded-md focus:bg-black/[.05] dark:focus:bg-white/10"
            />
            <span className="text-[var(--text-muted)]">/ {totalPages}</span>
          </div>
          <button
            id="reader-next-btn"
            onClick={() => handlePageSelectAndScroll(currentPage + 1)}
            disabled={currentPage >= totalPages || loading}
            className={`${pillIcon} ${pageArrows}`}
            title="Next page"
            aria-label="Next page"
          >
            <ChevronRight size={18} strokeWidth={1.75} />
          </button>

          <span className="hidden sm:block h-6 w-px mx-1 bg-[var(--line)] shrink-0" aria-hidden />

          {/* Tools */}
          {toolBtn('tool-view', 'view', <MousePointer size={17} strokeWidth={1.75} />, 'Select')}
          {toolBtn('tool-highlight', 'highlight', <Highlighter size={17} strokeWidth={1.75} />, 'Highlight')}
          {toolBtn('tool-note', 'note', <MessageSquare size={17} strokeWidth={1.75} />, 'Note')}
          {toolBtn('tool-ink', 'ink', <Pen size={17} strokeWidth={1.75} />, 'Pen')}
          <button
            id="tool-shapes"
            ref={shapesBtnRef}
            onClick={() => {
              if (!shapesDropdownOpen && shapesBtnRef.current) setShapesMenuPos(above(shapesBtnRef.current, 160));
              setShapesDropdownOpen((prev) => !prev);
              setEraserMenuOpen(false);
              setPaletteOpen(false);
              setMoreOpen(false);
            }}
            title="Shapes and text"
            aria-label="Shapes and text"
            aria-expanded={shapesDropdownOpen}
            className={`${pillIcon} ${
              toolMode === 'shape' || toolMode === 'textbox' ? pillActive : ''
            }`}
          >
            {toolMode === 'textbox' ? (
              <Type size={17} strokeWidth={1.75} />
            ) : (
              <Shapes size={17} strokeWidth={1.75} />
            )}
          </button>
          {/* Picks the eraser and offers its two types */}
          <button
            id="tool-eraser"
            ref={eraserBtnRef}
            onClick={() => {
              if (eraserBtnRef.current) setEraserMenuPos(above(eraserBtnRef.current, 248));
              setEraserMenuOpen((prev) => toolMode !== 'eraser' || !prev);
              setToolMode('eraser');
              setSelectedShapeId(null);
              setShapesDropdownOpen(false);
              setPaletteOpen(false);
              setMoreOpen(false);
            }}
            title="Eraser"
            aria-label="Eraser"
            aria-pressed={toolMode === 'eraser'}
            aria-expanded={eraserMenuOpen}
            className={`${pillIcon} ${toolMode === 'eraser' ? pillActive : ''}`}
          >
            <Eraser size={17} strokeWidth={1.75} />
          </button>
          {toolMode !== 'view' && toolMode !== 'eraser' && (
          <button
            ref={paletteBtnRef}
            onClick={() => {
              if (!paletteOpen && paletteBtnRef.current) setPaletteMenuPos(above(paletteBtnRef.current, 140));
              setPaletteOpen((prev) => !prev);
              setEraserMenuOpen(false);
              setShapesDropdownOpen(false);
              setMoreOpen(false);
            }}
            title={editsHighlight ? 'Highlight colour' : 'Pen, shape and text colour'}
            aria-label="Colour"
            aria-expanded={paletteOpen}
            className="w-[30px] h-8 sm:w-9 sm:h-9 shrink-0 rounded-full grid place-items-center cursor-pointer hover:bg-black/[.05] dark:hover:bg-white/10"
          >
            <span
              className="w-5 h-5 rounded-full ring-2 ring-[var(--surface)] shadow-[0_0_0_1px_rgba(0,0,0,.15)]"
              style={{ backgroundColor: activeColor }}
            />
          </button>
          )}

          <span className="hidden sm:block h-6 w-px mx-1 bg-[var(--line)] shrink-0" aria-hidden />

          <button
            ref={moreBtnRef}
            onClick={() => {
              if (!moreOpen && moreBtnRef.current) setMoreMenuPos(above(moreBtnRef.current, 240, true));
              setMoreOpen((prev) => !prev);
              setEraserMenuOpen(false);
              setShapesDropdownOpen(false);
              setPaletteOpen(false);
            }}
            title={viewLocked ? 'More (zoom is locked)' : 'More'}
            aria-label={viewLocked ? 'More reading options, zoom is locked' : 'More reading options'}
            aria-expanded={moreOpen}
            className={`${pillIcon} relative ${moreOpen ? pillActive : ''}`}
          >
            <MoreHorizontal size={18} strokeWidth={1.75} />
            {viewLocked && (
              <span className="absolute top-0 right-0 w-3.5 h-3.5 rounded-full grid place-items-center bg-[var(--text)] text-[var(--app-bg)] ring-2 ring-[var(--surface)]">
                <Lock size={8} strokeWidth={3} />
              </span>
            )}
          </button>
        </div>
        {pet !== 'off' && pdf && !loading && (
          <PixelPet
            key={pet}
            kind={pet}
            tool={toolMode}
            containerRef={pillRef}
            scrollerRef={toolbarRef}
            targetId={
              toolMode === 'view' ? 'tool-view'
              : toolMode === 'highlight' ? 'tool-highlight'
              : toolMode === 'note' ? 'tool-note'
              : toolMode === 'ink' ? 'tool-ink'
              : toolMode === 'eraser' ? 'tool-eraser'
              : 'tool-shapes'
            }
            page={currentPage}
            totalPages={totalPages}
            marks={{ highlights: highlights.length, ink: inkStrokes.length, notes: notes.length, other: shapes.length + textBoxes.length }}
          />
        )}
      </div>

        {/* Menus open upwards from the pill. Fixed, and outside the centred (transformed)
            wrapper: a transform would make them position against the pill, not the window. */}
        <div ref={dropdownRef}>
          {shapesDropdownOpen && shapesMenuPos && (
            <div className={menuBox} style={{ bottom: shapesMenuPos.bottom, left: shapesMenuPos.left, width: 160 }}>
              {(
                [
                  ['rect', <Square size={16} />, 'Rectangle'],
                  ['circle', <Circle size={16} />, 'Circle'],
                  ['line', <Minus size={16} />, 'Line'],
                  ['arrow', <MoveRight size={16} />, 'Arrow'],
                ] as const
              ).map(([kind, icon, label]) => (
                <button
                  key={kind}
                  onClick={() => {
                    setToolMode('shape');
                    setActiveShape(kind);
                    setSelectedShapeId(null);
                    setShapesDropdownOpen(false);
                  }}
                  className={`${menuRow} ${toolMode === 'shape' && activeShape === kind ? menuRowActive : ''}`}
                >
                  {icon}
                  {label}
                </button>
              ))}
              <div className="h-px bg-[var(--line)] my-1" />
              <button
                onClick={() => {
                  setToolMode('textbox');
                  setSelectedShapeId(null);
                  setShapesDropdownOpen(false);
                }}
                className={`${menuRow} ${toolMode === 'textbox' ? menuRowActive : ''}`}
              >
                <Type size={16} />
                Text box
              </button>
            </div>
          )}

          {eraserMenuOpen && eraserMenuPos && (
            <div className={menuBox} style={{ bottom: eraserMenuPos.bottom, left: eraserMenuPos.left, width: 248 }}>
              {(
                [
                  ['stroke', <Spline size={16} />, 'Stroke eraser', 'Removes whatever it touches'],
                  ['partial', <Eraser size={16} />, 'Partial eraser', 'Removes only the part it touches'],
                ] as const
              ).map(([mode, icon, label, hint]) => (
                <button
                  key={mode}
                  aria-pressed={eraserMode === mode}
                  onClick={() => {
                    chooseEraser(mode);
                    setEraserMenuOpen(false);
                  }}
                  className={`${menuRow} text-left ${eraserMode === mode ? menuRowActive : ''}`}
                >
                  {icon}
                  <span className="flex-1">
                    {label}
                    <span className="block text-[12px] text-[var(--text-muted)]">{hint}</span>
                  </span>
                  {eraserMode === mode && <Check size={15} />}
                </button>
              ))}
            </div>
          )}

          {paletteOpen && paletteMenuPos && (
            <div
              className={`${menuBox} grid grid-cols-4 gap-2 !p-2.5`}
              style={{ bottom: paletteMenuPos.bottom, left: paletteMenuPos.left }}
            >
              {paletteColors.map((c) => (
                <button
                  key={c}
                  onClick={() => {
                    (editsHighlight ? setHlColor : setAnnotColor)(c);
                    setPaletteOpen(false);
                  }}
                  title={c}
                  aria-label={`Colour ${c}`}
                  className={`w-6 h-6 rounded-full transition-transform active:scale-90 ${
                    activeColor === c ? 'ring-2 ring-offset-2 ring-[var(--text)] ring-offset-[var(--surface)]' : ''
                  }`}
                  style={{ backgroundColor: c }}
                />
              ))}
            </div>
          )}

          {moreOpen && moreMenuPos && (
            <div className={menuBox} style={{ bottom: moreMenuPos.bottom, left: moreMenuPos.left, width: 240 }}>
              <div className="flex items-center justify-between px-3 py-1.5">
                <span className="text-[14px] text-[var(--text)]">Zoom</span>
                <div className="flex items-center gap-0.5">
                  <button
                    onClick={() => zoomTo(+(latestZoom() - 0.1).toFixed(2), focusAt())}
                    disabled={viewLocked}
                    className="w-8 h-8 rounded-full grid place-items-center text-[var(--text-muted)] hover:bg-black/[.05] dark:hover:bg-white/10 disabled:opacity-30 disabled:pointer-events-none"
                    aria-label="Zoom out"
                  >
                    <ZoomOut size={16} />
                  </button>
                  <button
                    onClick={() => zoomTo(1, focusAt())}
                    disabled={viewLocked}
                    title="Fit width"
                    className="min-w-12 h-8 rounded-full text-[13px] tabular-nums text-[var(--text)] hover:bg-black/[.05] dark:hover:bg-white/10 disabled:pointer-events-none"
                  >
                    {Math.round(zoom * 100)}%
                  </button>
                  <button
                    onClick={() => zoomTo(+(latestZoom() + 0.1).toFixed(2), focusAt())}
                    disabled={viewLocked}
                    className="w-8 h-8 rounded-full grid place-items-center text-[var(--text-muted)] hover:bg-black/[.05] dark:hover:bg-white/10 disabled:opacity-30 disabled:pointer-events-none"
                    aria-label="Zoom in"
                  >
                    <ZoomIn size={16} />
                  </button>
                </div>
              </div>
              <button
                id="reader-lock-btn"
                role="switch"
                aria-checked={viewLocked}
                disabled={!pdf || loading}
                onClick={() => {
                  setMoreOpen(false);
                  toggleViewLock();
                }}
                className={`${menuRow} text-left ${viewLocked ? menuRowActive : ''}`}
              >
                <Lock size={16} />
                <span className="flex-1">
                  Lock zoom
                  <span className="block text-[12px] text-[var(--text-muted)]">No sideways sliding</span>
                </span>
                {viewLocked && <Check size={15} />}
              </button>
              <div className="h-px bg-[var(--line)] my-1" />
              <button
                disabled={!pdf || loading}
                onClick={() => {
                  setMoreOpen(false);
                  findOpen ? closeFind() : openFind();
                }}
                className={menuRow}
              >
                <Search size={16} />
                <span className="flex-1 text-left">Find in document</span>
                <kbd className="[@media(pointer:coarse)]:hidden text-[11px] text-[var(--text-muted)] font-sans">Ctrl F</kbd>
              </button>
              <button
                onClick={() => {
                  setMoreOpen(false);
                  setThumbnailOpen((p) => !p);
                }}
                className={menuRow}
              >
                <AlignJustify size={16} />
                <span className="flex-1 text-left">Pages and contents</span>
                {thumbnailOpen && <Check size={15} />}
              </button>
              <button onClick={handleToggleContinuous} className={menuRow}>
                <ScrollText size={16} />
                <span className="flex-1 text-left">Continuous scroll</span>
                {isContinuous && <Check size={15} />}
              </button>
              <button
                onClick={() => {
                  setMoreOpen(false);
                  toggleFullscreen();
                }}
                className={menuRow}
              >
                {isFullscreen ? <Minimize size={16} /> : <Maximize size={16} />}
                <span className="flex-1 text-left">{isFullscreen ? 'Exit full screen' : 'Full screen'}</span>
              </button>
              <div className="h-px bg-[var(--line)] my-1" />
              <p className="px-3 pt-1 pb-1.5 text-[12px] text-[var(--text-muted)]">Reading buddy</p>
              <div role="radiogroup" aria-label="Reading buddy" className="grid grid-cols-5 gap-1 px-1 pb-1">
                {PET_KINDS.map((p) => (
                  <button
                    key={p.id}
                    role="radio"
                    aria-checked={pet === p.id}
                    aria-label={p.label}
                    title={p.label}
                    onClick={() => setPet(p.id)}
                    className={`h-11 rounded-xl grid place-items-center cursor-pointer transition-colors hover:bg-black/[.05] dark:hover:bg-white/[.08] ${
                      pet === p.id ? 'bg-black/[.06] dark:bg-white/[.1] ring-1 ring-[var(--text)]' : ''
                    }`}
                  >
                    <PetSprite kind={p.id} scale={2} />
                  </button>
                ))}
                <button
                  role="radio"
                  aria-checked={pet === 'off'}
                  onClick={() => setPet('off')}
                  className={`h-11 rounded-xl text-[12px] cursor-pointer transition-colors text-[var(--text-muted)] hover:bg-black/[.05] dark:hover:bg-white/[.08] ${
                    pet === 'off' ? 'bg-black/[.06] dark:bg-white/[.1] ring-1 ring-[var(--text)] text-[var(--text)]' : ''
                  }`}
                >
                  Off
                </button>
              </div>
            </div>
          )}
        </div>

      {/* ── Body ─────────────────────────────────────────────────────────── */}
      <div className="flex flex-1 min-h-0 overflow-hidden relative">
        {/* Mobile backdrop for thumbnail sidebar */}
        {thumbnailOpen && pdf && !loading && (
          <div
            onClick={() => setThumbnailOpen(false)}
            className="fixed inset-0 bg-black/40 backdrop-blur-xs z-30 md:hidden"
          />
        )}

        {/* Thumbnail sidebar */}
        {thumbnailOpen && pdf && !loading && (
          <div className="fixed inset-y-0 left-0 z-40 md:static md:z-auto h-full shadow-2xl md:shadow-none">
            <ThumbnailSidebar
              pdf={pdf}
              totalPages={totalPages}
              currentPage={currentPage}
              onPageSelect={(page) => {
                handlePageSelectAndScroll(page);
                if (window.innerWidth < 768) {
                  setThumbnailOpen(false);
                }
              }}
              onNavigateDest={(dest) => {
                handleNavigateDest(dest);
                if (window.innerWidth < 768) {
                  setThumbnailOpen(false);
                }
              }}
              onClose={() => setThumbnailOpen(false)}
              darkMode={darkMode}
            />
          </div>
        )}

        {/* Find bar, floating over the top-right of the page area */}
        {findOpen && pdf && !loading && (
          <div
            role="search"
            className="absolute top-2 right-3 sm:right-5 z-30 flex items-center gap-1 pl-2.5 pr-1 h-9 rounded-lg bg-[var(--surface)] border border-[var(--line)] shadow-[var(--elevation-md)] animate-fade-up"
          >
            <Search size={13} className="text-stone-400 shrink-0" />
            <input
              ref={findInputRef}
              type="text"
              aria-label="Find in document"
              placeholder="Find in document"
              value={findQuery}
              onChange={(e) => setFindQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  stepHit(e.shiftKey ? -1 : 1);
                } else if (e.key === 'Escape') {
                  e.preventDefault();
                  closeFind();
                }
              }}
              className="w-36 sm:w-48 bg-transparent outline-none text-xs text-[var(--text)] placeholder:text-stone-400"
            />
            <span
              aria-live="polite"
              className="text-[11px] tabular-nums text-stone-500 min-w-14 text-right pr-1"
            >
              {findQuery.trim()
                ? searchHits.length
                  ? `${activeHitIndex + 1 || '–'} / ${searchHits.length}${searching ? '+' : ''}`
                  : searching ? 'Searching…' : 'No matches'
                : ''}
            </span>
            <button
              type="button"
              onClick={() => stepHit(-1)}
              disabled={searchHits.length === 0}
              title="Previous match (Shift+Enter)"
              className="w-7 h-7 flex items-center justify-center rounded-md text-stone-600 dark:text-stone-300 hover:bg-[var(--surface-hover)] disabled:opacity-30"
            >
              <ChevronUp size={14} />
            </button>
            <button
              type="button"
              onClick={() => stepHit(1)}
              disabled={searchHits.length === 0}
              title="Next match (Enter)"
              className="w-7 h-7 flex items-center justify-center rounded-md text-stone-600 dark:text-stone-300 hover:bg-[var(--surface-hover)] disabled:opacity-30"
            >
              <ChevronDown size={14} />
            </button>
            <button
              type="button"
              onClick={closeFind}
              title="Close (Esc)"
              className="w-7 h-7 flex items-center justify-center rounded-md text-stone-500 hover:bg-[var(--surface-hover)]"
            >
              <X size={14} />
            </button>
          </div>
        )}

        {/* Main scroll / canvas container */}
        <div
          ref={containerRef}
          data-pdf-scroll
          // isolate: the pages' own layers (drawing surface z-30, popups z-50) stay inside
          // this box, so in a drawing tool they can never cover the tool pill above it
          className={`flex-1 overflow-y-auto ${viewLocked ? 'overflow-x-hidden' : 'overflow-x-auto'} p-3 sm:p-8 pb-[calc(6rem+var(--safe-bottom))] sm:pb-28 relative isolate bg-[var(--app-bg)] selection:text-transparent`}
        >
          {loading && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-stone-100/80 dark:bg-stone-900/80 backdrop-blur-sm z-50">
              <div className="animate-spin rounded-full h-10 w-10 border-2 border-brand border-t-transparent" />
              <p className="text-xs font-medium text-stone-600 dark:text-stone-400 ">
                {downloaded === null ? 'Opening document…' : `Downloading ${Math.round(downloaded * 100)}%`}
              </p>
            </div>
          )}

          {!loading && loadError && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 p-6 text-center">
              <FileText size={28} className="text-rose-500" />
              <p className="text-sm font-semibold text-stone-800 dark:text-stone-200">Couldn't open this PDF</p>
              <p className="text-xs text-stone-500 max-w-sm">{loadError}</p>
              <button
                onClick={() => setAttempt((n) => n + 1)}
                className="mt-2 px-3 py-1.5 rounded-lg text-xs font-semibold bg-brand text-white hover:bg-brand-active"
              >
                Try again
              </button>
            </div>
          )}

          {!loading && pdf && (
            <div className="w-full flex flex-col min-h-full">
              {isContinuous ? (
                Array.from({ length: totalPages }, (_, i) => i + 1).map((pageNum) => {
                  const base = pageBases.current.get(pageNum) ?? defaultBase;
                  if (mountedPages.includes(pageNum)) {
                    return <PDFPageItem key={pageNum} pageNum={pageNum} initialBase={base} {...sharedItemProps} />;
                  }
                  const size = getDisplaySize(base, containerWidth, zoom);
                  return <PageSpacer key={pageNum} pageNum={pageNum} width={size.w} height={size.h} />;
                })
              ) : (
                mountedPages.map((pageNum) => (
                  <div
                    key={pageNum}
                    aria-hidden={pageNum !== currentPage}
                    className={pageNum === currentPage ? undefined : 'h-0 w-full overflow-hidden invisible'}
                  >
                    <PDFPageItem
                      pageNum={pageNum}
                      initialBase={pageBases.current.get(pageNum) ?? defaultBase}
                      prerender
                      {...sharedItemProps}
                    />
                  </div>
                ))
              )}
            </div>
          )}
        </div>
      </div>

      {/* ── Selected note card ───────────────────────────────────────────── */}
      {selectedNote && (
        <div className="absolute top-20 right-3 sm:right-6 z-50 p-4 w-72 max-w-[calc(100%-1.5rem)] rounded-2xl shadow-xl border border-(--color-outline-variant) bg-(--color-surface) text-(--color-on-surface)">
          <div className="flex items-center justify-between mb-2 pb-2 border-b border-(--color-outline-variant)">
            <span className="text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
              Note — Page {selectedNote.page}
            </span>
            <button
              onClick={() => {
                setSelectedNote(null);
                onClearSelectedNoteId?.();
              }}
              className="p-1 text-zinc-400 hover:bg-(--color-surface-container-high) rounded"
            >
              <X size={13} />
            </button>
          </div>
          <p className="text-xs wrap-break-word whitespace-pre-wrap select-text leading-relaxed text-(--color-on-surface)">
            {selectedNote.text}
          </p>
          <div className="flex items-center justify-between mt-4 pt-2 border-t border-(--color-outline-variant)">
            <span className="text-[10px] font-mono text-zinc-400">
              {selectedNote.createdAt && !isNaN(new Date(selectedNote.createdAt).getTime())
                ? new Date(selectedNote.createdAt).toLocaleDateString()
                : 'Just now'}
            </span>
            <button
              onClick={() => {
                if (window.confirm('Delete note?')) {
                  onDeleteNote(selectedNote.id);
                  setSelectedNote(null);
                  onClearSelectedNoteId?.();
                }
              }}
              className="text-xs text-red-500 hover:text-red-600 flex items-center gap-1 font-medium cursor-pointer"
            >
              <Trash2 size={12} /> Delete
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
