import React from "react";
import { plural, Sheet, type Shelf } from "./shared";

/* Which fan positions to use for 1, 2 or 3 sheets */
const SLOTS: Record<number, number[]> = { 0: [], 1: [1], 2: [0, 2], 3: [0, 1, 2] };
const FAN = [
  "left-[18%] -rotate-[9deg] group-hover:-rotate-[14deg] group-hover:-translate-x-2",
  "left-[36%] rotate-[2deg] group-hover:-translate-y-1",
  "left-[54%] rotate-[10deg] group-hover:rotate-[15deg] group-hover:translate-x-2",
];

/** The drawing of a folder: fills a parent with the classes `folder group relative` */
export const FolderArt: React.FC<{ shelf: Shelf; progress?: number; caption?: string }> = ({
  shelf,
  progress,
  caption = plural(shelf.books.length, "item"),
}) => {
  const peek = shelf.books.slice(0, 3);
  return (
    <>
      {/* back panel with its tab */}
      <span className="folder-back absolute inset-x-0 bottom-0 top-[14%] rounded-[16px]" />
      <span className="folder-back absolute left-0 top-[8%] h-[12%] w-[42%] rounded-t-[12px]" />

      {/* sheets */}
      {peek.map((b, i) => (
        <span
          key={b.id}
          className={`absolute top-0 w-[36%] aspect-[3/4] transition-transform duration-300 ease-[var(--ease-out-soft)] group-hover:-translate-y-3 ${FAN[SLOTS[peek.length][i]]}`}
          style={{ zIndex: 1 + i }}
        >
          <Sheet book={b} />
        </span>
      ))}

      {/* front pocket */}
      <span className="folder-front absolute inset-x-0 bottom-0 h-[58%] rounded-[16px] z-10 flex flex-col justify-end p-[8%] pb-[7%] transition-transform duration-300 ease-[var(--ease-out-soft)] group-hover:translate-y-[2px]">
        <span className="block font-display font-semibold text-[15px] sm:text-[19px] leading-tight tracking-[-0.01em] line-clamp-2 sm:truncate pr-8 sm:pr-10">
          {shelf.name}
        </span>
        {caption && <span className="block text-[12px] sm:text-[14px] opacity-90 mt-0.5">{caption}</span>}
        {progress !== undefined && <ProgressDot value={progress} />}
      </span>
    </>
  );
};

export const folderStyle = (color: Shelf["color"]) =>
  ({ "--folder": color.base, "--folder-ink": color.ink }) as React.CSSProperties;

export const FolderCard: React.FC<{
  shelf: Shelf;
  progress: number;
  onOpen: () => void;
}> = ({ shelf, progress, onOpen }) => (
  <button
    onClick={onOpen}
    className="folder group relative w-full aspect-[1.18] text-left cursor-pointer outline-none"
    style={folderStyle(shelf.color)}
    aria-label={`${shelf.name}, ${plural(shelf.books.length, "document")}`}
  >
    <FolderArt shelf={shelf} progress={progress} />
  </button>
);

/* Round badge in the folder corner: how much of the folder has been read */
const ProgressDot: React.FC<{ value: number }> = ({ value }) => {
  const r = 11;
  const c = 2 * Math.PI * r;
  return (
    <span
      className="absolute right-[7%] bottom-[12%] w-7 h-7 sm:w-8 sm:h-8 rounded-full bg-white shadow-sm grid place-items-center"
      title={`${Math.round(value * 100)}% read`}
    >
      <svg viewBox="0 0 28 28" className="w-full h-full -rotate-90">
        <circle cx="14" cy="14" r={r} fill="none" stroke="#e8e4dc" strokeWidth="3" />
        {/* a round cap would draw a dot at 0% */}
        {value > 0 && (
          <circle
            cx="14"
            cy="14"
            r={r}
            fill="none"
            stroke="#1b1a17"
            strokeWidth="3"
            strokeLinecap="round"
            strokeDasharray={`${c * value} ${c}`}
          />
        )}
      </svg>
    </span>
  );
};
