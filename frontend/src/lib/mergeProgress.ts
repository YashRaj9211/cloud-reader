// Brings two versions of a document's annotations together, knowing the version both
// started from. Used when changes made on this device meet changes from another one.

import { BookProgress } from '../types';

type Item = { id?: string };
const keyOf = (item: Item) => item.id || JSON.stringify(item);

function mergeList<T extends Item>(base: T[] = [], mine: T[] = [], theirs: T[] = []): T[] {
  const inBase = new Map(base.map((i) => [keyOf(i), i]));
  const inMine = new Map(mine.map((i) => [keyOf(i), i]));
  const inTheirs = new Set(theirs.map(keyOf));
  const changedByMe = (key: string) => JSON.stringify(inMine.get(key)) !== JSON.stringify(inBase.get(key));
  return [
    ...theirs
      // Known before and no longer mine: deleted here
      .filter((i) => inMine.has(keyOf(i)) || !inBase.has(keyOf(i)))
      .map((i) => (inMine.has(keyOf(i)) && changedByMe(keyOf(i)) ? inMine.get(keyOf(i))! : i)),
    // Added here; or deleted there although it was changed here, where the change wins
    ...mine.filter((i) => !inTheirs.has(keyOf(i)) && (!inBase.has(keyOf(i)) || changedByMe(keyOf(i)))),
  ];
}

export function mergeProgress(
  base: BookProgress | null | undefined,
  mine: BookProgress,
  theirs: BookProgress | null | undefined,
): BookProgress {
  if (!theirs) return mine;
  const time = (p: BookProgress) => new Date(p.lastReadTime || 0).getTime() || 0;
  // The page of whoever read last
  const latest = time(mine) >= time(theirs) ? mine : theirs;
  return {
    ...theirs,
    currentPage: latest.currentPage,
    lastReadTime: latest.lastReadTime,
    totalPages: latest.totalPages > 1 ? latest.totalPages : Math.max(mine.totalPages, theirs.totalPages),
    highlights: mergeList(base?.highlights, mine.highlights, theirs.highlights),
    notes: mergeList(base?.notes, mine.notes, theirs.notes),
    inkStrokes: mergeList(base?.inkStrokes, mine.inkStrokes, theirs.inkStrokes),
    shapes: mergeList(base?.shapes, mine.shapes, theirs.shapes),
    textBoxes: mergeList(base?.textBoxes, mine.textBoxes, theirs.textBoxes),
  };
}
