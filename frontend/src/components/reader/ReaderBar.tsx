import React, { useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  MessageCircle,
  MoreHorizontal,
  Search,
  Highlighter,
  Sparkles,
  RefreshCw,
  Moon,
  Sun,
  Check,
  HardDriveDownload,
  CloudOff,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useShallow } from "zustand/react/shallow";
import { useAppStore } from "../../store";
import { popover } from "../../lib/motion";
import { describeIndexing } from "../../lib/indexing";

const VIEWS = [
  { id: "pdf", label: "Pages" },
  { id: "markdown", label: "Text" },
  { id: "split", label: "Both" },
] as const;

/**
 * The reader's only top bar: back to the folder, the title, and three actions.
 * Everything used less often (view, notes list, AI index, theme) lives in "More".
 */
export const ReaderBar: React.FC = () => {
  const {
    books,
    folders,
    activeBookId,
    libraryFolderId,
    isSaving,
    viewMode,
    setViewMode,
    annotationsOpen,
    setAnnotationsOpen,
    chatOpen,
    toggleChat,
    setCommandPaletteOpen,
    indexingStatus,
    startIndexing,
    pollIndexingStatus,
    darkMode,
    toggleDarkMode,
    closeBook,
    connection,
    unsavedIds,
    storedPdfs,
    keepOnDevice,
    activeMarkdown,
  } = useAppStore(
    useShallow((s) => ({
      books: s.books,
      folders: s.folders,
      activeBookId: s.activeBookId,
      libraryFolderId: s.libraryFolderId,
      isSaving: s.isSaving,
      viewMode: s.viewMode,
      setViewMode: s.setViewMode,
      annotationsOpen: s.annotationsOpen,
      setAnnotationsOpen: s.setAnnotationsOpen,
      chatOpen: s.chatOpen,
      toggleChat: s.toggleChat,
      setCommandPaletteOpen: s.setCommandPaletteOpen,
      indexingStatus: s.indexingStatus,
      startIndexing: s.startIndexing,
      pollIndexingStatus: s.pollIndexingStatus,
      darkMode: s.darkMode,
      toggleDarkMode: s.toggleDarkMode,
      closeBook: s.closeBook,
      connection: s.connection,
      unsavedIds: s.unsavedIds,
      storedPdfs: s.storedPdfs,
      keepOnDevice: s.keepOnDevice,
      activeMarkdown: s.activeMarkdown,
    })),
  );

  const [menuOpen, setMenuOpen] = useState(false);
  const [isKeeping, setIsKeeping] = useState(false);
  const aiOff = connection !== "server";
  const isKept = !!(activeBookId && storedPdfs[activeBookId]?.pinned);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setMenuOpen(false);
    document.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [menuOpen]);

  const book = books.find((b) => b.id === activeBookId);
  const backLabel =
    libraryFolderId === "__loose"
      ? "Not in a folder"
      : folders.find((f) => f.id === libraryFolderId)?.name ?? "Library";
  const index = describeIndexing(activeBookId ? indexingStatus[activeBookId] : undefined);
  const needsIndex = !aiOff && (index.phase === "none" || index.phase === "restore" || index.phase === "failed");

  return (
    <header className="h-[calc(3.5rem+var(--safe-top))] pt-[var(--safe-top)] shrink-0 z-30 flex items-center gap-1 sm:gap-3 px-2.5 sm:px-4 bg-[var(--app-bg)] border-b border-[var(--line)] select-none">
      <button
        onClick={closeBook}
        aria-label={`Back to ${backLabel}`}
        title={`Back to ${backLabel}`}
        className="w-10 h-10 shrink-0 rounded-full grid place-items-center bg-black/[.05] dark:bg-white/10 text-[var(--text)] cursor-pointer transition-colors hover:bg-black/[.09] dark:hover:bg-white/15"
      >
        <ArrowLeft size={18} strokeWidth={1.75} />
      </button>

      <div className="min-w-0 flex-1 leading-tight">
        <p className="text-[12px] text-[var(--text-muted)] truncate">{backLabel}</p>
        <p className="text-[15px] font-medium text-[var(--text)] truncate">
          {book ? book.name.replace(/\.[^/.]+$/, "") : ""}
        </p>
      </div>

      {index.phase === "processing" && (
        <span
          className="hidden sm:inline-flex items-center gap-1.5 text-[13px] tabular-nums text-[var(--text-muted)]"
          title={index.detail}
        >
          <RefreshCw size={13} className="animate-spin" /> Indexing {index.percent}%
        </span>
      )}

      <button
        onClick={() => setCommandPaletteOpen(true)}
        aria-label="Search your library"
        title="Search your library (Ctrl K)"
        className="w-10 h-10 shrink-0 rounded-full grid place-items-center text-[var(--text-muted)] cursor-pointer transition-colors hover:text-[var(--text)] hover:bg-black/[.05] dark:hover:bg-white/10"
      >
        <Search size={18} strokeWidth={1.75} />
      </button>

      <div ref={menuRef} className="relative shrink-0">
        <button
          onClick={() => {
            setMenuOpen((v) => !v);
            if (!menuOpen && activeBookId && !indexingStatus[activeBookId]) pollIndexingStatus(activeBookId);
          }}
          aria-label="More"
          aria-expanded={menuOpen}
          title="More"
          className={`relative w-10 h-10 rounded-full grid place-items-center cursor-pointer transition-colors ${
            menuOpen
              ? "bg-black/[.07] dark:bg-white/15 text-[var(--text)]"
              : "text-[var(--text-muted)] hover:text-[var(--text)] hover:bg-black/[.05] dark:hover:bg-white/10"
          }`}
        >
          <MoreHorizontal size={18} strokeWidth={1.75} />
          {needsIndex && (
            <span className="absolute top-2 right-2 w-2 h-2 rounded-full bg-[#FFA412] ring-2 ring-[var(--app-bg)]" aria-hidden />
          )}
        </button>

        <AnimatePresence>
          {menuOpen && (
            <motion.div
              variants={popover}
              initial="hidden"
              animate="show"
              exit="exit"
              className="absolute right-0 top-[calc(100%+8px)] z-50 w-72 rounded-2xl bg-[var(--surface)] border border-black/5 dark:border-white/10 shadow-[0_12px_40px_-12px_rgba(0,0,0,.3)] p-1.5"
            >
              <p className="px-3 pt-2 pb-1.5 text-[12px] text-[var(--text-muted)]">Show</p>
              <div role="radiogroup" aria-label="Show" className="mx-1.5 mb-1.5 grid grid-cols-3 gap-1 p-1 rounded-xl bg-black/[.05] dark:bg-white/[.06]">
                {VIEWS.map((v) => (
                  <button
                    key={v.id}
                    role="radio"
                    aria-checked={viewMode === v.id}
                    // The text comes from the backend, unless it has been loaded already
                    disabled={aiOff && !activeMarkdown && v.id !== "pdf"}
                    onClick={() => setViewMode(v.id)}
                    className={`h-9 rounded-lg text-[14px] cursor-pointer transition-colors disabled:opacity-40 disabled:cursor-default ${
                      viewMode === v.id
                        ? "bg-[var(--surface)] text-[var(--text)] font-medium shadow-[0_1px_2px_rgba(0,0,0,.12)]"
                        : "text-[var(--text-muted)] hover:text-[var(--text)]"
                    }`}
                  >
                    {v.label}
                  </button>
                ))}
              </div>

              <Row
                icon={<Highlighter size={17} />}
                label="Notes and highlights"
                trailing={annotationsOpen ? <Check size={15} /> : null}
                onClick={() => {
                  setAnnotationsOpen(!annotationsOpen);
                  setMenuOpen(false);
                }}
              />
              <Row
                icon={index.phase === "processing" ? <RefreshCw size={17} className="animate-spin" /> : <Sparkles size={17} />}
                label={aiOff ? "AI is paused" : index.phase === "unknown" ? "Check AI index" : index.label}
                hint={index.phase === "processing" ? `${index.percent}%` : undefined}
                title={aiOff ? "The server is off" : index.detail}
                disabled={aiOff || index.phase === "processing" || index.phase === "ready"}
                accent={needsIndex}
                onClick={() => {
                  if (!activeBookId) return;
                  if (index.phase === "unknown") pollIndexingStatus(activeBookId);
                  else startIndexing(activeBookId);
                }}
              />
              <Row
                icon={isKeeping ? <RefreshCw size={17} className="animate-spin" /> : <HardDriveDownload size={17} />}
                label={isKept ? "Kept on this device" : "Keep on this device"}
                title="Opens without a connection"
                trailing={isKept ? <Check size={15} /> : null}
                disabled={isKeeping}
                onClick={async () => {
                  if (!activeBookId) return;
                  setIsKeeping(true);
                  await keepOnDevice(activeBookId, !isKept);
                  setIsKeeping(false);
                }}
              />
              <Row
                icon={darkMode ? <Sun size={17} /> : <Moon size={17} />}
                label={darkMode ? "Light mode" : "Dark mode"}
                onClick={toggleDarkMode}
              />

              <p className="px-3 pt-2 pb-1.5 mt-1 border-t border-[var(--line)] text-[12px] text-[var(--text-muted)] flex items-center gap-2">
                {activeBookId && unsavedIds.includes(activeBookId) && !isSaving ? (
                  <>
                    <CloudOff size={13} /> Saved on this device, not in Drive yet
                  </>
                ) : isSaving ? (
                  <>
                    <RefreshCw size={12} className="animate-spin" /> Saving to Drive…
                  </>
                ) : (
                  <>
                    <span className="w-1.5 h-1.5 rounded-full bg-[#45C986]" /> Saved to Drive
                  </>
                )}
              </p>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      <button
        onClick={toggleChat}
        aria-pressed={chatOpen}
        title="AI chat"
        className="h-10 shrink-0 inline-flex items-center gap-2 rounded-full bg-[#16150f] dark:bg-white text-white dark:text-black pl-3.5 pr-4 sm:pl-4 sm:pr-5 text-[14px] font-medium cursor-pointer transition-transform active:scale-95"
      >
        <MessageCircle size={17} fill="currentColor" strokeWidth={0} />
        <span className="max-[380px]:hidden">Ask</span>
      </button>
    </header>
  );
};

const Row: React.FC<{
  icon: React.ReactNode;
  label: string;
  onClick: () => void;
  trailing?: React.ReactNode;
  hint?: string;
  title?: string;
  disabled?: boolean;
  accent?: boolean;
}> = ({ icon, label, onClick, trailing, hint, title, disabled, accent }) => (
  <button
    onClick={onClick}
    disabled={disabled}
    title={title}
    className="w-full flex items-center gap-3 rounded-xl px-3 py-2.5 text-[14px] text-left text-[var(--text)] cursor-pointer hover:bg-black/[.04] dark:hover:bg-white/[.06] disabled:cursor-default disabled:hover:bg-transparent"
  >
    <span className={accent ? "text-[#c77700] dark:text-[#FFA412]" : "text-[var(--text-muted)]"}>{icon}</span>
    <span className={`flex-1 ${disabled ? "text-[var(--text-muted)]" : ""}`}>{label}</span>
    {hint && <span className="text-[12px] tabular-nums text-[var(--text-muted)]">{hint}</span>}
    {trailing && <span className="text-[var(--text)]">{trailing}</span>}
  </button>
);

export default ReaderBar;
