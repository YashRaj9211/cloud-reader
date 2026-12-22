import React from "react";
import type { Book } from "../../types";

/* Folder colours, taken from the reference: each has its own ink for text on top */
export const PALETTE = [
  { base: "#FFD21F", ink: "#1b1a17" }, // yellow
  { base: "#2B74E0", ink: "#ffffff" }, // blue
  { base: "#FFA412", ink: "#1b1a17" }, // orange
  { base: "#C9B5EA", ink: "#1b1a17" }, // lilac
  { base: "#45C986", ink: "#0f2a1b" }, // green
  { base: "#E2433B", ink: "#ffffff" }, // red
];
export const LOOSE = { base: "#A9ABAE", ink: "#1b1a17" }; // grey, for books in no folder

export const hash = (s: string) => {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return Math.abs(h);
};

export const title = (b: Book) => b.name.replace(/\.[^/.]+$/, "");
export const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;

export type Shelf = {
  id: string;
  name: string;
  books: Book[];
  color: { base: string; ink: string };
};

/* ── A document sheet peeking out of a folder ─────────────────────────────── */
const SHEET_STYLES = [
  "bg-white text-stone-900",
  "bg-[#1d1c1a] text-white",
  "bg-[#f3ead8] text-stone-900",
  "bg-[#dfe9f5] text-stone-900",
];

export const Sheet: React.FC<{ book: Book; size?: "sm" | "lg" }> = ({ book, size = "sm" }) => {
  const style = SHEET_STYLES[hash(book.id) % SHEET_STYLES.length];
  return (
    <div
      className={`w-full h-full rounded-[6px] ${style} shadow-[0_1px_2px_rgba(0,0,0,.18),0_6px_14px_-6px_rgba(0,0,0,.35)] overflow-hidden flex flex-col ${
        size === "sm" ? "p-[9%]" : "p-[10%]"
      }`}
    >
      <p
        className={`font-reading font-semibold leading-[1.15] line-clamp-4 break-words ${
          size === "sm" ? "text-[8px] sm:text-[9px]" : "text-[15px] sm:text-[17px]"
        }`}
      >
        {title(book)}
      </p>
      <div className="mt-auto space-y-[5%] opacity-25">
        <div className="h-[2px] rounded bg-current" />
        <div className="h-[2px] rounded bg-current w-4/5" />
        <div className="h-[2px] rounded bg-current w-3/5" />
      </div>
    </div>
  );
};


/* ── Buttons shared by the library, sign-in and onboarding screens ────────── */
const btn =
  "inline-flex items-center justify-center gap-2.5 rounded-full h-12 px-6 text-[15px] font-medium cursor-pointer transition active:scale-[.98] disabled:opacity-40 disabled:cursor-default outline-none focus-visible:ring-2 ring-offset-2 ring-[var(--text)] ring-offset-[var(--app-bg)]";
export const primaryBtn = `${btn} bg-[#16150f] dark:bg-white text-white dark:text-black hover:bg-[#34322b] dark:hover:bg-white/90`;
export const quietBtn = `${btn} bg-black/[.06] dark:bg-white/10 text-[var(--text)] hover:bg-black/[.1] dark:hover:bg-white/15`;

/** A stand-in document for drawings that are not real library items */
export const demoBook = (id: string, name: string) => ({ id, name }) as Book;
