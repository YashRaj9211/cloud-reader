import React, { useEffect, useLayoutEffect, useMemo, useRef, useState, useCallback } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import {
  Highlight,
  StickyNote,
  InkStroke,
  ShapeAnnotation,
  ShapeKind,
  TextBox,
} from '../types';
import { Trash2, X, MessageSquare, Copy } from 'lucide-react';
import { SearchHit, getPageText, matchRects } from '../lib/pdfSearch';
import { PageSelection, copyText, guardSelection, mergeLineRects, readSelection, textInRects } from '../lib/textSelection';
import { ERASER_RADIUS, Erasable, EraserMode, erase, shapeEnds } from '../lib/eraser';

export type ToolMode = 'view' | 'highlight' | 'note' | 'ink' | 'eraser' | 'shape' | 'textbox';

export interface AnnotationData {
  highlights: Highlight[];
  notes: StickyNote[];
  inkStrokes: InkStroke[];
  shapes: ShapeAnnotation[];
  textBoxes: TextBox[];
}

export interface AnnotationHandlers {
  onAddHighlight: (h: Omit<Highlight, 'id' | 'createdAt'>) => void;
  onDeleteHighlight: (id: string) => void;
  onAddNote: (n: Omit<StickyNote, 'id' | 'createdAt'>) => void;
  onDeleteNote: (id: string) => void;
  onAddInkStroke: (s: Omit<InkStroke, 'id' | 'createdAt'>) => void;
  onDeleteInkStroke: (id: string) => void;
  onAddShape: (s: Omit<ShapeAnnotation, 'id' | 'createdAt'>) => void;
  onDeleteShape: (id: string) => void;
  onAddTextBox: (t: Omit<TextBox, 'id' | 'createdAt'>) => void;
  onDeleteTextBox: (id: string) => void;
}

interface PDFPageItemProps extends AnnotationData, AnnotationHandlers {
  key?: React.Key;
  pdf: any;
  pageNum: number;
  zoom: number;
  /** Follows zoom once it settles: zooming scales the old canvas until the sharp one is ready */
  renderZoom: number;
  containerWidth: number;
  /** Render although the page is not on screen (next/previous page in single-page mode) */
  prerender?: boolean;
  /** Page size at scale 1 as far as known; replaced by the exact size when the page loads */
  initialBase: PageBase | null;
  darkMode: boolean;
  toolMode: ToolMode;
  activeShape: ShapeKind;
  eraserMode: EraserMode;
  /** Colour of pen strokes, shapes and text boxes */
  annotColor: string;
  /** Colour of highlights, freehand and from a text selection */
  hlColor: string;
  inkWidth: number;
  hlWidth: number;
  selectedShapeId: string | null;
  onSelectShapeId: (id: string | null) => void;
  onSelectNote: (note: StickyNote | null) => void;
  /** Lets the parent size the spacer that replaces this page when it is unmounted */
  onPageBase?: (pageNum: number, base: PageBase) => void;
  /** Find-bar matches in the whole document; this page draws its own */
  searchHits: SearchHit[];
  /** The match the find bar is on, scrolled into view when it is on this page */
  activeHit: SearchHit | null;
  /** Follows a link inside the document */
  onNavigateDest: (dest: unknown) => void;
}

/** Vertical space between pages; the spacer of an unmounted page uses the same. */
export const PAGE_GAP_CLASS = 'mb-3';

/** `#rrggbb` → `rgba(r,g,b,alpha)`; other colour strings are returned unchanged. */
export function withAlpha(color: string, alpha: number): string {
  const m = /^#([0-9a-f]{6})$/i.exec(color);
  if (!m) return color;
  const n = parseInt(m[1], 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${alpha})`;
}

interface PageLink {
  x: number;
  y: number;
  w: number;
  h: number;
  url?: string;
  dest?: unknown;
}

/** Unscaled page dimensions in PDF units */
export interface PageBase {
  w: number;
  h: number;
}

interface ShapeDrag {
  from: { x: number; y: number };
  to: { x: number; y: number };
}

/** On-screen size of a page: fitted to the container width, times the zoom. */
export function getDisplaySize(base: PageBase, containerWidth: number, zoom: number) {
  const width = containerWidth > 0 ? containerWidth : window.innerWidth;
  const margin = window.innerWidth < 768 ? 16 : 48;
  const scale = Math.max(0.1, (width - margin) / base.w) * zoom;
  return { w: Math.floor(base.w * scale), h: Math.floor(base.h * scale), scale };
}

function pxToPercent(val: number, total: number) {
  return (val / total) * 100;
}

// ── Dynamic Adaptive DPI & Quality for Mobile and Zoom ─────────────────────
/**
 * Dynamically computes the optimal Device Pixel Ratio (DPR) for rendering
 * the PDF page onto the <canvas>, balancing razor-sharp legibility on mobile
 * (Retina/OLED/high-DPI screens) with memory safety and performance.
 *
 * Why dynamic?
 * 1. Mobile devices typically have high DPR (2.5 - 3.5), but small CSS widths (~360-420px).
 *    A standard letter page (612pt) is scaled down to displayScale ≈ 0.55.
 *    If DPR is capped to 1.5, a 10pt font is rasterized at only ~8 pixels, resulting in
 *    blurry, unreadable smudges. Allowing full native DPR (up to 3.0 or 3.5) renders the font
 *    at ~18 physical pixels, making it crystal clear and readable.
 * 2. When the user zooms in (e.g. 2.5x - 3x), the CSS dimensions become large.
 *    Keeping DPR at 3.5 when zoomed in 3x would produce canvases exceeding 4096px,
 *    triggering iOS Safari memory limits. So as zoom/CSS size increases, we smoothly
 *    taper the DPR down while keeping total pixel density optimal.
 * 3. Enforces strict hardware safety boundaries:
 *    - Max dimension per side: 4096px (Safari limit)
 *    - Max canvas pixel area: 12 Megapixels (12 * 1024 * 1024)
 */
export function computeAdaptiveDPR(
  displayScale: number,
  zoom: number,
  cssW: number,
  cssH: number
): number {
  if (typeof window === 'undefined') return 1;

  const rawNativeDPR = window.devicePixelRatio || 1;
  const isMobile = window.innerWidth < 768;

  // Modern smartphones (iPhone Retina, Samsung OLED, Google Pixel) have DPR between 2.5 and 3.5.
  // On mobile screens, because displayScale is small (< 0.7) to fit the phone width,
  // we must provide high DPR so that a 10pt font has enough physical raster pixels
  // (e.g., 18-24 physical pixels) to be crisp and easily readable instead of blurry blobs.
  let targetDPR = rawNativeDPR;

  if (isMobile) {
    // If device reports a low DPR (e.g. 1 or 1.5 in older devices/emulators), ensure at least 2.0
    // so small text on a 360-400px screen is never pixelated.
    targetDPR = Math.max(targetDPR, 2.0);

    // On narrow phone viewports with fit-to-width (displayScale < 0.75), give an extra boost
    // when zoom is at or below 1.0 to maximize glyph sharpness and contrast.
    if (displayScale < 0.75 && zoom <= 1.0) {
      targetDPR = Math.min(targetDPR * 1.25, 3.5);
    }
  } else {
    // Desktop screens:
    // If 1x display, container width is already large (~1000-1400px), but 1.5 DPR provides
    // smooth anti-aliased text. If 2x Retina MacBook/4K monitor, use full 2.0 DPR.
    if (targetDPR <= 1.0) {
      targetDPR = 1.5;
    }
  }

  // Zoom-aware tapering:
  // As the user zooms in, each CSS pixel represents more screen real estate.
  // We can safely taper down the DPR so we don't allocate excessive canvas memory,
  // while keeping the rendered output ultra-sharp:
  if (zoom >= 2.5) {
    targetDPR = Math.min(targetDPR, 1.75);
  } else if (zoom >= 1.8) {
    targetDPR = Math.min(targetDPR, 2.0);
  } else if (zoom >= 1.2) {
    targetDPR = Math.min(targetDPR, 2.5);
  }

  // Strict hardware safety limits:
  // - iOS WebKit / Android Chrome max canvas dimension: 4096px
  // - Max canvas pixel budget: 12 Megapixels (12 * 1024 * 1024)
  const MAX_CANVAS_DIM = 4096;
  const MAX_CANVAS_PIXELS = 12 * 1024 * 1024;

  const w = Math.max(cssW, 1);
  const h = Math.max(cssH, 1);

  const maxDPRByDim = Math.min(MAX_CANVAS_DIM / w, MAX_CANVAS_DIM / h);
  const maxDPRByArea = Math.sqrt(MAX_CANVAS_PIXELS / (w * h));
  const safeCap = Math.min(maxDPRByDim, maxDPRByArea);

  const finalDPR = Math.max(1.0, Math.min(targetDPR, safeCap));
  return Math.round(finalDPR * 100) / 100;
}

// ── Page-level render task manager ─────────────────────────────────────────
// Shared map so that even during React StrictMode double-invoke, we can cancel
// the previous task before starting a new one.
const activeRenderTasks = new Map<string, { cancel: () => void }>();

function cancelRenderTask(key: string) {
  const task = activeRenderTasks.get(key);
  if (task) {
    task.cancel();
    activeRenderTasks.delete(key);
  }
}

// ── Render queue ────────────────────────────────────────────────────────────
// A page renders in some ten milliseconds, but a dozen started together all finish
// late. Few run at a time, and the one closest to the middle of the view goes first.
const MAX_PARALLEL_RENDERS = 2;
interface RenderJob {
  el: HTMLElement;
  run: () => Promise<void>;
}
const renderJobs = new Set<RenderJob>();
let runningRenders = 0;

function distanceFromView(el: HTMLElement): number {
  const { top, bottom } = el.getBoundingClientRect();
  const middle = window.innerHeight / 2;
  return top > middle ? top - middle : bottom < middle ? middle - bottom : 0;
}

function startNextRender() {
  while (runningRenders < MAX_PARALLEL_RENDERS && renderJobs.size > 0) {
    let next: RenderJob | null = null;
    let best = Infinity;
    for (const job of renderJobs) {
      const distance = distanceFromView(job.el);
      if (!next || distance < best) [next, best] = [job, distance];
    }
    renderJobs.delete(next!);
    runningRenders++;
    next!.run().finally(() => {
      runningRenders--;
      startNextRender();
    });
  }
}

/** Queues a render; returns a function that withdraws it if it has not started. */
function queueRender(job: RenderJob): () => void {
  renderJobs.add(job);
  // Pages that become visible together are compared before the first one starts
  queueMicrotask(startNextRender);
  return () => renderJobs.delete(job);
}

// ── Text layer task manager ──────────────────────────────────────────────────
// Cancellable TextLayer instance per page, keyed the same way as canvas tasks.
const activeTextTasks = new Map<string, { cancel: () => void }>();

function cancelTextTask(key: string) {
  const task = activeTextTasks.get(key);
  if (task) {
    try { task.cancel(); } catch { /* ignore */ }
    activeTextTasks.delete(key);
  }
}

// ────────────────────────────────────────────────────────────────────────────

function PDFPageItemInner({
  pdf,
  pageNum,
  zoom,
  renderZoom,
  containerWidth,
  prerender = false,
  initialBase,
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
  selectedShapeId,
  onSelectShapeId,
  onSelectNote,
  onPageBase,
  searchHits,
  activeHit,
  onNavigateDest,
}: PDFPageItemProps) {
  const pageContainerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const inkCanvasRef = useRef<HTMLCanvasElement>(null);
  const overlayRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  /** Div that PDF.js TextLayer populates with transparent, selectable spans */
  const textLayerRef = useRef<HTMLDivElement>(null);

  const [isNear, setIsNear] = useState(false);
  const isVisible = isNear || prerender;

  // Known synchronously, so pages keep their place while scrolling and zooming
  const [base, setBase] = useState<PageBase | null>(initialBase);
  const pageSize = useMemo(
    () => (base ? getDisplaySize(base, containerWidth, zoom) : { w: 0, h: 0, scale: 1 }),
    [base, containerWidth, zoom]
  );

  // Whether the canvas holds a picture. Stays true during a re-render: the old
  // picture, scaled, is far better than a blank block.
  const [rendered, setRendered] = useState(false);
  // Whether the text layer holds its spans, which search marks are measured on
  const [textReady, setTextReady] = useState(false);
  const [links, setLinks] = useState<PageLink[]>([]);
  const [marks, setMarks] = useState<{ x: number; y: number; w: number; h: number; active: boolean }[]>([]);

  // Drawing state
  const [isDrawing, setIsDrawing] = useState(false);
  /** The shape being drawn, in pixels; the ref is up to date before the next render */
  const dragRef = useRef<ShapeDrag | null>(null);
  const [drag, setDrag] = useState<ShapeDrag | null>(null);

  // Ink state
  const [inkDrawing, setInkDrawing] = useState(false);
  const inkPointsRef = useRef<{ x: number; y: number }[]>([]);

  // Eraser state
  const [erasing, setErasing] = useState<Erasable | null>(null);
  const [eraserPos, setEraserPos] = useState<{ x: number; y: number } | null>(null);
  const eraserRadius = ERASER_RADIUS[eraserMode];

  // Local popups
  const [notePopup, setNotePopup] = useState<{ x: number; y: number } | null>(null);
  const [noteText, setNoteText] = useState('');
  const [activeTextBox, setActiveTextBox] = useState<{ x: number; y: number; text: string } | null>(null);

  // ── Text-selection action bar state ──────────────────────────────────────
  interface SelectionBar {
    /** Lines selected on this page, in percent, so scrolling and zooming do not move them */
    rects: PageSelection['rects'];
    /** Every page the selection covers, this one included */
    pages: PageSelection[];
    text: string;
  }
  const [selectionBar, setSelectionBar] = useState<SelectionBar | null>(null);

  // Unique render task key for this page instance
  const renderTaskKey = `page-${pageNum}`;

  // Listen for device pixel ratio changes (e.g. dragging between monitors or browser zoom)
  const [deviceDPR, setDeviceDPR] = useState<number>(() =>
    typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1
  );

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const mq = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
    const update = () => setDeviceDPR(window.devicePixelRatio || 1);
    try {
      mq.addEventListener('change', update);
    } catch {
      mq.addListener(update);
    }
    return () => {
      try {
        mq.removeEventListener('change', update);
      } catch {
        mq.removeListener(update);
      }
    };
  }, [deviceDPR]);

  // ── 1. Render pages near the viewport, release those far from it ──────────
  useEffect(() => {
    const el = pageContainerRef.current;
    if (!el) return;
    const observer = new IntersectionObserver((entries) => setIsNear(entries[entries.length - 1].isIntersecting), {
      // Entries may be batched: only the last one is the current state.
      // The margin only works with the scroll container as root. Without it, pages
      // started rendering when already on screen and were dropped right after.
      root: el.closest('[data-pdf-scroll]'),
      rootMargin: '1500px 0px',
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (isVisible) return;
    const canvas = canvasRef.current;
    if (canvas) {
      // Release backing store memory by zeroing dimensions
      canvas.width = 0;
      canvas.height = 0;
    }
    if (textLayerRef.current) textLayerRef.current.innerHTML = '';
    setRendered(false);
    setTextReady(false);
    setSelectionBar(null);
  }, [isVisible]);

  // ── Links inside the document (table-of-contents entries, references, URLs) ──
  useEffect(() => {
    if (!pdf || !isVisible) return;
    let isMounted = true;
    pdf.getPage(pageNum).then(async (page: any) => {
      const viewport = page.getViewport({ scale: 1.0 });
      const annotations = await page.getAnnotations({ intent: 'display' });
      if (!isMounted) return;
      const found: PageLink[] = [];
      for (const a of annotations) {
        if (a.subtype !== 'Link' || !a.rect || (!a.url && !a.dest)) continue;
        const [x1, y1, x2, y2] = viewport.convertToViewportRectangle(a.rect);
        found.push({
          x: (Math.min(x1, x2) / viewport.width) * 100,
          y: (Math.min(y1, y2) / viewport.height) * 100,
          w: (Math.abs(x2 - x1) / viewport.width) * 100,
          h: (Math.abs(y2 - y1) / viewport.height) * 100,
          url: a.url,
          dest: a.dest,
        });
      }
      setLinks(found);
    }).catch(() => {
      // A page without readable annotations simply has no links
    });
    return () => {
      isMounted = false;
    };
  }, [pdf, pageNum, isVisible]);

  // ── 2. Exact page dimensions ──────────────────────────────────────────────
  useEffect(() => {
    if (!pdf) return;
    let isMounted = true;
    pdf.getPage(pageNum).then((page: any) => {
      if (!isMounted) return;
      const { width: w, height: h } = page.getViewport({ scale: 1.0 });
      setBase((prev) => (prev && prev.w === w && prev.h === h ? prev : { w, h }));
      onPageBase?.(pageNum, { w, h });
    }).catch((err: any) => {
      if (isMounted) console.error(`Page ${pageNum} could not be loaded:`, err);
    });
    return () => {
      isMounted = false;
    };
  }, [pdf, pageNum, onPageBase]);

  // The ink canvas maps pointer positions 1:1 to CSS pixels
  useEffect(() => {
    const ink = inkCanvasRef.current;
    if (!ink || !pageSize.w) return;
    ink.width = pageSize.w;
    ink.height = pageSize.h;
  }, [pageSize.w, pageSize.h]);

  // ── 3. Render canvas when visible ─────────────────────────────────────────
  useEffect(() => {
    const el = pageContainerRef.current;
    if (!pdf || !isVisible || !el) return;

    let isCancelled = false;

    // Cancel any previous in-flight render for this page
    cancelRenderTask(renderTaskKey);

    const render = (): Promise<void> => pdf.getPage(pageNum).then((page: any) => {
      if (isCancelled) return;

      const unscaled = page.getViewport({ scale: 1.0 });
      const css = getDisplaySize({ w: unscaled.width, h: unscaled.height }, containerWidth, renderZoom);

      // Adaptive DPI based on device screen density, zoom level, and viewport dimensions
      const dpr = computeAdaptiveDPR(css.scale, renderZoom, css.w, css.h);
      const renderVp = page.getViewport({ scale: css.scale * dpr });
      const newW = Math.floor(renderVp.width);
      const newH = Math.floor(renderVp.height);

      // Render into an offscreen canvas and blit when done. Resizing the visible
      // canvas up-front clears it, which made pages flash blank on every zoom /
      // resize / DPR change until the new render finished.
      const offscreen = document.createElement('canvas');
      offscreen.width = newW;
      offscreen.height = newH;
      const ctx = offscreen.getContext('2d');
      if (!ctx) return;

      // High quality smoothing for clear graphics and text
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';

      const task = page.render({ canvasContext: ctx, viewport: renderVp });

      // Register in the global task map so the next effect cleanup can cancel it
      activeRenderTasks.set(renderTaskKey, {
        cancel: () => {
          try { task.cancel(); } catch { /* ignore */ }
        },
      });

      return task.promise.then(() => {
        const canvas = canvasRef.current;
        if (!isCancelled && canvas) {
          activeRenderTasks.delete(renderTaskKey);
          canvas.width = newW;
          canvas.height = newH;
          canvas.getContext('2d')?.drawImage(offscreen, 0, 0);
          setRendered(true);
        }
        offscreen.width = 0;
        offscreen.height = 0;
      });
    }).catch((err: any) => {
      if (!isCancelled && err?.name !== 'RenderingCancelledException') {
        console.error(`Page ${pageNum} render error:`, err);
      }
    });

    const withdraw = queueRender({ el, run: render });
    return () => {
      isCancelled = true;
      withdraw();
      cancelRenderTask(renderTaskKey);
    };
  }, [pdf, pageNum, renderZoom, containerWidth, isVisible, deviceDPR, renderTaskKey]);

  // ── 4. Text layer ─────────────────────────────────────────────────────────
  // Built once per page. Its CSS derives every size from these variables, so a zoom
  // only updates them instead of creating thousands of spans again.
  useLayoutEffect(() => {
    const container = textLayerRef.current;
    container?.style.setProperty('--scale-factor', String(pageSize.scale));
    container?.style.setProperty('--total-scale-factor', String(pageSize.scale));
  }, [pageSize.scale]);

  const displayScaleRef = useRef(pageSize.scale);
  displayScaleRef.current = pageSize.scale;
  useEffect(() => {
    const container = textLayerRef.current;
    // After the picture, so that text selection never delays what is on screen
    if (!pdf || !isVisible || !rendered || !container) return;

    let isCancelled = false;
    let unguard: (() => void) | null = null;

    // Cancel any in-flight text task for this page before starting a new one
    cancelTextTask(renderTaskKey);

    pdf.getPage(pageNum).then((page: any) => {
      if (isCancelled) return;
      container.innerHTML = '';

      const textLayer = new pdfjsLib.TextLayer({
        textContentSource: page.streamTextContent(),
        container,
        viewport: page.getViewport({ scale: displayScaleRef.current }),
      });

      activeTextTasks.set(renderTaskKey, {
        cancel: () => { try { textLayer.cancel(); } catch { /* ignore */ } },
      });

      return textLayer.render().then(() => {
        if (isCancelled) return;
        activeTextTasks.delete(renderTaskKey);
        unguard = guardSelection(container);
        setTextReady(true);
      });
    }).catch((err: any) => {
      if (!isCancelled && err?.name !== 'AbortException') {
        console.error(`Page ${pageNum} text layer error:`, err);
      }
    });

    return () => {
      isCancelled = true;
      cancelTextTask(renderTaskKey);
      unguard?.();
      setTextReady(false);
    };
  }, [pdf, pageNum, isVisible, rendered, renderTaskKey]);

  // ── 4b. Find-bar matches on this page ─────────────────────────────────────
  // Measured once on the text layer, in percentages, so zooming does not move them.
  const pageHits = useMemo(() => searchHits.filter((h) => h.page === pageNum), [searchHits, pageNum]);
  const activeStart = activeHit && activeHit.page === pageNum ? activeHit.start : -1;
  useEffect(() => {
    const layer = textLayerRef.current;
    if (!pdf || !textReady || !layer || pageHits.length === 0) {
      setMarks((prev) => (prev.length ? [] : prev));
      return;
    }
    let isCancelled = false;
    getPageText(pdf, pageNum).then((text) => {
      if (isCancelled) return;
      const next: typeof marks = [];
      for (const hit of pageHits) {
        for (const r of matchRects(layer, text, hit)) next.push({ ...r, active: hit.start === activeStart });
      }
      setMarks(next);
    }).catch(() => {});
    return () => {
      isCancelled = true;
    };
  }, [pdf, pageNum, textReady, pageHits, activeStart]);

  // Bring the active match into view once it has been drawn
  const scrolledToHit = useRef<number>(-1);
  useEffect(() => {
    if (activeStart < 0) {
      scrolledToHit.current = -1;
      return;
    }
    if (scrolledToHit.current === activeStart) return;
    const mark = pageContainerRef.current?.querySelector('[data-active-mark]');
    if (mark) {
      scrolledToHit.current = activeStart;
      mark.scrollIntoView({ block: 'center', inline: 'nearest' });
    }
  }, [marks, activeStart]);

  // ── 5. Text-selection listener ────────────────────────────────────────────
  // In view mode, reads the selection once it is finished. A selection over several pages
  // shows one bar, on the page where it ended.
  const mouseHeldRef = useRef(false);
  const updateSelectionBar = useCallback(() => {
    const layer = textLayerRef.current;
    // Shown mid-drag, the bar would get in the way of the mouse
    if (mouseHeldRef.current) return;
    const found = toolMode === 'view' && layer ? readSelection(layer) : null;
    const own = found?.owner === pageNum ? found.pages.find((p) => p.page === pageNum) : undefined;
    setSelectionBar(found && own ? { rects: own.rects, pages: found.pages, text: found.text } : null);
  }, [toolMode, pageNum]);

  // Above the first selected line, else below the last one, else over the selection; always
  // inside the part of the page that is on screen and clear of the tool pill.
  const selectionBarRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const bar = selectionBarRef.current;
    const paper = bar?.parentElement;
    const scroller = bar?.closest<HTMLElement>('[data-pdf-scroll]');
    if (!selectionBar || !bar || !paper || !scroller) return;
    const first = selectionBar.rects[0];
    const last = selectionBar.rects.reduce((a, b) => (b.y + b.height > a.y + a.height ? b : a));
    const pillSpace = parseFloat(getComputedStyle(scroller).paddingBottom) || 0;

    const place = () => {
      const page = paper.getBoundingClientRect();
      const view = scroller.getBoundingClientRect();
      const gap = 8;
      // The visible part of the page, in page coordinates
      const minX = Math.max(view.left - page.left, 0) + gap;
      const maxX = Math.min(view.left + scroller.clientWidth - page.left, page.width) - gap - bar.offsetWidth;
      const minY = Math.max(view.top - page.top, 0) + gap;
      const maxY = Math.min(view.bottom - pillSpace - page.top, page.height) - gap - bar.offsetHeight;
      const selTop = (first.y / 100) * page.height;
      const selBottom = ((last.y + last.height) / 100) * page.height;

      const above = selTop - gap - bar.offsetHeight;
      const below = selBottom + gap;
      const isOffScreen = selBottom < view.top - page.top || selTop > view.bottom - page.top;
      let line = first;
      let top = above;
      if (!isOffScreen && above < minY) {
        if (below <= maxY) [top, line] = [below, last];
        else top = Math.max(minY, Math.min(above, maxY));
      }
      const center = ((line.x + line.width / 2) / 100) * page.width;
      bar.style.top = `${top}px`;
      bar.style.left = `${Math.max(minX, Math.min(center - bar.offsetWidth / 2, maxX))}px`;
    };
    place();
    scroller.addEventListener('scroll', place, { passive: true });
    window.addEventListener('resize', place);
    return () => {
      scroller.removeEventListener('scroll', place);
      window.removeEventListener('resize', place);
    };
  }, [selectionBar, pageSize]);

  // Debounced selectionchange listener for mobile handle dragging
  const selectionDebounceRef = useRef<any>(null);

  useEffect(() => {
    setSelectionBar(null);
    if (toolMode !== 'view') {
      window.getSelection()?.removeAllRanges();
    }
  }, [toolMode]);

  useEffect(() => {
    const handleSelectionChange = () => {
      if (toolMode !== 'view') return;
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed || !sel.toString().trim()) {
        setSelectionBar(null);
        return;
      }

      if (selectionDebounceRef.current) clearTimeout(selectionDebounceRef.current);
      selectionDebounceRef.current = setTimeout(() => {
        updateSelectionBar();
      }, 150);
    };

    document.addEventListener('selectionchange', handleSelectionChange);
    return () => {
      document.removeEventListener('selectionchange', handleSelectionChange);
      if (selectionDebounceRef.current) clearTimeout(selectionDebounceRef.current);
    };
  }, [toolMode, updateSelectionBar]);

  // Window pointer listeners to immediately update selection bar on touch/mouse release
  useEffect(() => {
    if (toolMode !== 'view') return;

    const handlePointerDown = () => {
      mouseHeldRef.current = true;
    };
    const handlePointerEnd = () => {
      mouseHeldRef.current = false;
      setTimeout(updateSelectionBar, 50);
    };

    // Capture phase: the action bar stops these events from bubbling
    window.addEventListener('mousedown', handlePointerDown, true);
    window.addEventListener('mouseup', handlePointerEnd, true);
    window.addEventListener('touchend', handlePointerEnd, true);

    return () => {
      mouseHeldRef.current = false;
      window.removeEventListener('mousedown', handlePointerDown, true);
      window.removeEventListener('mouseup', handlePointerEnd, true);
      window.removeEventListener('touchend', handlePointerEnd, true);
    };
  }, [toolMode, updateSelectionBar]);

  // ── Filtered annotation data for this page ─────────────────────────────────
  const pageAspect = base ? base.w / base.h : 1;
  const pageHighlights = useMemo(
    () =>
      highlights
        .filter((h) => h.page === pageNum)
        // Highlights saved by earlier versions hold every piece of text twice, and empty boxes.
        // Only pieces that touch are joined: a gap may have been made with the eraser.
        .map((h) => (h.rects?.length ? { ...h, rects: mergeLineRects(h.rects, pageAspect, 0.1) } : h)),
    [highlights, pageNum, pageAspect]
  );
  const pageNotes = notes.filter((n) => n.page === pageNum);
  const pageInkStrokes = inkStrokes.filter((s) => s.page === pageNum);
  const pageShapes = shapes.filter((s) => s.page === pageNum);
  const pageTextBoxes = textBoxes.filter((t) => t.page === pageNum);

  /** Strokes cover the same part of the page at every zoom and screen size */
  const strokeWidthOnPage = (stroke: InkStroke, width: number) =>
    // Older strokes do not say how wide the page was; most were drawn at 100% zoom
    stroke.width * (stroke.pageWidth ? width / stroke.pageWidth : zoom);

  const getRelPos = (e: { clientX: number; clientY: number }) => {
    if (!overlayRef.current) return { x: 0, y: 0 };
    const rect = overlayRef.current.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  };
  type PointerLike = { clientX: number; clientY: number };

  const drawOnInkCanvas = (
    x: number,
    y: number,
    start: boolean,
    width: number,
    color: string,
    opacity: number
  ) => {
    const canvas = inkCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.globalAlpha = opacity;
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    if (start) {
      ctx.beginPath();
      ctx.moveTo(x, y);
    } else {
      ctx.lineTo(x, y);
      ctx.stroke();
    }
  };

  const clearInkCanvas = () => {
    const canvas = inkCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
  };

  // ── Unified Stroke handlers (Ink & Highlight) ─────────────────────────────
  const isHighlighter = toolMode === 'highlight';
  const currentStrokeWidth = isHighlighter ? hlWidth : inkWidth;
  const currentOpacity = isHighlighter ? 0.35 : 1.0;
  const strokeColor = isHighlighter ? hlColor : annotColor;

  const onStrokeDown = (e: PointerLike) => {
    const { x, y } = getRelPos(e);
    setInkDrawing(true);
    inkPointsRef.current = [{ x, y }];
    drawOnInkCanvas(x, y, true, currentStrokeWidth, strokeColor, currentOpacity);
  };

  const onStrokeMove = (e: PointerLike) => {
    if (!inkDrawing) return;
    const { x, y } = getRelPos(e);
    inkPointsRef.current.push({ x, y });
    if (isHighlighter) {
      // Stroking each segment of a translucent path again darkened where it overlapped
      clearInkCanvas();
      const [first, ...rest] = inkPointsRef.current;
      drawOnInkCanvas(first.x, first.y, true, currentStrokeWidth, strokeColor, currentOpacity);
      const ctx = inkCanvasRef.current?.getContext('2d');
      if (ctx) {
        for (const p of rest) ctx.lineTo(p.x, p.y);
        ctx.stroke();
      }
    } else {
      drawOnInkCanvas(x, y, false, currentStrokeWidth, strokeColor, currentOpacity);
    }
  };

  const onStrokeUp = () => {
    if (!inkDrawing || !overlayRef.current) return;
    setInkDrawing(false);
    clearInkCanvas();
    const rect = overlayRef.current.getBoundingClientRect();
    if (inkPointsRef.current.length > 1) {
      onAddInkStroke({
        id: `ink-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`,
        page: pageNum,
        points: inkPointsRef.current.map((p) => ({
          x: pxToPercent(p.x, rect.width),
          y: pxToPercent(p.y, rect.height),
        })),
        color: strokeColor,
        width: currentStrokeWidth,
        pageWidth: rect.width,
        opacity: currentOpacity,
        isHighlight: isHighlighter,
        createdAt: new Date().toISOString(),
      } as any);
    }
    inkPointsRef.current = [];
  };

  // ── Eraser ────────────────────────────────────────────────────────────────
  // While the eraser is down, the page shows `erasing`; the result is saved on release.
  const eraserRef = useRef<{ before: Erasable; after: Erasable; last: { x: number; y: number } } | null>(null);

  const sweepEraser = (to: { x: number; y: number }) => {
    const job = eraserRef.current;
    if (!job) return;
    job.after = erase(job.after, {
      from: job.last,
      to,
      radius: eraserRadius,
      mode: eraserMode,
      w: pageSize.w,
      h: pageSize.h,
      strokeWidth: (stroke) => strokeWidthOnPage(stroke, pageSize.w),
    });
    job.last = to;
    setErasing(job.after);
  };

  const onEraserDown = (e: PointerLike) => {
    const pos = getRelPos(e);
    const before = { inkStrokes: pageInkStrokes, highlights: pageHighlights, shapes: pageShapes };
    eraserRef.current = { before, after: before, last: pos };
    setEraserPos(pos);
    sweepEraser(pos);
  };

  const onEraserMove = (e: PointerLike) => {
    const pos = getRelPos(e);
    setEraserPos(pos);
    sweepEraser(pos);
  };

  const onEraserUp = () => {
    const job = eraserRef.current;
    eraserRef.current = null;
    setErasing(null);
    if (!job) return;
    // Untouched annotations are still the same objects
    const changes = <T extends { id: string }>(before: T[], after: T[]) => ({
      removed: before.filter((item) => !after.includes(item)),
      added: after.filter((item) => !before.includes(item)),
    });
    const ink = changes(job.before.inkStrokes, job.after.inkStrokes);
    ink.removed.forEach((s) => onDeleteInkStroke(s.id));
    ink.added.forEach((s) => onAddInkStroke(s));
    const shape = changes(job.before.shapes, job.after.shapes);
    shape.removed.forEach((s) => onDeleteShape(s.id));
    shape.added.forEach((s) => onAddShape(s));
    const highlight = changes(job.before.highlights, job.after.highlights);
    highlight.removed.forEach((h) => onDeleteHighlight(h.id));
    highlight.added.forEach((h) => {
      const layer = textLayerRef.current;
      // The list of highlights shows the text that is still marked
      const text = h.text && h.rects && layer && textReady ? textInRects(layer, h.rects) : '';
      onAddHighlight(text ? { ...h, text } : h);
    });
  };

  // The ring hides when the pointer leaves the page; a captured drag keeps going
  const onEraserLeave = () => {
    if (activePointer.current === null) setEraserPos(null);
  };

  // ── Shapes ────────────────────────────────────────────────────────────────
  const isLineShape = activeShape === 'line' || activeShape === 'arrow';

  /** Lines and arrows keep the direction they are drawn in; the others are boxes */
  const shapeFromDrag = ({ from, to }: ShapeDrag, w: number, h: number): ShapeAnnotation => {
    const start = isLineShape ? from : { x: Math.min(from.x, to.x), y: Math.min(from.y, to.y) };
    const size = isLineShape
      ? { w: to.x - from.x, h: to.y - from.y }
      : { w: Math.abs(to.x - from.x), h: Math.abs(to.y - from.y) };
    return {
      id: '__preview__',
      page: pageNum,
      kind: activeShape,
      x: (start.x / w) * 100,
      y: (start.y / h) * 100,
      width: (size.w / w) * 100,
      height: (size.h / h) * 100,
      ...(activeShape === 'arrow' && { directed: true }),
      color: annotColor,
      strokeWidth: 2,
      createdAt: '',
    };
  };

  const updateDrag = (next: ShapeDrag | null) => {
    dragRef.current = next;
    setDrag(next);
  };

  const onShapeDown = (e: PointerLike) => {
    const at = getRelPos(e);
    setIsDrawing(true);
    updateDrag({ from: at, to: at });
  };

  const onShapeMove = (e: PointerLike) => {
    if (dragRef.current) updateDrag({ from: dragRef.current.from, to: getRelPos(e) });
  };

  const onShapeUp = () => {
    const drawn = dragRef.current;
    if (!drawn || !overlayRef.current) return;
    setIsDrawing(false);
    updateDrag(null);
    const dx = Math.abs(drawn.to.x - drawn.from.x);
    const dy = Math.abs(drawn.to.y - drawn.from.y);
    // Skip accidental taps. A level or upright line has no height or width, so its length counts
    if (isLineShape ? Math.hypot(dx, dy) <= 5 : dx <= 5 || dy <= 5) return;
    const rect = overlayRef.current.getBoundingClientRect();
    onAddShape({
      ...shapeFromDrag(drawn, rect.width, rect.height),
      id: `shape-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`,
      createdAt: new Date().toISOString(),
    } as any);
  };

  const handlePointerAction = (
    e: PointerLike,
    phase: 'down' | 'move' | 'up'
  ) => {
    if (toolMode === 'view') return;
    if (phase === 'down') {
      if (toolMode === 'highlight' || toolMode === 'ink') onStrokeDown(e);
      else if (toolMode === 'eraser') onEraserDown(e);
      else if (toolMode === 'shape') onShapeDown(e);
    } else if (phase === 'move') {
      if (toolMode === 'highlight' || toolMode === 'ink') onStrokeMove(e);
      else if (toolMode === 'eraser') onEraserMove(e);
      else if (toolMode === 'shape') onShapeMove(e);
    } else if (phase === 'up') {
      if (toolMode === 'highlight' || toolMode === 'ink') onStrokeUp();
      else if (toolMode === 'eraser') onEraserUp();
      else if (toolMode === 'shape') onShapeUp();
    }
  };

  // Pointer events cover mouse, touch and pen. The pointer is captured while a stroke
  // or shape is drawn, so releasing it outside the page still ends the stroke; with
  // mouse events, the tool kept drawing after a release outside the page.
  const activePointer = useRef<number | null>(null);
  const isDragTool = toolMode === 'highlight' || toolMode === 'ink' || toolMode === 'eraser' || toolMode === 'shape';

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isDragTool || activePointer.current !== null) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (e.target !== e.currentTarget && (e.target as HTMLElement).closest('textarea, button, input')) return;
    activePointer.current = e.pointerId;
    e.currentTarget.setPointerCapture(e.pointerId);
    handlePointerAction(e, 'down');
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (toolMode === 'eraser' && activePointer.current === null) {
      setEraserPos(getRelPos(e)); // hover ring
      return;
    }
    if (activePointer.current !== e.pointerId) return;
    handlePointerAction(e, 'move');
  };

  const handlePointerEnd = (e: React.PointerEvent<HTMLDivElement>) => {
    if (activePointer.current !== e.pointerId) return;
    activePointer.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    handlePointerAction(e, 'up');
  };

  const placeTextOrNote = (
    e: PointerLike,
    mode: 'note' | 'textbox'
  ) => {
    const { x, y } = getRelPos(e);
    const rect = overlayRef.current!.getBoundingClientRect();
    const pos = {
      x: Math.min(80, Math.max(5, (x / rect.width) * 100)),
      y: Math.min(80, Math.max(5, (y / rect.height) * 100)),
    };
    if (mode === 'note') {
      setNotePopup(pos);
      setNoteText('');
    } else {
      setActiveTextBox({ ...pos, text: '' });
    }
  };

  const handleOverlayClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (toolMode === 'note' && !isDrawing) {
      placeTextOrNote(e, 'note');
    } else if (toolMode === 'textbox') {
      placeTextOrNote(e, 'textbox');
    } else {
      onSelectShapeId(null);
    }
  };

  const handleSaveNote = () => {
    if (!notePopup || !noteText.trim()) return;
    const now = new Date().toISOString();
    const id = `note-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
    onAddNote({
      id,
      page: pageNum,
      x: notePopup.x,
      y: notePopup.y,
      color: '#f59e0b',
      text: noteText.trim(),
      createdAt: now,
    } as any);
    setNotePopup(null);
    setNoteText('');
  };

  const handleSaveTextBox = () => {
    if (!activeTextBox || !activeTextBox.text.trim()) {
      setActiveTextBox(null);
      return;
    }
    const now = new Date().toISOString();
    const id = `tb-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
    onAddTextBox({
      id,
      page: pageNum,
      x: activeTextBox.x,
      y: activeTextBox.y,
      text: activeTextBox.text.trim(),
      color: annotColor,
      fontSize: 13,
      createdAt: now,
    } as any);
    setActiveTextBox(null);
  };

  const renderSvgShape = (
    shape: ShapeAnnotation,
    svgW: number,
    svgH: number,
    interactive = false
  ) => {
    const px = (shape.x / 100) * svgW;
    const py = (shape.y / 100) * svgH;
    const pw = (shape.width / 100) * svgW;
    const ph = (shape.height / 100) * svgH;
    const isSelected = selectedShapeId === shape.id;

    const strokeColor = isSelected ? '#f59e0b' : shape.color;
    const strokeW = isSelected ? shape.strokeWidth + 1.5 : shape.strokeWidth;

    const common: React.SVGAttributes<SVGElement> = {
      fill: 'none',
      stroke: strokeColor,
      strokeWidth: strokeW,
      style: interactive ? { cursor: 'pointer', pointerEvents: 'all' } : {},
      onClick: interactive
        ? (e: React.MouseEvent) => {
            e.stopPropagation();
            onSelectShapeId(shape.id === selectedShapeId ? null : shape.id);
          }
        : undefined,
    };

    switch (shape.kind) {
      case 'rect':
        return <rect key={shape.id} x={px} y={py} width={pw} height={ph} {...common} rx={3} />;
      case 'circle':
        return (
          <ellipse
            key={shape.id}
            cx={px + pw / 2}
            cy={py + ph / 2}
            rx={pw / 2}
            ry={ph / 2}
            {...common}
          />
        );
      case 'line': {
        const [from, to] = shapeEnds(shape, svgW, svgH);
        return <line key={shape.id} x1={from.x} y1={from.y} x2={to.x} y2={to.y} {...common} />;
      }
      case 'arrow': {
        const [from, to] = shapeEnds(shape, svgW, svgH);
        const markerId = `arrow-${shape.id}`;
        return (
          <g key={shape.id}>
            <defs>
              <marker id={markerId} markerWidth="8" markerHeight="8" refX="6" refY="3" orient="auto">
                <path d="M0,0 L0,6 L8,3 z" fill={strokeColor} />
              </marker>
            </defs>
            <line
              x1={from.x}
              y1={from.y}
              x2={to.x}
              y2={to.y}
              stroke={strokeColor}
              strokeWidth={strokeW}
              markerEnd={`url(#${markerId})`}
              style={common.style}
              onClick={common.onClick as any}
            />
          </g>
        );
      }
    }
  };

  const inkSvgPath = (stroke: InkStroke, svgW: number, svgH: number) => {
    if (stroke.points.length < 2) return null;
    const d = stroke.points
      .map((p, i) => {
        const x = (p.x / 100) * svgW;
        const y = (p.y / 100) * svgH;
        return i === 0 ? `M${x},${y}` : `L${x},${y}`;
      })
      .join(' ');
    return (
      <path
        key={stroke.id}
        d={d}
        fill="none"
        stroke={stroke.color}
        strokeWidth={strokeWidthOnPage(stroke, svgW)}
        strokeLinecap="round"
        strokeLinejoin="round"
        opacity={stroke.opacity ?? 1}
      />
    );
  };

  const previewShape = () => {
    if (!drag || !pageSize.w || toolMode !== 'shape') return null;
    return renderSvgShape(shapeFromDrag(drag, pageSize.w, pageSize.h), pageSize.w, pageSize.h, false);
  };

  const selectedShape = selectedShapeId
    ? pageShapes.find((s) => s.id === selectedShapeId)
    : null;

  const cursorStyle: React.CSSProperties =
    toolMode === 'eraser'
      ? { cursor: 'none' }
      : toolMode === 'view'
      ? { cursor: 'default' }
      : toolMode === 'note'
      ? { cursor: 'cell' }
      : toolMode === 'textbox'
      ? { cursor: 'text' }
      : { cursor: 'crosshair' };

  // In view mode the overlay is invisible to pointer events so the text layer
  // underneath can receive mouse/touch for native text selection.
  const overlayPointerEvents: React.CSSProperties =
    toolMode === 'view' ? { pointerEvents: 'none' } : { pointerEvents: 'auto' };

  // ── Highlight from text selection ─────────────────────────────────────────
  const handleSelectionHighlight = () => {
    if (!selectionBar) return;
    // One highlight per page, each with its own lines and text
    for (const { page, rects, text } of selectionBar.pages) {
      const x = Math.min(...rects.map((r) => r.x));
      const y = Math.min(...rects.map((r) => r.y));
      onAddHighlight({
        id: `hl-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`,
        page,
        x,
        y,
        width: Math.max(...rects.map((r) => r.x + r.width)) - x,
        height: Math.max(...rects.map((r) => r.y + r.height)) - y,
        color: withAlpha(hlColor, 0.4),
        text,
        createdAt: new Date().toISOString(),
        rects,
      } as any);
    }
    window.getSelection()?.removeAllRanges();
    setSelectionBar(null);
  };

  const handleSelectionCopy = () => {
    if (!selectionBar) return;
    void copyText(selectionBar.text);
    window.getSelection()?.removeAllRanges();
    setSelectionBar(null);
  };

  const handleSelectionNote = () => {
    if (!selectionBar) return;
    // The pin goes in front of the first selected line
    const { x, y, height } = selectionBar.rects[0];
    setNotePopup({ x: Math.max(2, x - (16 / pageSize.w) * 100), y: y + height / 2 });
    setNoteText(selectionBar.text);
    window.getSelection()?.removeAllRanges();
    setSelectionBar(null);
  };

  return (
    <div
      ref={pageContainerRef}
      data-page-number={pageNum}
      className={`pdf-page-container flex flex-col relative ${PAGE_GAP_CLASS}`}
    >
      {/* No border: a border made the box 2px larger than the canvas and overlays inside it.
          mx-auto centers the page when it fits; when zoomed wider than the viewport the
          margins collapse to 0 so the left edge stays reachable by scrolling (items-center
          would push the overflow past the scroll origin, where it can't be reached). */}
      <div
        className="pdf-paper relative mx-auto bg-white overflow-hidden"
        style={{
          width: pageSize.w > 0 ? pageSize.w : '100%',
          height: pageSize.h > 0 ? pageSize.h : 900,
        }}
        aria-label={`Page ${pageNum}`}
      >
        {/* Blank paper until the first picture is ready */}
        {!rendered && <div className={`absolute inset-0 ${darkMode ? 'bg-stone-800' : 'bg-white'}`} />}

        {/* 1 ── PDF Page Canvas */}
        <canvas
          ref={canvasRef}
          style={{
            filter: darkMode ? 'invert(0.92) hue-rotate(180deg) brightness(1.05) contrast(0.95)' : 'none',
            display: 'block',
            width: pageSize.w > 0 ? pageSize.w : 'auto',
            height: pageSize.h > 0 ? pageSize.h : 'auto',
          }}
        />

        {/* 1b ── Text Layer — transparent, selectable spans from PDF.js TextLayer */}
        {/* z-index: 5 (defined in .textLayer CSS), above canvas (0), below SVG (10) */}
        <div
          ref={textLayerRef}
          className="textLayer selection:text-transparent"
        />

        {/* 1c ── Find-bar matches, under the text layer so text stays selectable */}
        {marks.length > 0 && (
          <div className="absolute inset-0 z-[4] pointer-events-none">
            {marks.map((m, i) => (
              <div
                key={i}
                data-active-mark={m.active || undefined}
                className={`pdf-search-mark ${m.active ? 'is-active' : ''}`}
                style={{ left: `${m.x}%`, top: `${m.y}%`, width: `${m.w}%`, height: `${m.h}%` }}
              />
            ))}
          </div>
        )}

        {/* 1d ── Links inside the document; only in view mode, so drawing tools reach the page */}
        {toolMode === 'view' &&
          links.map((l, i) => (
            <a
              key={i}
              className="pdf-link absolute z-[6]"
              style={{ left: `${l.x}%`, top: `${l.y}%`, width: `${l.w}%`, height: `${l.h}%` }}
              href={l.url || '#'}
              target={l.url ? '_blank' : undefined}
              rel={l.url ? 'noopener noreferrer' : undefined}
              title={l.url || undefined}
              onClick={(e) => {
                if (l.url) return;
                e.preventDefault();
                onNavigateDest(l.dest);
              }}
            />
          ))}

        {/* Selection Action Bar */}
        {selectionBar && toolMode === 'view' && (
          <div
            ref={selectionBarRef}
            className="text-selection-bar"
            role="toolbar"
            aria-label="Selected text"
            onMouseDown={(e) => {
              e.preventDefault();
              e.stopPropagation();
            }}
            onTouchStart={(e) => {
              e.stopPropagation();
            }}
          >
            {(
              [
                ['Highlight', <span key="s" className="selbar-swatch" style={{ backgroundColor: hlColor }} />, handleSelectionHighlight],
                ['Copy', <Copy key="c" size={14} />, handleSelectionCopy],
                ['Add note', <MessageSquare key="n" size={14} />, handleSelectionNote],
              ] as const
            ).map(([label, icon, action]) => (
              <button
                key={label}
                title={label}
                onPointerDown={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                }}
                onClick={action}
              >
                {icon}
                <span>{label}</span>
              </button>
            ))}
          </div>
        )}

        {/* 2 ── SVG Annotation Layer */}
        {pageSize.w > 0 && (
          <svg
            ref={svgRef}
            className="absolute inset-0 z-10"
            width={pageSize.w}
            height={pageSize.h}
            viewBox={`0 0 ${pageSize.w} ${pageSize.h}`}
            style={{ overflow: 'visible', pointerEvents: 'none' }}
          >
            {/* Legacy rect highlights */}
            {(erasing?.highlights ?? pageHighlights).map((h) => {
              if (h.rects && h.rects.length > 0) {
                return (
                  <g
                    key={h.id}
                    style={{
                      pointerEvents: toolMode === 'eraser' ? 'all' : 'none',
                      cursor: toolMode === 'eraser' ? 'pointer' : 'default',
                    }}
                    onDoubleClick={() => {
                      if (window.confirm('Delete highlight?')) onDeleteHighlight(h.id);
                    }}
                  >
                    {h.rects.map((r, i) => (
                      <rect
                        key={`${h.id}-${i}`}
                        x={`${r.x}%`}
                        y={`${r.y}%`}
                        width={`${r.width}%`}
                        height={`${r.height}%`}
                        fill={h.color}
                      />
                    ))}
                  </g>
                );
              }
              return (
                <rect
                  key={h.id}
                  x={`${h.x}%`}
                  y={`${h.y}%`}
                  width={`${h.width}%`}
                  height={`${h.height}%`}
                  fill={h.color}
                  style={{
                    pointerEvents: toolMode === 'eraser' ? 'all' : 'none',
                    cursor: toolMode === 'eraser' ? 'pointer' : 'default',
                  }}
                  onDoubleClick={() => {
                    if (window.confirm('Delete highlight?')) onDeleteHighlight(h.id);
                  }}
                />
              );
            })}

            {/* Ink strokes + freehand highlights */}
            {(erasing?.inkStrokes ?? pageInkStrokes).map((s) => inkSvgPath(s, pageSize.w, pageSize.h))}

            {/* Shapes */}
            {(erasing?.shapes ?? pageShapes).map((s) =>
              renderSvgShape(s, pageSize.w, pageSize.h, toolMode === 'view')
            )}

            {/* Live shape preview while dragging */}
            {previewShape()}
          </svg>
        )}

        {/* 3 ── Live Ink / Highlight temporary canvas */}
        <canvas
          ref={inkCanvasRef}
          className="absolute inset-0 z-20 pointer-events-none"
          style={{ display: (toolMode === 'ink' || toolMode === 'highlight') ? 'block' : 'none' }}
        />

        {/* 4 ── Interactive Overlay */}
        {/* pointer-events: none in view mode — lets the text layer receive events for selection */}
        <div
          ref={overlayRef}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerEnd}
          onPointerCancel={handlePointerEnd}
          onPointerLeave={toolMode === 'eraser' ? onEraserLeave : undefined}
          onClick={handleOverlayClick}
          className={`absolute inset-0 z-30 ${toolMode !== 'view' ? 'touch-drawing-surface select-none' : ''}`}
          style={{ ...cursorStyle, ...overlayPointerEvents }}
        >
          {/* Eraser cursor ring */}
          {toolMode === 'eraser' && eraserPos && (
            <div
              className="pointer-events-none absolute rounded-full border-2 border-red-400 bg-red-400/10"
              style={{
                width: eraserRadius * 2,
                height: eraserRadius * 2,
                left: eraserPos.x - eraserRadius,
                top: eraserPos.y - eraserRadius,
                transition: 'left 0ms, top 0ms',
              }}
            />
          )}

          {/* Selected shape delete bar */}
          {selectedShape && pageSize.w > 0 && (
            <div
              className="absolute z-50 flex items-center gap-1.5 pointer-events-auto"
              style={{
                left: `${Math.min(selectedShape.x, selectedShape.x + selectedShape.width)}%`,
                top: `calc(${Math.min(selectedShape.y, selectedShape.y + selectedShape.height)}% - 28px)`,
              }}
              onClick={(e) => e.stopPropagation()}
            >
              <div
                className={`flex items-center gap-1 px-2 py-1 rounded-lg shadow-lg border text-xs font-medium ${
                  darkMode ? 'bg-zinc-800 border-zinc-700 text-zinc-200' : 'bg-white border-zinc-200 text-zinc-700'
                }`}
              >
                <span className="text-zinc-500 text-[10px] capitalize">{selectedShape.kind}</span>
                <button
                  onClick={() => {
                    onDeleteShape(selectedShape.id);
                    onSelectShapeId(null);
                  }}
                  className="flex items-center gap-0.5 text-red-500 hover:text-red-600 ml-1 font-semibold"
                  title="Delete shape"
                >
                  <Trash2 size={11} />
                  <span>Delete</span>
                </button>
                <button
                  onClick={() => onSelectShapeId(null)}
                  className="text-zinc-400 hover:text-zinc-600 ml-0.5"
                >
                  <X size={10} />
                </button>
              </div>
            </div>
          )}

          {/* Sticky Notes */}
          {pageNotes.map((note) => (
            <div
              key={note.id}
              onClick={(e) => {
                e.stopPropagation();
                onSelectNote(note);
              }}
              className="absolute z-40 p-1.5 rounded-full bg-brand hover:bg-brand-hover border-2 border-white text-white shadow-md cursor-pointer transition-transform hover:scale-110 pointer-events-auto"
              style={{ left: `${note.x}%`, top: `${note.y}%`, transform: 'translate(-50%,-50%)', pointerEvents: 'auto' }}
              title="Click to view note"
            >
              <MessageSquare size={12} className="fill-current" />
            </div>
          ))}

          {/* Text Boxes */}
          {pageTextBoxes.map((tb) => (
            <div
              key={tb.id}
              className="absolute z-40 group pointer-events-auto"
              style={{ left: `${tb.x}%`, top: `${tb.y}%`, pointerEvents: 'auto' }}
            >
              <div
                className="px-1.5 py-0.5 rounded border text-xs whitespace-pre-wrap max-w-50 shadow-sm"
                style={{
                  color: tb.color,
                  fontSize: tb.fontSize,
                  borderColor: tb.color + '55',
                  backgroundColor: tb.color + '12',
                }}
              >
                {tb.text}
              </div>
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  onDeleteTextBox(tb.id);
                }}
                className="absolute -top-2 -right-2 p-0.5 bg-red-500 text-white rounded-full opacity-90 hover:opacity-100 transition-opacity cursor-pointer shadow-xs"
                title="Delete text box"
              >
                <X size={8} />
              </button>
            </div>
          ))}

          {/* Note placement popup */}
          {notePopup && (
            <div
              onClick={(e) => e.stopPropagation()}
              onMouseDown={(e) => e.stopPropagation()}
              className="absolute z-50 p-4 w-64 rounded-xl shadow-2xl border border-(--color-outline-variant) bg-(--color-surface) text-(--color-on-surface) pointer-events-auto"
              style={{
                // 16rem wide and about 11rem high: kept whole inside the page, on phones too
                left: `max(8px, min(${notePopup.x}%, calc(100% - 16.5rem)))`,
                top: `max(8px, min(${notePopup.y}%, calc(100% - 11.5rem)))`,
                pointerEvents: 'auto',
              }}
            >
              <div className="flex items-center justify-between mb-2">
                <span className="text-[11px] font-semibold text-zinc-500">Add Sticky Note</span>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setNotePopup(null);
                    setNoteText('');
                  }}
                  className="p-1 rounded hover:bg-(--color-surface-container-high) text-zinc-400 cursor-pointer"
                >
                  <X size={12} />
                </button>
              </div>
              <textarea
                rows={3}
                placeholder="Type your note…"
                value={noteText}
                onChange={(e) => setNoteText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                    e.preventDefault();
                    handleSaveNote();
                  } else if (e.key === 'Escape') {
                    e.preventDefault();
                    setNotePopup(null);
                    setNoteText('');
                  }
                }}
                className="input-field w-full text-xs p-2 resize-none"
                autoFocus
              />
              <div className="flex justify-end gap-1.5 mt-2">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setNotePopup(null);
                    setNoteText('');
                  }}
                  className="btn-secondary h-7! px-2.5! py-0! text-[11px]! cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    handleSaveNote();
                  }}
                  disabled={!noteText.trim()}
                  className="btn-primary h-7! px-2.5! py-0! text-[11px]! cursor-pointer"
                >
                  Save
                </button>
              </div>
            </div>
          )}

          {/* Text Box placement popup */}
          {activeTextBox && (
            <div
              onClick={(e) => e.stopPropagation()}
              onMouseDown={(e) => e.stopPropagation()}
              className="absolute z-50 pointer-events-auto"
              style={{
                left: `${activeTextBox.x}%`,
                top: `${activeTextBox.y}%`,
                pointerEvents: 'auto',
              }}
            >
              <textarea
                rows={2}
                autoFocus
                placeholder="Type text…"
                value={activeTextBox.text}
                onChange={(e) => setActiveTextBox({ ...activeTextBox, text: e.target.value })}
                onBlur={handleSaveTextBox}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') setActiveTextBox(null);
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    handleSaveTextBox();
                  }
                }}
                className="text-xs px-2 py-1 rounded border min-w-30 outline-none resize-none shadow-md"
                style={{
                  color: annotColor,
                  borderColor: annotColor + '88',
                  backgroundColor: 'var(--color-surface)',
                }}
              />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

// ── React.memo: prevents re-render unless props that actually affect rendering change.
// Annotation callbacks and color/tool state changes won't cause canvas re-renders.
export default React.memo(PDFPageItemInner);
