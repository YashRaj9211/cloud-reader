import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  MoreHorizontal,
  Pencil,
  Trash2,
  Sparkles,
  FolderInput,
  FolderMinus,
  DatabaseZap,
  BookOpen,
  HardDriveDownload,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useShallow } from "zustand/react/shallow";
import { useAppStore } from "../../store";
import { popover } from "../../lib/motion";
import { describeIndexing } from "../../lib/indexing";
import type { Book } from "../../types";
import AssetSlot from "./AssetSlot";
import { PALETTE, hash, title, plural, Sheet, type Shelf } from "./shared";

type Progress = { page: number; pages: number };
type Filter = "all" | "reading" | "new" | "done";

const stateOf = ({ page, pages }: Progress): Exclude<Filter, "all"> =>
  pages > 1 && page >= pages ? "done" : page > 1 ? "reading" : "new";

/* ── A typographic cover, coloured from the folder palette ────────────────── */
const COVERS = [
  ...PALETTE,
  { base: "#16150f", ink: "#f6f3ee" },
  { base: "#f3ead8", ink: "#16150f" },
  { base: "#ffffff", ink: "#16150f" },
];

const Cover: React.FC<{ book: Book }> = ({ book }) => {
  const h = hash(book.id);
  const { base, ink } = COVERS[h % COVERS.length];
  const name = title(book);
  const vertical = h % 3 === 0 && name.length < 40 && name.split(/\s+/).every((w) => w.length < 15);
  return (
    <div
      className="relative w-full h-full rounded-[4px] overflow-hidden shadow-[0_1px_1px_rgba(0,0,0,.15),0_10px_24px_-10px_rgba(0,0,0,.45)]"
      style={{ background: base, color: ink }}
    >
      {/* spine crease */}
      <span className="absolute inset-y-0 left-[6%] w-px bg-black/15" aria-hidden />
      {vertical ? (
        <p className="absolute right-[10%] top-[8%] bottom-[24%] [writing-mode:vertical-rl] text-left font-display font-semibold text-[16px] sm:text-[22px] leading-[1] tracking-[-0.03em] line-clamp-3">
          {name}
        </p>
      ) : (
        <p lang="en" className="p-[12%] pl-[16%] text-left font-display font-semibold text-[13px] sm:text-[17px] leading-[1.05] tracking-[-0.02em] line-clamp-6 hyphens-auto">
          {name}
        </p>
      )}
    </div>
  );
};

/* ── Small menu shell ─────────────────────────────────────────────────────── */
const useDismiss = (open: boolean, close: () => void) => {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) close();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        close();
      }
    };
    document.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [open, close]);
  return ref;
};

const menuBase =
  "absolute right-0 z-40 w-60 rounded-2xl bg-[var(--surface)] border border-black/5 dark:border-white/10 shadow-[0_12px_40px_-12px_rgba(0,0,0,.3)] p-1.5";
const menuPanel = `${menuBase} top-[calc(100%+6px)]`;
const menuPanelUp = `${menuBase} bottom-[calc(100%+6px)]`;

const Item: React.FC<{
  icon: React.ReactNode;
  label: string;
  onClick: () => void;
  danger?: boolean;
  disabled?: boolean;
  title?: string;
}> = ({ icon, label, onClick, danger, disabled, title: tip }) => (
  <button
    onClick={onClick}
    disabled={disabled}
    title={tip}
    className={`w-full flex items-center gap-3 rounded-xl px-3 py-2 text-[14px] text-left cursor-pointer hover:bg-black/[.04] dark:hover:bg-white/[.06] disabled:opacity-40 disabled:cursor-default ${
      danger ? "text-[#c62f27] dark:text-[#ff8a82]" : "text-[var(--text)]"
    }`}
  >
    <span className={danger ? "" : "text-[var(--text-muted)]"}>{icon}</span>
    <span className="flex-1 truncate">{label}</span>
  </button>
);

/* ── One document row, with its actions ───────────────────────────────────── */
const DocRow: React.FC<{
  book: Book;
  progress: Progress;
  folderId: string;
  onOpen: () => void;
}> = ({ book, progress, folderId, onOpen }) => {
  const { folders, connection, storedPdfs, keepOnDevice, indexingStatus, startIndexing, unindexBook, pollIndexingStatus, deleteBook, moveBookToFolder, removeBookFromFolder } =
    useAppStore(
      useShallow((s) => ({
        folders: s.folders,
        connection: s.connection,
        storedPdfs: s.storedPdfs,
        keepOnDevice: s.keepOnDevice,
        indexingStatus: s.indexingStatus,
        startIndexing: s.startIndexing,
        unindexBook: s.unindexBook,
        pollIndexingStatus: s.pollIndexingStatus,
        deleteBook: s.deleteBook,
        moveBookToFolder: s.moveBookToFolder,
        removeBookFromFolder: s.removeBookFromFolder,
      })),
    );
  const [open, setOpen] = useState(false);
  const [moving, setMoving] = useState(false);
  const [opensUp, setOpensUp] = useState(false);
  const [isKeeping, setIsKeeping] = useState(false);
  const isKept = !!storedPdfs[book.id]?.pinned;
  // Without a connection only the documents on this device open
  const isOutOfReach = connection === "local" && !storedPdfs[book.id];
  const close = React.useCallback(() => {
    setOpen(false);
    setMoving(false);
  }, []);
  const ref = useDismiss(open, close);

  const index = describeIndexing(indexingStatus[book.id]);
  const { page, pages } = progress;
  const pct = pages > 1 ? Math.min(1, page / pages) : 0;
  const inFolder = folderId !== "__loose";
  const targets = folders.filter((f) => f.id !== book.directoryId);

  return (
    <div className="group relative flex items-center gap-4 rounded-2xl p-2.5 -m-2.5 hover:bg-black/[.03] dark:hover:bg-white/[.04] transition-colors">
      <button onClick={onOpen} className={`${isOutOfReach ? "opacity-50 " : ""}flex flex-1 min-w-0 items-center gap-4 text-left cursor-pointer outline-none focus-visible:ring-2 ring-[var(--text)] rounded-xl`}>
        <span className="w-11 h-[58px] shrink-0">
          <Sheet book={book} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-[15px] font-medium text-[var(--text)] truncate">{title(book)}</span>
          <span className="mt-0.5 flex items-center gap-2 text-[13px] text-[var(--text-muted)]">
            <span className="tabular-nums">{pages > 1 ? `Page ${page} of ${pages}` : "Not opened yet"}</span>
            {index.phase === "ready" && (
              <span className="inline-flex items-center gap-1" title={index.detail}>
                <Sparkles size={12} /> AI ready
              </span>
            )}
            {(isKeeping || isKept) && (
              <span className="inline-flex items-center gap-1" title={isKept ? "Opens without a connection" : undefined}>
                <HardDriveDownload size={12} /> {isKeeping ? "Downloading…" : "On this device"}
              </span>
            )}
            {isOutOfReach && <span>Not on this device</span>}
          </span>
          <span className="mt-2 block h-1 rounded-full bg-black/[.07] dark:bg-white/10 overflow-hidden">
            <span className="block h-full rounded-full bg-[var(--text)]" style={{ width: `${pct * 100}%` }} />
          </span>
        </span>
      </button>

      <div ref={ref} className="relative shrink-0">
        <button
          onClick={(e) => {
            // The lower part of the window belongs to the navigation bar
            setOpensUp(e.currentTarget.getBoundingClientRect().bottom + 260 > window.innerHeight - 110);
            setOpen((v) => !v);
            setMoving(false);
            if (!indexingStatus[book.id]) pollIndexingStatus(book.id);
          }}
          aria-label={`Actions for ${title(book)}`}
          aria-expanded={open}
          className="w-9 h-9 rounded-full grid place-items-center text-[var(--text-muted)] hover:text-[var(--text)] hover:bg-black/[.05] dark:hover:bg-white/10 cursor-pointer"
        >
          <MoreHorizontal size={18} />
        </button>
        <AnimatePresence>
          {open && (
            <motion.div variants={popover} initial="hidden" animate="show" exit="exit" className={opensUp ? menuPanelUp : menuPanel}>
              {moving ? (
                <>
                  <p className="px-3 pt-1.5 pb-1 text-[12px] text-[var(--text-muted)]">Move to</p>
                  <div className="max-h-64 overflow-y-auto">
                    {targets.length ? (
                      targets.map((f) => (
                        <Item
                          key={f.id}
                          icon={<span className="block w-4 h-3 rounded-[3px] bg-current opacity-60" />}
                          label={f.name}
                          onClick={() => {
                            close();
                            moveBookToFolder(f.id, book.id);
                          }}
                        />
                      ))
                    ) : (
                      <p className="px-3 py-2 text-[13px] text-[var(--text-muted)]">No other folders yet</p>
                    )}
                  </div>
                </>
              ) : (
                <>
                  <Item
                    icon={<HardDriveDownload size={16} />}
                    label={isKept ? "Remove from this device" : "Keep on this device"}
                    title={isKept ? "It stays in your Google Drive" : "Opens without a connection"}
                    disabled={isKeeping || (!isKept && isOutOfReach)}
                    onClick={async () => {
                      close();
                      if (!isKept) setIsKeeping(true);
                      await keepOnDevice(book.id, !isKept);
                      setIsKeeping(false);
                    }}
                  />
                  {connection !== "server" ? (
                    <Item icon={<Sparkles size={16} />} label="AI is paused" title="The server is off" disabled onClick={() => {}} />
                  ) : index.phase === "ready" ? (
                    <Item icon={<DatabaseZap size={16} />} label="Remove from AI index" onClick={() => { close(); unindexBook(book.id); }} />
                  ) : (
                    <Item
                      icon={<Sparkles size={16} />}
                      label={index.phase === "unknown" ? "Index for AI" : index.label}
                      title={index.detail}
                      disabled={index.phase === "processing"}
                      onClick={() => { close(); startIndexing(book.id); }}
                    />
                  )}
                  <Item icon={<FolderInput size={16} />} label="Move to folder" onClick={() => setMoving(true)} />
                  {inFolder && (
                    <Item
                      icon={<FolderMinus size={16} />}
                      label="Take out of folder"
                      onClick={() => { close(); removeBookFromFolder(folderId, book.id); }}
                    />
                  )}
                  <div className="h-px bg-[var(--line)] my-1" />
                  <Item icon={<Trash2 size={16} />} label="Delete" danger onClick={() => { close(); deleteBook(book.id); }} />
                </>
              )}
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
};

/* ── The opened folder ────────────────────────────────────────────────────── */
export const FolderView: React.FC<{
  shelf: Shelf;
  progressOf: (b: Book) => Progress;
  lastReadOf: (b: Book) => number;
  onBack: () => void;
  onOpenBook: (id: string) => void;
}> = ({ shelf, progressOf, lastReadOf, onBack, onOpenBook }) => {
  const { renameFolder, deleteFolder } = useAppStore(
    useShallow((s) => ({ renameFolder: s.renameFolder, deleteFolder: s.deleteFolder })),
  );
  const [filter, setFilter] = useState<Filter>("all");
  const [menuOpen, setMenuOpen] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [name, setName] = useState(shelf.name);
  const closeMenu = React.useCallback(() => {
    setMenuOpen(false);
    setRenaming(false);
  }, []);
  const menuRef = useDismiss(menuOpen, closeMenu);
  const shelfRef = useRef<HTMLDivElement>(null);
  const isLoose = shelf.id === "__loose";

  const byRecent = useMemo(
    () => [...shelf.books].sort((a, b) => lastReadOf(b) - lastReadOf(a)),
    [shelf.books, lastReadOf],
  );
  const counts = useMemo(() => {
    const c = { all: shelf.books.length, reading: 0, new: 0, done: 0 };
    shelf.books.forEach((b) => c[stateOf(progressOf(b))]++);
    return c;
  }, [shelf.books, progressOf]);
  const shown = filter === "all" ? byRecent : byRecent.filter((b) => stateOf(progressOf(b)) === filter);
  const last = byRecent.find((b) => lastReadOf(b) > 0);

  const tabs: { id: Filter; label: string }[] = [
    { id: "all", label: "All" },
    { id: "reading", label: "Reading" },
    { id: "new", label: "Not started" },
    { id: "done", label: "Finished" },
  ];

  const scrollShelf = (dir: number) =>
    shelfRef.current?.scrollBy({ left: dir * shelfRef.current.clientWidth * 0.8, behavior: "smooth" });

  const n = shelf.books.length;

  return (
    <section
      className="folder-tint rounded-[36px] p-4 sm:p-10"
      style={{ "--folder": shelf.color.base } as React.CSSProperties}
    >
      {/* top row */}
      <div className="flex items-center justify-between gap-3">
        <button
          onClick={onBack}
          className="h-10 inline-flex items-center gap-2 rounded-full bg-white/60 dark:bg-black/20 pl-3 pr-4 text-[14px] text-[var(--text)] cursor-pointer transition-colors hover:bg-white/90 dark:hover:bg-black/30"
        >
          <ArrowLeft size={17} strokeWidth={1.75} /> Library
        </button>

        {!isLoose && (
          <div ref={menuRef} className="relative">
            <button
              onClick={() => { setMenuOpen((v) => !v); setRenaming(false); setName(shelf.name); }}
              aria-label="Folder actions"
              aria-expanded={menuOpen}
              className="w-10 h-10 rounded-full grid place-items-center bg-white/60 dark:bg-black/20 text-[var(--text)] cursor-pointer hover:bg-white/90 dark:hover:bg-black/30"
            >
              <MoreHorizontal size={18} />
            </button>
            <AnimatePresence>
              {menuOpen && (
                <motion.div variants={popover} initial="hidden" animate="show" exit="exit" className={menuPanel}>
                  {renaming ? (
                    <form
                      className="p-1.5"
                      onSubmit={async (e) => {
                        e.preventDefault();
                        const next = name.trim();
                        if (next && next !== shelf.name) await renameFolder(shelf.id, next);
                        closeMenu();
                      }}
                    >
                      <label htmlFor="rename-folder" className="block text-[13px] text-[var(--text-muted)] mb-1.5">
                        Folder name
                      </label>
                      <input
                        id="rename-folder"
                        autoFocus
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                        className="w-full rounded-xl bg-black/[.05] dark:bg-white/[.06] px-3 py-2 text-[15px] text-[var(--text)] outline-none focus:ring-2 ring-[var(--text)]"
                      />
                      <button
                        type="submit"
                        disabled={!name.trim()}
                        className="mt-2 w-full rounded-xl bg-[#16150f] dark:bg-white text-white dark:text-black py-2 text-[14px] font-medium cursor-pointer disabled:opacity-40"
                      >
                        Save
                      </button>
                    </form>
                  ) : (
                    <>
                      <Item icon={<Pencil size={16} />} label="Rename" onClick={() => setRenaming(true)} />
                      <Item
                        icon={<Trash2 size={16} />}
                        label="Delete folder"
                        danger
                        onClick={async () => {
                          closeMenu();
                          await deleteFolder(shelf.id);
                        }}
                      />
                    </>
                  )}
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        )}
      </div>

      {/* reading summary */}
      {n > 0 && (
        <div className="mt-7 sm:mt-9 flex items-center gap-3 text-[var(--text)]">
          <BookOpen size={22} strokeWidth={1.6} className="shrink-0 opacity-70" />
          <div className="min-w-0 leading-snug">
            <p className="text-[15px] sm:text-[16px]">
              {counts.reading} in progress, {counts.done} finished
            </p>
            {last && (
              <p className="text-[14px] text-[var(--text-muted)] truncate">Last read: {title(last)}</p>
            )}
          </div>
        </div>
      )}

      {/* headline */}
      <h1 className="mt-6 sm:mt-8 max-w-[14ch] font-display font-bold text-[44px] sm:text-[72px] leading-[.95] tracking-[-0.045em] text-[#16150f] dark:text-white break-words">
        {isLoose ? `${plural(n, "document")} without a folder` : shelf.name}
      </h1>
      {!isLoose && (
        <p className="mt-3 text-[16px] sm:text-[18px] text-[#16150f]/70 dark:text-white/70">{plural(n, "document")}</p>
      )}

      {/* the shelf */}
      {n > 0 && (
        <div className="mt-10 sm:mt-14">
          <div className="flex items-center justify-between">
            <p className="text-[16px] sm:text-[18px] font-medium text-[var(--text)]">Recently read</p>
            {n > 3 && (
              <div className="flex items-center gap-1 text-[var(--text)]">
                <button onClick={() => scrollShelf(-1)} aria-label="Scroll shelf left" className="w-8 h-8 rounded-full grid place-items-center hover:bg-white/50 dark:hover:bg-black/20 cursor-pointer">
                  <ChevronLeft size={18} />
                </button>
                <span className="text-[14px] opacity-70 tabular-nums">{plural(n, "book")}</span>
                <button onClick={() => scrollShelf(1)} aria-label="Scroll shelf right" className="w-8 h-8 rounded-full grid place-items-center hover:bg-white/50 dark:hover:bg-black/20 cursor-pointer">
                  <ChevronRight size={18} />
                </button>
              </div>
            )}
          </div>

          <div className="relative mt-5">
            <div
              ref={shelfRef}
              className="relative z-10 flex gap-4 sm:gap-6 overflow-x-auto no-scrollbar snap-x snap-mandatory px-2 sm:px-4 pb-6 -mx-2 sm:-mx-4"
            >
              {byRecent.map((b) => (
                <button
                  key={b.id}
                  onClick={() => onOpenBook(b.id)}
                  title={title(b)}
                  aria-label={`Open ${title(b)}`}
                  className="snap-start shrink-0 w-[112px] sm:w-[148px] aspect-[2/3] cursor-pointer outline-none transition-transform duration-300 ease-[var(--ease-out-soft)] hover:-translate-y-2 focus-visible:-translate-y-2 focus-visible:ring-2 ring-[#16150f] ring-offset-2 rounded-[4px]"
                >
                  <Cover book={b} />
                </button>
              ))}
            </div>
            {/* glass ledge in front of the lower part of the covers */}
            <div aria-hidden className="pointer-events-none absolute z-20 inset-x-0 bottom-0 h-[24%] rounded-[12px] bg-white/25 dark:bg-white/[.06] backdrop-blur-[2px] border border-white/50 dark:border-white/10 shadow-[0_18px_30px_-18px_rgba(0,0,0,.35)]">
              <span className="absolute left-3 top-1/2 -translate-y-1/2 w-2.5 h-2.5 rounded-full bg-gradient-to-br from-white to-stone-300 shadow-sm" />
              <span className="absolute right-3 top-1/2 -translate-y-1/2 w-2.5 h-2.5 rounded-full bg-gradient-to-br from-white to-stone-300 shadow-sm" />
            </div>
          </div>
        </div>
      )}

      {/* filter tabs */}
      {n > 0 && (
        <div role="tablist" aria-label="Filter documents" className="mt-10 sm:mt-12 flex items-center gap-5 sm:gap-8 overflow-x-auto no-scrollbar">
          {tabs
            .filter((t) => t.id === "all" || counts[t.id] > 0)
            .map((t) => (
              <button
                key={t.id}
                role="tab"
                aria-selected={filter === t.id}
                onClick={() => setFilter(t.id)}
                className={`shrink-0 inline-flex items-center gap-2 text-[18px] sm:text-[22px] tracking-[-0.01em] cursor-pointer transition-colors ${
                  filter === t.id ? "text-[#16150f] dark:text-white font-medium" : "text-[#16150f]/50 dark:text-white/50 hover:text-[#16150f] dark:hover:text-white"
                }`}
              >
                {t.label}
                <span className="min-w-6 h-6 px-1.5 rounded-full bg-white/60 dark:bg-black/25 text-[12px] tabular-nums grid place-items-center">
                  {counts[t.id]}
                </span>
              </button>
            ))}
        </div>
      )}

      {/* the list */}
      <div className="mt-5 rounded-[28px] bg-[var(--surface)] p-5 sm:p-8 shadow-[0_1px_2px_rgba(0,0,0,.05)]">
        {n ? (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-x-10 gap-y-6">
            {shown.map((b) => (
              <DocRow key={b.id} book={b} progress={progressOf(b)} folderId={shelf.id} onOpen={() => onOpenBook(b.id)} />
            ))}
          </div>
        ) : (
          <div className="flex flex-col sm:flex-row items-center gap-5 sm:gap-8 text-center sm:text-left">
            <AssetSlot file="folder-empty.webp" className="w-40 h-40 shrink-0" />
            <div className="max-w-md">
              <p className="font-display font-semibold text-[22px] tracking-[-0.02em] text-[var(--text)]">Nothing in here yet</p>
              <p className="mt-1.5 text-[15px] leading-relaxed text-[var(--text-muted)]">
                Go back to your library, open the folder a document is in now, and choose Move to folder in the document's menu.
              </p>
            </div>
          </div>
        )}
      </div>
    </section>
  );
};

export default FolderView;
