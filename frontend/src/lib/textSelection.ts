// Text selection on the pdf.js TextLayer: which rectangles it covers, as percentages of
// the page, and a guard that keeps it from jumping while the mouse is between lines.

export interface PercentRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PageSelection {
  page: number;
  /** One rectangle per line (per column), top to bottom, in percent of the page */
  rects: PercentRect[];
  text: string;
}

/**
 * Joins the pieces of each text line into one rectangle and removes what overlaps, so a
 * translucent highlight has the same colour everywhere. `aspect` is page width / height:
 * percentages of the two axes are not comparable without it. Pieces join across gaps of up
 * to `maxGap` line heights.
 */
export function mergeLineRects(rects: PercentRect[], aspect: number, maxGap = 1): PercentRect[] {
  interface Box { l: number; t: number; r: number; b: number }
  const boxes: Box[] = rects
    // Empty boxes come from the <br>s that pdf.js puts at the top left of the page
    .filter((r) => r.width > 0 && r.height > 0)
    .map((r) => ({ l: r.x * aspect, t: r.y, r: (r.x + r.width) * aspect, b: r.y + r.height }))
    .sort((a, b) => a.t - b.t || a.l - b.l);

  const height = (b: Box) => b.b - b.t;
  const sameLine = (a: Box, b: Box) => {
    const small = Math.min(height(a), height(b));
    // Much taller text (a drop cap) must not pull the lines beside it into one
    if (Math.max(height(a), height(b)) > 2.2 * small) return false;
    return Math.min(a.b, b.b) - Math.max(a.t, b.t) >= 0.6 * small;
  };

  const lines: Box[][] = [];
  for (const box of boxes) {
    const line = lines.find((l) => sameLine(l[0], box));
    if (line) line.push(box);
    else lines.push([box]);
  }

  const merged: Box[] = [];
  for (const line of lines) {
    line.sort((a, b) => a.l - b.l);
    let current: Box | null = null;
    for (const box of line) {
      // A gap wider than the line is high separates columns or table cells
      if (current && box.l - current.r <= maxGap * Math.max(height(current), height(box))) {
        current.t = Math.min(current.t, box.t);
        current.r = Math.max(current.r, box.r);
        current.b = Math.max(current.b, box.b);
      } else {
        merged.push((current = { ...box }));
      }
    }
  }
  merged.sort((a, b) => a.t - b.t || a.l - b.l);

  // Text boxes are a little taller than the line spacing: let neighbours meet halfway
  for (let i = 0; i < merged.length; i++) {
    for (let j = i + 1; j < merged.length; j++) {
      const a = merged[i];
      const b = merged[j];
      const overlap = a.b - b.t;
      if (overlap <= 0) break;
      if (Math.min(a.r, b.r) <= Math.max(a.l, b.l)) continue;
      if (overlap < 0.5 * Math.min(height(a), height(b))) a.b = b.t = b.t + overlap / 2;
    }
  }

  return merged.map((m) => ({ x: m.l / aspect, y: m.t, width: (m.r - m.l) / aspect, height: m.b - m.t }));
}

/** The part of `range` inside one page's text layer, or null if it covers no text there. */
function readPage(range: Range, layer: HTMLElement): PageSelection | null {
  const paper = layer.parentElement;
  const page = Number(layer.closest<HTMLElement>('[data-page-number]')?.dataset.pageNumber);
  const box = paper?.getBoundingClientRect();
  if (!page || !box?.width || !box.height) return null;

  const rects: PercentRect[] = [];
  let text = '';
  // Only text nodes are measured. range.getClientRects() on the whole selection also
  // returns the <br>s, which pdf.js leaves at the top of the page, and every span twice.
  const walker = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.nodeName !== 'BR' && node.nodeType !== Node.TEXT_NODE) continue;
    if (!range.intersectsNode(node)) continue;
    if (node.nodeName === 'BR') {
      text += '\n';
      continue;
    }
    const part = document.createRange();
    part.selectNodeContents(node);
    if (node === range.startContainer) part.setStart(node, range.startOffset);
    if (node === range.endContainer) part.setEnd(node, range.endOffset);
    const partText = part.toString();
    text += partText;
    if (!partText.trim()) continue;
    for (const r of Array.from(part.getClientRects())) {
      const left = Math.max(r.left, box.left);
      const top = Math.max(r.top, box.top);
      const right = Math.min(r.right, box.right);
      const bottom = Math.min(r.bottom, box.bottom);
      if (right <= left || bottom <= top) continue;
      rects.push({
        x: ((left - box.left) / box.width) * 100,
        y: ((top - box.top) / box.height) * 100,
        width: ((right - left) / box.width) * 100,
        height: ((bottom - top) / box.height) * 100,
      });
    }
  }
  if (rects.length === 0) return null;
  return { page, rects: mergeLineRects(rects, box.width / box.height), text: text.trim() };
}

/** The text of a layer under these rectangles, for a highlight that was partly erased */
export function textInRects(layer: HTMLElement, rects: PercentRect[]): string {
  const box = layer.parentElement!.getBoundingClientRect();
  const areas = rects.map((r) => ({
    left: box.left + (r.x / 100) * box.width,
    top: box.top + (r.y / 100) * box.height,
    right: box.left + ((r.x + r.width) / 100) * box.width,
    bottom: box.top + ((r.y + r.height) / 100) * box.height,
  }));
  const range = document.createRange();
  let text = '';
  const walker = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    range.selectNodeContents(node);
    const all = range.getBoundingClientRect();
    if (!areas.some((a) => all.left < a.right && all.right > a.left && all.top < a.bottom && all.bottom > a.top)) continue;
    let part = '';
    for (let i = 0; i < (node as Text).length; i++) {
      range.setStart(node, i);
      range.setEnd(node, i + 1);
      const r = range.getBoundingClientRect();
      const x = (r.left + r.right) / 2;
      const y = (r.top + r.bottom) / 2;
      const isInside = areas.some((a) => x >= a.left && x <= a.right && y >= a.top && y <= a.bottom);
      // A skipped stretch leaves one space
      part += isInside ? (node as Text).data[i] : ' ';
    }
    text += part + ' ';
  }
  return text.replace(/\s+/g, ' ').trim();
}

/**
 * The current selection, page by page, if it starts or ends in the document that holds
 * `layer`. `owner` is the page the selection was finished on.
 */
export function readSelection(layer: HTMLElement): { pages: PageSelection[]; owner: number; text: string } | null {
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed || sel.rangeCount === 0) return null;
  const range = sel.getRangeAt(0);
  // Checked first, since every mounted page asks and most are not part of the selection
  if (!range.intersectsNode(layer)) return null;
  const text = sel.toString();
  if (!text.trim()) return null;

  const root = layer.closest('[data-pdf-scroll]');
  const layerOf = (node: Node | null) =>
    (node instanceof Element ? node : node?.parentElement)?.closest<HTMLElement>('.textLayer') ?? null;
  const focusLayer = layerOf(sel.focusNode);
  const anchorLayer = layerOf(sel.anchorNode);
  if (!root || !(root.contains(focusLayer) || root.contains(anchorLayer))) return null;

  const pages: PageSelection[] = [];
  let owner = 0;
  for (const el of Array.from(root.querySelectorAll<HTMLElement>('.textLayer'))) {
    // Neighbours prepared by the single-page view are in the DOM but not on screen
    if (!range.intersectsNode(el) || el.closest('[aria-hidden="true"]')) continue;
    const page = readPage(range, el);
    if (!page) continue;
    pages.push(page);
    if (el === focusLayer) owner = page.page;
  }
  if (pages.length === 0) return null;
  return { pages, owner: owner || pages[pages.length - 1].page, text };
}

// ── Selection guard ─────────────────────────────────────────────────────────
// The spans are absolutely positioned, so with the mouse between two lines or in a margin
// the browser picks a far-away node and selects most of the page. As in pdf.js's own
// TextLayerBuilder (not part of the bare TextLayer), an empty block right behind the last
// selected span covers the page during a selection and catches the mouse there.
const guards = new Map<HTMLElement, HTMLElement>();
let stopListening: (() => void) | null = null;

function resetGuard(layer: HTMLElement, end: HTMLElement) {
  if (layer.lastChild !== end) layer.append(end);
  layer.classList.remove('selecting');
}

function startListening(): () => void {
  let pointerDown = false;
  let usesMouse = false;
  let previous: Range | null = null;
  const resetAll = () => guards.forEach((end, layer) => resetGuard(layer, end));

  const onDown = (e: PointerEvent) => {
    pointerDown = true;
    usesMouse = e.pointerType === 'mouse';
  };
  const onUp = () => {
    pointerDown = false;
    resetAll();
  };
  const onKeyUp = () => {
    if (!pointerDown) resetAll();
  };
  const onChange = () => {
    const sel = document.getSelection();
    // The event also arrives after the mouse is released, when the guard must stay off: it
    // covers the links. Touch selection handles send no pointer events, so there it is on
    // for as long as text is selected.
    if (!sel || sel.rangeCount === 0 || (!pointerDown && (usesMouse || sel.isCollapsed))) {
      resetAll();
      return;
    }
    const range = sel.getRangeAt(0);
    guards.forEach((end, layer) => {
      if (range.intersectsNode(layer)) layer.classList.add('selecting');
      else resetGuard(layer, end);
    });

    // Put the block next to the end of the selection that is being moved
    const movesStart =
      previous !== null &&
      (range.compareBoundaryPoints(Range.END_TO_END, previous) === 0 ||
        range.compareBoundaryPoints(Range.START_TO_END, previous) === 0);
    previous = range.cloneRange();
    let node: Node | null = movesStart ? range.startContainer : range.endContainer;
    if (node.nodeType === Node.TEXT_NODE) node = node.parentNode;
    if (!movesStart && range.endOffset === 0) {
      // Nothing of this node is selected yet: the selection ends in the one before it
      do {
        while (node && !node.previousSibling) node = node.parentNode;
        node = node?.previousSibling ?? null;
      } while (node && !node.childNodes.length);
    }
    const parent = node?.parentElement;
    const layer = parent?.closest<HTMLElement>('.textLayer');
    const end = layer && guards.get(layer);
    if (parent && end && node !== end) parent.insertBefore(end, movesStart ? node : node!.nextSibling);
  };

  document.addEventListener('pointerdown', onDown);
  document.addEventListener('pointerup', onUp);
  window.addEventListener('blur', onUp);
  document.addEventListener('keyup', onKeyUp);
  document.addEventListener('selectionchange', onChange);
  return () => {
    document.removeEventListener('pointerdown', onDown);
    document.removeEventListener('pointerup', onUp);
    window.removeEventListener('blur', onUp);
    document.removeEventListener('keyup', onKeyUp);
    document.removeEventListener('selectionchange', onChange);
  };
}

/** Guards a rendered text layer; returns a function that removes the guard. */
export function guardSelection(layer: HTMLElement): () => void {
  const end = document.createElement('div');
  end.className = 'endOfContent';
  layer.append(end);
  guards.set(layer, end);
  stopListening ??= startListening();
  const onMouseDown = () => layer.classList.add('selecting');
  layer.addEventListener('mousedown', onMouseDown);
  return () => {
    layer.removeEventListener('mousedown', onMouseDown);
    layer.classList.remove('selecting');
    end.remove();
    guards.delete(layer);
    if (guards.size === 0) {
      stopListening?.();
      stopListening = null;
    }
  };
}

/** Copies text; also works on plain-http addresses, where `navigator.clipboard` is missing. */
export async function copyText(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const area = document.createElement('textarea');
    area.value = text;
    area.style.position = 'fixed'; // focusing it must not scroll the page
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    try {
      document.execCommand('copy');
    } catch {
      /* nothing else to try */
    }
    area.remove();
  }
}
