import React, { useMemo, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import type { Book, SyncData } from "../../types";
import { Sheet, title } from "./shared";

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const dayKey = (d: Date) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;

/** Month grid that puts each book on the day it was last read */
export const ReadingCalendar: React.FC<{
  books: Book[];
  syncData: SyncData;
  /** The colour of the folder a book is in */
  colorOf: (book: Book) => { base: string; ink: string };
  onOpen: (id: string) => void;
}> = ({ books, syncData, colorOf, onOpen }) => {
  const today = new Date();
  const [month, setMonth] = useState(new Date(today.getFullYear(), today.getMonth(), 1));

  const byDay = useMemo(() => {
    const map = new Map<string, Book[]>();
    for (const b of books) {
      const s = syncData.books[b.id]?.lastReadTime || b.lastReadTime;
      const d = s ? new Date(s) : null;
      if (!d || isNaN(d.getTime())) continue;
      const k = dayKey(d);
      map.set(k, [...(map.get(k) ?? []), b]);
    }
    return map;
  }, [books, syncData]);

  const lead = (month.getDay() + 6) % 7; // Monday first
  const days = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  const cells = [
    ...Array.from({ length: lead }, () => null),
    ...Array.from({ length: days }, (_, i) => new Date(month.getFullYear(), month.getMonth(), i + 1)),
  ];
  const inMonth = cells
    .flatMap((day) => (day ? (byDay.get(dayKey(day)) ?? []).map((book) => ({ day, book })) : []))
    .reverse();
  const label = month.toLocaleDateString(undefined, { month: "long", year: "numeric" });
  const shift = (n: number) => setMonth(new Date(month.getFullYear(), month.getMonth() + n, 1));

  return (
    <div>
      <div className="flex items-center justify-between gap-4">
        <h1 className="font-display font-bold text-[38px] sm:text-[56px] leading-none tracking-[-0.04em] text-[#16150f] dark:text-white">
          {label}
        </h1>
        <div className="flex gap-2">
          {[
            { n: -1, icon: <ChevronLeft size={20} />, l: "Previous month" },
            { n: 1, icon: <ChevronRight size={20} />, l: "Next month" },
          ].map((b) => (
            <button
              key={b.n}
              onClick={() => shift(b.n)}
              aria-label={b.l}
              className="w-11 h-11 rounded-full bg-[#e9e3d8] dark:bg-white/10 grid place-items-center text-[#16150f] dark:text-white cursor-pointer transition-colors hover:bg-[#ddd5c7]"
            >
              {b.icon}
            </button>
          ))}
        </div>
      </div>
      <p className="mt-3 text-[16px] text-[var(--text-muted)]">Each book sits on the day you last read it</p>

      <div className="mt-8 grid grid-cols-7 gap-1.5 sm:gap-2">
        {WEEKDAYS.map((d) => (
          <div key={d} className="text-[12px] sm:text-[13px] text-[var(--text-muted)] pb-1 pl-1">
            {d}
          </div>
        ))}
        {cells.map((d, i) => {
          if (!d) return <div key={`e${i}`} />;
          const list = byDay.get(dayKey(d)) ?? [];
          const isToday = dayKey(d) === dayKey(today);
          return (
            <div
              key={i}
              className={`min-h-16 sm:min-h-24 rounded-xl p-1.5 sm:p-2 bg-white/70 dark:bg-white/[.04] border ${
                isToday ? "border-[#16150f] dark:border-white" : "border-black/5 dark:border-white/10"
              }`}
            >
              <span className={`text-[12px] sm:text-[13px] tabular-nums ${isToday ? "font-semibold text-[var(--text)]" : "text-[var(--text-muted)]"}`}>
                {d.getDate()}
              </span>
              {/* a phone cell is too narrow for titles: a dot per book, the titles are listed below */}
              <div className="mt-1.5 flex flex-wrap gap-1 sm:hidden">
                {list.slice(0, 4).map((b) => (
                  <span key={b.id} className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: colorOf(b).base }} />
                ))}
              </div>
              <div className="mt-1 space-y-1 max-sm:hidden">
                {list.slice(0, 2).map((b) => (
                  <button
                    key={b.id}
                    onClick={() => onOpen(b.id)}
                    title={title(b)}
                    className="block w-full text-left truncate rounded-md px-1.5 py-0.5 text-[12px] font-medium cursor-pointer hover:brightness-95"
                    style={{ backgroundColor: colorOf(b).base, color: colorOf(b).ink }}
                  >
                    {title(b)}
                  </button>
                ))}
                {list.length > 2 && (
                  <span className="block text-[12px] text-[var(--text-muted)] pl-1">+{list.length - 2} more</span>
                )}
              </div>
            </div>
          );
        })}
      </div>

      <div className="mt-8 sm:hidden">
        {inMonth.length === 0 ? (
          <p className="text-[15px] text-[var(--text-muted)]">Nothing read this month.</p>
        ) : (
          inMonth.map(({ day, book }) => (
            <button
              key={book.id}
              onClick={() => onOpen(book.id)}
              className="w-full flex items-center gap-3.5 py-2 text-left cursor-pointer"
            >
              <span className="w-9 h-12 shrink-0"><Sheet book={book} /></span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[15px] font-medium text-[var(--text)]">{title(book)}</span>
                <span className="block text-[13px] text-[var(--text-muted)]">
                  {day.toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" })}
                </span>
              </span>
              <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: colorOf(book).base }} />
            </button>
          ))
        )}
      </div>
    </div>
  );
};

export default ReadingCalendar;
