// What the eraser does to the annotations of one page. Pure geometry: positions are in
// pixels on a page of `w` × `h`, annotations keep their percentages.

import { Highlight, InkStroke, ShapeAnnotation } from '../types';

/** `stroke` removes everything it touches as a whole, `partial` only the part under it */
export type EraserMode = 'stroke' | 'partial';

export const ERASER_RADIUS: Record<EraserMode, number> = { stroke: 20, partial: 10 };

export interface Erasable {
  inkStrokes: InkStroke[];
  highlights: Highlight[];
  shapes: ShapeAnnotation[];
}

interface Point { x: number; y: number }

/** One movement of the eraser */
interface Sweep {
  from: Point;
  to: Point;
  radius: number;
  mode: EraserMode;
  w: number;
  h: number;
  /** Width of a stroke on this page, in pixels */
  strokeWidth: (stroke: InkStroke) => number;
}

const newId = (prefix: string) => `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
const lerp = (a: Point, b: Point, t: number): Point => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });

function distanceToSegment(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lengthSq = dx * dx + dy * dy;
  const t = lengthSq ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lengthSq)) : 0;
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
}

/** The part of segment a–b closer than `radius` to the sweep, as positions 0–1, or null */
function touchedPart(a: Point, b: Point, { from, to }: Sweep, radius: number): [number, number] | null {
  if (
    Math.max(a.x, b.x) < Math.min(from.x, to.x) - radius || Math.min(a.x, b.x) > Math.max(from.x, to.x) + radius ||
    Math.max(a.y, b.y) < Math.min(from.y, to.y) - radius || Math.min(a.y, b.y) > Math.max(from.y, to.y) + radius
  ) return null;
  // The distance along a–b falls and then rises: find its lowest point, then both crossings
  const distance = (t: number) => distanceToSegment(lerp(a, b, t), from, to);
  let low = 0;
  let high = 1;
  for (let i = 0; i < 30; i++) {
    const third = (high - low) / 3;
    if (distance(low + third) < distance(high - third)) high -= third;
    else low += third;
  }
  const nearest = [0, (low + high) / 2, 1].reduce((x, y) => (distance(y) < distance(x) ? y : x));
  if (distance(nearest) >= radius) return null;
  const crossing = (outside: number) => {
    if (distance(outside) < radius) return outside;
    let out = outside;
    let inside = nearest;
    for (let i = 0; i < 20; i++) {
      const mid = (out + inside) / 2;
      if (distance(mid) < radius) inside = mid;
      else out = mid;
    }
    return out;
  };
  return [crossing(0), crossing(1)];
}

const isTouched = (line: Point[], sweep: Sweep, radius: number) =>
  line.length === 1
    ? distanceToSegment(line[0], sweep.from, sweep.to) < radius
    : line.some((p, i) => i > 0 && touchedPart(line[i - 1], p, sweep, radius) !== null);

/** What is left of a line, or null if the sweep does not touch it */
function cutLine(line: Point[], sweep: Sweep, radius: number): Point[][] | null {
  const pieces: Point[][] = [];
  let piece: Point[] = [line[0]];
  let touched = false;
  for (let i = 1; i < line.length; i++) {
    const [a, b] = [line[i - 1], line[i]];
    const part = touchedPart(a, b, sweep, radius);
    if (!part) {
      piece.push(b);
      continue;
    }
    touched = true;
    if (part[0] > 0) piece.push(lerp(a, b, part[0]));
    pieces.push(piece);
    piece = part[1] < 1 ? [lerp(a, b, part[1]), b] : [];
  }
  if (!touched) return line.length === 1 && isTouched(line, sweep, radius) ? [] : null;
  pieces.push(piece);

  // A closed outline has no real start: join the two pieces that meet there
  const [first, last] = [line[0], line[line.length - 1]];
  if (line.length > 3 && Math.hypot(first.x - last.x, first.y - last.y) < 0.01 && !isTouched([first], sweep, radius)) {
    const end = pieces.pop()!;
    pieces[0] = [...end, ...pieces[0].slice(1)];
  }
  const length = (p: Point[]) => p.reduce((sum, q, i) => (i ? sum + Math.hypot(q.x - p[i - 1].x, q.y - p[i - 1].y) : 0), 0);
  return pieces.filter((p) => p.length > 1 && length(p) > 1.5);
}

/** Where a line or arrow starts and ends, in pixels */
export function shapeEnds(shape: ShapeAnnotation, w: number, h: number): [Point, Point] {
  const x = (shape.x / 100) * w;
  const y = (shape.y / 100) * h;
  const sw = (shape.width / 100) * w;
  const sh = (shape.height / 100) * h;
  if (shape.kind === 'arrow' && !shape.directed) {
    return [{ x, y: y + sh / 2 }, { x: x + sw, y: y + sh / 2 }];
  }
  return [{ x, y }, { x: x + sw, y: y + sh }];
}

/** The lines a shape is drawn with; the same geometry as renderSvgShape in PDFPageItem */
function outline(shape: ShapeAnnotation, w: number, h: number): Point[][] {
  const x = (shape.x / 100) * w;
  const y = (shape.y / 100) * h;
  const sw = (shape.width / 100) * w;
  const sh = (shape.height / 100) * h;
  switch (shape.kind) {
    case 'rect':
      return [[{ x, y }, { x: x + sw, y }, { x: x + sw, y: y + sh }, { x, y: y + sh }, { x, y }]];
    case 'circle': {
      const points: Point[] = [];
      for (let i = 0; i < 72; i++) {
        const angle = (i / 72) * 2 * Math.PI;
        points.push({ x: x + (sw / 2) * (1 + Math.cos(angle)), y: y + (sh / 2) * (1 + Math.sin(angle)) });
      }
      return [[...points, points[0]]];
    }
    case 'line':
      return [shapeEnds(shape, w, h)];
    case 'arrow': {
      // The head is 8 × 6 stroke widths and reaches 2 beyond the end of the line
      const u = shape.strokeWidth;
      const [start, end] = shapeEnds(shape, w, h);
      const length = Math.hypot(end.x - start.x, end.y - start.y) || 1;
      const [dx, dy] = [(end.x - start.x) / length, (end.y - start.y) / length];
      /** A spot `along` the arrow from its end, and `aside` of it */
      const at = (along: number, aside: number): Point => ({
        x: end.x + along * dx - aside * dy,
        y: end.y + along * dy + aside * dx,
      });
      const tip = at(2 * u, 0);
      return [
        [start, tip],
        [at(-6 * u, -3 * u), tip, at(-6 * u, 3 * u), at(-6 * u, -3 * u)],
      ];
    }
  }
}

/** What is left of a shape: shorter lines and arrows, or the open outline as pen strokes */
function cutShape(shape: ShapeAnnotation, sweep: Sweep): { shapes: ShapeAnnotation[]; inkStrokes: InkStroke[] } {
  const { w, h } = sweep;
  const radius = sweep.radius + shape.strokeWidth / 2;
  const lines = outline(shape, w, h);

  if (shape.kind === 'line' || shape.kind === 'arrow') {
    const [a, b] = lines[0];
    const length = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    // Where the arrow head begins; a line has none
    const head = shape.kind === 'arrow' ? Math.max(0, 1 - (8 * shape.strokeWidth) / length) : 1;
    const headTouched = shape.kind === 'arrow' && isTouched(lines[1], sweep, radius);
    const [start, end] = touchedPart(a, b, sweep, radius) ?? [head, 1];
    const between = (p: Point, q: Point): ShapeAnnotation => ({
      ...shape,
      id: newId('shape'),
      x: (p.x / w) * 100,
      y: (p.y / h) * 100,
      width: ((q.x - p.x) / w) * 100,
      height: ((q.y - p.y) / h) * 100,
    });
    const line = (t0: number, t1: number): ShapeAnnotation => ({
      ...between(lerp(a, b, t0), lerp(a, b, t1)),
      kind: 'line',
    });
    const shapes: ShapeAnnotation[] = [];
    const before = Math.min(start, headTouched ? head : 1);
    if (before * length > 1.5) shapes.push(line(0, before));
    if (shape.kind === 'line') {
      if ((1 - end) * length > 1.5) shapes.push(line(end, 1));
    } else if (!headTouched && end <= head) {
      // `b` is the tip of the head, a little beyond the end of the arrow
      shapes.push({ ...between(lerp(a, b, end), shapeEnds(shape, w, h)[1]), directed: true });
    }
    return { shapes, inkStrokes: [] };
  }

  const inkStrokes = lines.flatMap((line) => cutLine(line, sweep, radius) ?? [line]).map((points) => ({
    id: newId('ink'),
    page: shape.page,
    points: points.map((p) => ({ x: (p.x / w) * 100, y: (p.y / h) * 100 })),
    color: shape.color,
    width: shape.strokeWidth,
    pageWidth: w,
    opacity: 1,
    isHighlight: false,
    createdAt: shape.createdAt,
  }));
  return { shapes: [], inkStrokes };
}

/** What is left of a text highlight: the same object if untouched, null if nothing is */
function eraseHighlight(highlight: Highlight, { from, to, radius, mode, w, h }: Sweep): Highlight | null {
  const { x, y, width, height } = highlight;
  const rects = highlight.rects?.length ? highlight.rects : [{ x, y, width, height }];
  const steps = Math.ceil(Math.hypot(to.x - from.x, to.y - from.y) / 2) || 1;
  let touched = false;
  const left = rects.flatMap((r) => {
    const [x0, x1] = [(r.x / 100) * w, ((r.x + r.width) / 100) * w];
    const [y0, y1] = [(r.y / 100) * h, ((r.y + r.height) / 100) * h];
    // How far the eraser reaches to both sides at the height of this line
    let min = Infinity;
    let max = -Infinity;
    for (let i = 0; i <= steps; i++) {
      const c = lerp(from, to, i / steps);
      const dy = Math.max(y0 - c.y, 0, c.y - y1);
      if (dy >= radius) continue;
      const reach = Math.sqrt(radius * radius - dy * dy);
      min = Math.min(min, c.x - reach);
      max = Math.max(max, c.x + reach);
    }
    if (max <= x0 || min >= x1) return [r];
    touched = true;
    return [[x0, min], [max, x1]]
      .filter(([a, b]) => b - a > 1.5)
      .map(([a, b]) => ({ ...r, x: (a / w) * 100, width: ((b - a) / w) * 100 }));
  });
  if (!touched) return highlight;
  if (mode === 'stroke' || left.length === 0) return null;
  const minX = Math.min(...left.map((r) => r.x));
  const minY = Math.min(...left.map((r) => r.y));
  return {
    ...highlight,
    rects: left,
    x: minX,
    y: minY,
    width: Math.max(...left.map((r) => r.x + r.width)) - minX,
    height: Math.max(...left.map((r) => r.y + r.height)) - minY,
  };
}

/** Applies one movement of the eraser. Untouched annotations stay the same objects. */
export function erase(items: Erasable, sweep: Sweep): Erasable {
  const { w, h, mode } = sweep;
  const highlights = items.highlights.flatMap((highlight) => eraseHighlight(highlight, sweep) ?? []);

  const inkStrokes = items.inkStrokes.flatMap((stroke) => {
    if (stroke.points.length === 0) return [stroke];
    const line = stroke.points.map((p) => ({ x: (p.x / 100) * w, y: (p.y / 100) * h }));
    // The ink is wider than its centre line
    const radius = sweep.radius + sweep.strokeWidth(stroke) / 2;
    if (mode === 'stroke') return isTouched(line, sweep, radius) ? [] : [stroke];
    const pieces = cutLine(line, sweep, radius);
    if (!pieces) return [stroke];
    return pieces.map((points) => ({
      ...stroke,
      id: newId('ink'),
      points: points.map((p) => ({ x: (p.x / w) * 100, y: (p.y / h) * 100 })),
    }));
  });

  const shapes = items.shapes.flatMap((shape) => {
    const radius = sweep.radius + shape.strokeWidth / 2;
    if (!outline(shape, w, h).some((line) => isTouched(line, sweep, radius))) return [shape];
    if (mode === 'stroke') return [];
    const rest = cutShape(shape, sweep);
    inkStrokes.push(...rest.inkStrokes);
    return rest.shapes;
  });

  return { inkStrokes, highlights, shapes };
}
