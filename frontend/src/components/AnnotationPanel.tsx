import { useState } from 'react';
import { motion } from 'motion/react';
import { stagger, listItem } from '../lib/motion';
import { Search, Trash2, X } from 'lucide-react';
import AssetSlot from './library/AssetSlot';
import { Highlight, StickyNote, InkStroke, ShapeAnnotation, TextBox } from '../types';

interface AnnotationPanelProps {
  highlights: Highlight[];
  notes: StickyNote[];
  inkStrokes: InkStroke[];
  shapes: ShapeAnnotation[];
  textBoxes: TextBox[];
  onPageSelect: (pageNumber: number, noteId?: string) => void;
  onDeleteHighlight: (id: string) => void;
  onDeleteNote: (id: string) => void;
  onDeleteInkStroke: (id: string) => void;
  onDeleteShape: (id: string) => void;
  onDeleteTextBox: (id: string) => void;
  darkMode: boolean;
  onClose?: () => void;
}

type AnnotationFilter = 'all' | 'highlights' | 'notes' | 'ink' | 'shapes' | 'text';

type MergedEntry = {
  id: string;
  type: 'highlight' | 'note' | 'ink' | 'shape' | 'text';
  page: number;
  color: string;
  text: string;
  createdAt: string;
};

export default function AnnotationPanel({
  highlights,
  notes,
  inkStrokes,
  shapes,
  textBoxes,
  onPageSelect,
  onDeleteHighlight,
  onDeleteNote,
  onDeleteInkStroke,
  onDeleteShape,
  onDeleteTextBox,
  darkMode,
  onClose,
}: AnnotationPanelProps) {
  const [filter, setFilter] = useState<AnnotationFilter>('all');
  const [search, setSearch] = useState('');

  const mergedAnnotations: MergedEntry[] = [];

  // Legacy rect highlights + freehand highlight ink strokes
  if (filter === 'all' || filter === 'highlights') {
    highlights.forEach((h) =>
      mergedAnnotations.push({
        id: h.id,
        type: 'highlight',
        page: h.page,
        color: h.color,
        text: h.text || `Highlight on page ${h.page}`,
        createdAt: h.createdAt,
      })
    );
    // Freehand highlighter strokes stored as InkStroke with isHighlight=true
    inkStrokes.filter((s) => s.isHighlight).forEach((s) =>
      mergedAnnotations.push({
        id: s.id,
        type: 'highlight',
        page: s.page,
        color: s.color,
        text: 'Drawn by hand',
        createdAt: s.createdAt,
      })
    );
  }

  if (filter === 'all' || filter === 'notes') {
    notes.forEach((n) =>
      mergedAnnotations.push({
        id: n.id,
        type: 'note',
        page: n.page,
        color: n.color,
        text: n.text,
        createdAt: n.createdAt,
      })
    );
  }

  // Only non-highlight ink strokes go in the 'ink' filter
  if (filter === 'all' || filter === 'ink') {
    inkStrokes.filter((s) => !s.isHighlight).forEach((s) =>
      mergedAnnotations.push({
        id: s.id,
        type: 'ink',
        page: s.page,
        color: s.color,
        text: 'Pen stroke',
        createdAt: s.createdAt,
      })
    );
  }

  if (filter === 'all' || filter === 'shapes') {
    shapes.forEach((s) =>
      mergedAnnotations.push({
        id: s.id,
        type: 'shape',
        page: s.page,
        color: s.color,
        text: { rect: 'Rectangle', circle: 'Circle', line: 'Line', arrow: 'Arrow' }[s.kind],
        createdAt: s.createdAt,
      })
    );
  }

  if (filter === 'all' || filter === 'text') {
    textBoxes.forEach((t) =>
      mergedAnnotations.push({
        id: t.id,
        type: 'text',
        page: t.page,
        color: t.color,
        text: t.text,
        createdAt: t.createdAt,
      })
    );
  }

  const sorted = mergedAnnotations
    .filter((a) => a.text.toLowerCase().includes(search.toLowerCase()))
    .sort((a, b) => {
      if (a.page !== b.page) return a.page - b.page;
      const tA = a.createdAt && !isNaN(new Date(a.createdAt).getTime()) ? new Date(a.createdAt).getTime() : 0;
      const tB = b.createdAt && !isNaN(new Date(b.createdAt).getTime()) ? new Date(b.createdAt).getTime() : 0;
      return tA - tB;
    });

  const handleDelete = (item: MergedEntry) => {
    if (!window.confirm('Delete this annotation?')) return;
    if (item.type === 'highlight') {
      const isInkHL = inkStrokes.some((s) => s.id === item.id);
      if (isInkHL) onDeleteInkStroke(item.id);
      else onDeleteHighlight(item.id);
    } else if (item.type === 'note') onDeleteNote(item.id);
    else if (item.type === 'ink') onDeleteInkStroke(item.id);
    else if (item.type === 'shape') onDeleteShape(item.id);
    else if (item.type === 'text') onDeleteTextBox(item.id);
  };

  const typeLabel = (type: MergedEntry['type']) => {
    switch (type) {
      case 'highlight': return 'Highlight';
      case 'note': return 'Note';
      case 'ink': return 'Drawing';
      case 'shape': return 'Shape';
      case 'text': return 'Text box';
    }
  };

  const filters: { id: AnnotationFilter; label: string }[] = [
    { id: 'all', label: 'All' },
    { id: 'highlights', label: 'Highlights' },
    { id: 'notes', label: 'Notes' },
    { id: 'ink', label: 'Drawings' },
    { id: 'shapes', label: 'Shapes' },
    { id: 'text', label: 'Text boxes' },
  ];

  // Filters without entries are left out, so the row stays short
  const count = (id: AnnotationFilter) => {
    if (id === 'highlights') return highlights.length + inkStrokes.filter((s) => s.isHighlight).length;
    if (id === 'notes') return notes.length;
    if (id === 'ink') return inkStrokes.filter((s) => !s.isHighlight).length;
    if (id === 'shapes') return shapes.length;
    if (id === 'text') return textBoxes.length;
    return highlights.length + notes.length + inkStrokes.length + shapes.length + textBoxes.length;
  };
  const total = count('all');

  return (
    <aside
      aria-label="Notes and highlights"
      className="w-[min(340px,88vw)] h-full flex flex-col bg-[var(--surface-muted)] text-[var(--text)] border-l border-[var(--line)] overflow-hidden"
    >
      <div className="h-[calc(3.5rem+var(--safe-top))] md:h-14 pt-[var(--safe-top)] md:pt-0 pl-5 pr-2.5 flex items-center justify-between shrink-0">
        <h2 className="text-[17px] font-semibold tracking-[-0.01em]">Notes and highlights</h2>
        {onClose && (
          <button
            onClick={onClose}
            aria-label="Close"
            className="w-10 h-10 rounded-full grid place-items-center text-[var(--text-muted)] hover:text-[var(--text)] hover:bg-black/[.05] dark:hover:bg-white/10 cursor-pointer"
          >
            <X size={18} />
          </button>
        )}
      </div>

      {total > 0 && (
        <div className="px-4 pb-3 space-y-2.5 shrink-0">
          <div className="relative">
            <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)]" size={16} />
            <input
              type="text"
              aria-label="Search notes and highlights"
              placeholder="Search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full h-10 rounded-full bg-black/[.05] dark:bg-white/[.07] pl-10 pr-4 text-[14px] placeholder:text-[var(--text-muted)] outline-none focus:ring-2 ring-[var(--text)]"
            />
          </div>
          <div className="flex gap-1 overflow-x-auto no-scrollbar -mx-4 px-4" role="group" aria-label="Show">
            {filters
              .filter((f) => f.id === 'all' || f.id === filter || count(f.id) > 0)
              .map((f) => (
                <button
                  key={f.id}
                  aria-pressed={filter === f.id}
                  onClick={() => setFilter(f.id)}
                  className={`shrink-0 h-8 px-3 rounded-full text-[13px] cursor-pointer transition-colors ${
                    filter === f.id
                      ? 'bg-[#16150f] dark:bg-white text-white dark:text-black font-medium'
                      : 'text-[var(--text-muted)] hover:text-[var(--text)] hover:bg-black/[.05] dark:hover:bg-white/10'
                  }`}
                >
                  {f.label}
                </button>
              ))}
          </div>
        </div>
      )}

      <motion.div
        key={filter}
        variants={stagger(0.03)}
        initial="hidden"
        animate="show"
        className="flex-1 overflow-y-auto custom-scrollbar px-3 pb-[calc(1rem+var(--safe-bottom))] space-y-2"
      >
        {total === 0 ? (
          <div className="pt-8 px-4 flex flex-col items-center text-center">
            <AssetSlot file="notes-empty.webp" className="w-36 h-36 mb-4" />
            <p className="text-[17px] font-medium">Nothing marked yet</p>
            <p className="mt-1.5 text-[15px] leading-relaxed text-[var(--text-muted)]">
              Select text on a page and choose Highlight or Add note. It shows up here.
            </p>
          </div>
        ) : sorted.length === 0 ? (
          <p className="pt-10 text-center text-[15px] text-[var(--text-muted)]">Nothing matches your search.</p>
        ) : (
          sorted.map((item) => (
            <motion.div key={item.id} variants={listItem} className="group relative rounded-2xl bg-[var(--surface)] shadow-[0_1px_2px_rgba(0,0,0,.05)]">
              <button
                onClick={() => onPageSelect(item.page, item.type === 'note' ? item.id : undefined)}
                className="w-full text-left p-3.5 pr-12 rounded-2xl cursor-pointer outline-none focus-visible:ring-2 ring-[var(--text)]"
              >
                <span className="flex items-center gap-2 text-[13px] text-[var(--text-muted)]">
                  {/* Highlights are saved translucent: shown on white they keep their page colour */}
                  <span className="w-3 h-3 rounded-full bg-white overflow-hidden ring-1 ring-black/10 shrink-0">
                    <span className="block w-full h-full" style={{ backgroundColor: item.color }} />
                  </span>
                  {typeLabel(item.type)}, page {item.page}
                </span>
                <span className="mt-1.5 font-reading text-[15px] leading-snug break-words line-clamp-3">{item.text}</span>
              </button>
              <button
                onClick={() => handleDelete(item)}
                aria-label="Delete"
                title="Delete"
                className="absolute right-2 top-2 w-9 h-9 rounded-full grid place-items-center text-[var(--text-muted)] hover:text-[#c62f27] dark:hover:text-[#ff8a82] hover:bg-black/[.05] dark:hover:bg-white/10 cursor-pointer"
              >
                <Trash2 size={15} />
              </button>
            </motion.div>
          ))
        )}
      </motion.div>
    </aside>
  );
}
