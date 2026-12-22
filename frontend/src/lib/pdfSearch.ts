// Text search across a pdf.js document, and the mapping from a match back to the
// spans of a page's TextLayer so the match can be drawn on the page.
//
// pdf.js TextLayer appends one <span role="presentation"> per text item whose `str`
// is not empty, in item order. A page's searchable text is those strings joined, with
// a space where an item ends a line. `spanStarts[i]` is where the i-th span's text
// starts in that string, so a match [start, end) maps to spans and offsets within them.

export interface PageText {
  /** Lower-cased page text, the same length as the original */
  text: string;
  /** Offset in `text` of the text of each non-empty span, in DOM order */
  spanStarts: number[];
  /** Length of each non-empty span's text */
  spanLengths: number[];
}

export interface SearchHit {
  page: number;
  start: number;
  end: number;
}

const textCache = new WeakMap<object, Map<number, Promise<PageText>>>();

function lower(s: string): string {
  const l = s.toLowerCase();
  // A few characters change length when lower-cased; offsets must not move
  return l.length === s.length ? l : s;
}

export function getPageText(pdf: any, pageNum: number): Promise<PageText> {
  let cache = textCache.get(pdf);
  if (!cache) textCache.set(pdf, (cache = new Map()));
  let pending = cache.get(pageNum);
  if (!pending) {
    pending = pdf.getPage(pageNum).then(async (page: any) => {
      const content = await page.getTextContent();
      let text = '';
      const spanStarts: number[] = [];
      const spanLengths: number[] = [];
      for (const item of content.items as any[]) {
        if (item.str === undefined) continue; // marked-content markers
        if (item.str !== '') {
          spanStarts.push(text.length);
          spanLengths.push(item.str.length);
          text += lower(item.str);
        }
        if (item.hasEOL && !text.endsWith(' ')) text += ' ';
      }
      return { text, spanStarts, spanLengths };
    });
    // A failed page is retried on the next search
    pending!.catch(() => cache!.delete(pageNum));
    cache.set(pageNum, pending!);
  }
  return pending!;
}

/**
 * Finds every match of `query` in the document, page by page. `onProgress` receives
 * the hits so far after each page. Stops early when `signal` is aborted.
 */
export async function searchDocument(
  pdf: any,
  query: string,
  signal: AbortSignal,
  onProgress: (hits: SearchHit[], pagesDone: number) => void,
): Promise<SearchHit[]> {
  const needle = lower(query.trim().replace(/\s+/g, ' '));
  const hits: SearchHit[] = [];
  if (!needle) return hits;
  let lastReport = 0;
  for (let p = 1; p <= pdf.numPages; p++) {
    if (signal.aborted) return hits;
    let page: PageText;
    try {
      page = await getPageText(pdf, p);
    } catch {
      continue;
    }
    // Any whitespace character matches the spaces of the query
    const hay = page.text.replace(/\s/g, ' ');
    let from = 0;
    for (;;) {
      const at = hay.indexOf(needle, from);
      if (at < 0) break;
      hits.push({ page: p, start: at, end: at + needle.length });
      from = at + needle.length;
    }
    // Report about every 100 ms, so the count grows without re-rendering per page
    const now = performance.now();
    if (now - lastReport > 100 || p === pdf.numPages) {
      lastReport = now;
      if (!signal.aborted) onProgress([...hits], p);
    }
  }
  return hits;
}

/**
 * Rectangles of a match on a rendered text layer, as percentages of the layer box.
 * Returns [] when the layer does not hold the expected spans.
 */
export function matchRects(
  layer: HTMLElement,
  pageText: PageText,
  hit: { start: number; end: number },
): { x: number; y: number; w: number; h: number }[] {
  const spans = layer.querySelectorAll<HTMLSpanElement>('span[role="presentation"]');
  if (spans.length !== pageText.spanStarts.length) return [];
  const box = layer.getBoundingClientRect();
  if (!box.width || !box.height) return [];
  const rects: { x: number; y: number; w: number; h: number }[] = [];
  for (let i = 0; i < spans.length; i++) {
    const s = pageText.spanStarts[i];
    const e = s + pageText.spanLengths[i];
    if (e <= hit.start) continue;
    if (s >= hit.end) break;
    const node = spans[i].firstChild;
    if (!node || node.nodeType !== Node.TEXT_NODE) continue;
    const len = (node as Text).length;
    const range = document.createRange();
    range.setStart(node, Math.min(len, Math.max(0, hit.start - s)));
    range.setEnd(node, Math.min(len, Math.max(0, hit.end - s)));
    for (const r of Array.from(range.getClientRects())) {
      if (!r.width || !r.height) continue;
      rects.push({
        x: ((r.left - box.left) / box.width) * 100,
        y: ((r.top - box.top) / box.height) * 100,
        w: (r.width / box.width) * 100,
        h: (r.height / box.height) * 100,
      });
    }
  }
  return rects;
}

/** Resolves a PDF destination (named or explicit) to a 1-based page number. */
export async function resolveDestPage(pdf: any, dest: any): Promise<number | null> {
  try {
    const explicit = typeof dest === 'string' ? await pdf.getDestination(dest) : dest;
    if (!Array.isArray(explicit) || explicit.length === 0) return null;
    const target = explicit[0];
    const index = typeof target === 'number' ? target : await pdf.getPageIndex(target);
    return index + 1;
  } catch {
    return null;
  }
}
