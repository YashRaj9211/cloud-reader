import React, { useEffect, useCallback, useState, useMemo, lazy, Suspense } from "react";
import { ShieldAlert } from "lucide-react";
import { motion } from "motion/react";
import { useShallow } from "zustand/react/shallow";
import { useAppStore } from "../store";
import { popover } from "../lib/motion";
import ReaderBar from "./reader/ReaderBar";
import AnnotationPanel from "./AnnotationPanel";
import LibraryHome from "./library/LibraryHome";
import { ConnectionNotice } from "./ConnectionNotice";
import { useBackButton } from "../hooks/useBackButton";

// Heavy parts load as separate chunks: pdf.js with the reader, react-markdown with the
// markdown view, and chat/animation (which pull in p5) only once they are opened.
const PDFReader = lazy(() => import("./PDFReader"));
const MarkdownReader = lazy(() =>
  import("./MarkdownReader").then((m) => ({ default: m.MarkdownReader })),
);
const ChatDrawer = lazy(() =>
  import("./chat/ChatDrawer").then((m) => ({ default: m.ChatDrawer })),
);
const CommandPalette = lazy(() =>
  import("./search/CommandPalette").then((m) => ({ default: m.CommandPalette })),
);
const AnimationStudioWindow = lazy(() =>
  import("./animation/AnimationStudioWindow").then((m) => ({
    default: m.AnimationStudioWindow,
  })),
);

const ViewFallback = () => (
  <div className="w-full h-full flex items-center justify-center">
    <div className="animate-spin rounded-full h-8 w-8 border-2 border-brand border-t-transparent" />
  </div>
);

export const MainDashboard: React.FC = () => {
  const {
    books,
    activeBookId,
    activePdf,
    activeBookPage,
    syncData,
    loadLibrary,
    bookError,
    libraryFailed,
    setBookError,
    annotationsOpen,
    setAnnotationsOpen,
    chatOpen,
    animationStudioOpen,
    viewMode,
    darkMode,
    changePage,
    updateBookStats,
    indexingStatus,
    startIndexing,
    activeMarkdown,
    loadingMarkdown,
    loadBookMarkdown,
  } = useAppStore(
    useShallow((s) => ({
      books: s.books,
      activeBookId: s.activeBookId,
      activePdf: s.activePdf,
      activeBookPage: s.activeBookPage,
      syncData: s.syncData,
      loadLibrary: s.loadLibrary,
      bookError: s.bookError,
      libraryFailed: s.libraryFailed,
      setBookError: s.setBookError,
      annotationsOpen: s.annotationsOpen,
      setAnnotationsOpen: s.setAnnotationsOpen,
      chatOpen: s.chatOpen,
      animationStudioOpen: s.animationStudioOpen,
      viewMode: s.viewMode,
      darkMode: s.darkMode,
      changePage: s.changePage,
      updateBookStats: s.updateBookStats,
      indexingStatus: s.indexingStatus,
      startIndexing: s.startIndexing,
      activeMarkdown: s.activeMarkdown,
      loadingMarkdown: s.loadingMarkdown,
        loadBookMarkdown: s.loadBookMarkdown,
    })),
  );

  useBackButton();

  const currentBook = books.find((b) => b.id === activeBookId);
  const activeStats = activeBookId ? syncData.books[activeBookId] : null;

  const [selectedNoteId, setSelectedNoteId] = useState<string | null>(null);
  // The markdown view is mounted the first time it is shown, not while reading the PDF only
  const [markdownShown, setMarkdownShown] = useState(false);
  useEffect(() => {
    if (viewMode !== "pdf") setMarkdownShown(true);
  }, [viewMode]);

  const currentHighlights = useMemo(() => {
    return (activeStats?.highlights || []).map((h, idx) => ({
      ...h,
      id: h.id || `legacy-hl-${idx}-${h.page}`,
      createdAt: h.createdAt || new Date().toISOString(),
    }));
  }, [activeStats?.highlights]);

  const currentNotes = useMemo(() => {
    return (activeStats?.notes || []).map((n, idx) => ({
      ...n,
      id: n.id || `legacy-note-${idx}-${n.page}-${n.x}`,
      createdAt: n.createdAt || new Date().toISOString(),
    }));
  }, [activeStats?.notes]);

  const currentInkStrokes = useMemo(() => {
    return (activeStats?.inkStrokes || []).map((s, idx) => ({
      ...s,
      id: s.id || `legacy-ink-${idx}-${s.page}`,
      createdAt: s.createdAt || new Date().toISOString(),
    }));
  }, [activeStats?.inkStrokes]);

  const currentShapes = useMemo(() => {
    return (activeStats?.shapes || []).map((s, idx) => ({
      ...s,
      id: s.id || `legacy-shape-${idx}-${s.page}`,
      createdAt: s.createdAt || new Date().toISOString(),
    }));
  }, [activeStats?.shapes]);

  const currentTextBoxes = useMemo(() => {
    return (activeStats?.textBoxes || []).map((t, idx) => ({
      ...t,
      id: t.id || `legacy-tb-${idx}-${t.page}`,
      createdAt: t.createdAt || new Date().toISOString(),
    }));
  }, [activeStats?.textBoxes]);

  // When viewMode switches to markdown or split, load markdown if not loaded yet.
  // Re-runs when the active book finishes indexing so the view fills in by itself.
  const activeIndexState = activeBookId
    ? indexingStatus[activeBookId]?.status
    : undefined;
  useEffect(() => {
    if (
      (viewMode === "markdown" || viewMode === "split") &&
      activeBookId &&
      !activeMarkdown
    ) {
      loadBookMarkdown(activeBookId);
    }
  }, [viewMode, activeBookId, activeMarkdown, loadBookMarkdown, activeIndexState]);

  // Persist current reading progress to localStorage before user closes tab/window
  useEffect(() => {
    const handleBeforeUnload = () => {
      if (activeBookId && activeBookPage) {
        try {
          localStorage.setItem(
            `cloudreader_last_page_${activeBookId}`,
            String(activeBookPage),
          );
          localStorage.setItem(
            `cloudreader_last_time_${activeBookId}`,
            String(Date.now()),
          );
        } catch (e) {}
      }
    };
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [activeBookId, activeBookPage]);

  // Page turns are synced after a pause; leaving the tab sends what is still pending
  useEffect(() => {
    const flush = () => useAppStore.getState().flushPendingSaves();
    const onVisibility = () => {
      if (document.visibilityState === "hidden") flush();
    };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", flush);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", flush);
    };
  }, []);

  const handleChangePage = useCallback(
    (pageNumber: number) => {
      changePage(pageNumber);
    },
    [changePage],
  );

  // Saves only a page count that changed: this used to write to Drive on every open
  const handleDocumentLoad = useCallback((totalPages: number) => {
    const { activeBookId: id, syncData: sync, updateBookStats: update } = useAppStore.getState();
    if (id && (sync.books[id]?.totalPages ?? 1) !== totalPages) {
      update(id, (p) => ({ ...p, totalPages }));
    }
  }, []);

  const activeStatus = activeBookId ? indexingStatus[activeBookId] : undefined;

  const errorBanner = bookError && (
    <motion.div
      variants={popover}
      initial="hidden"
      animate="show"
      role="alert"
      className="absolute top-[calc(0.75rem+var(--safe-top))] inset-x-3 sm:top-4 mx-auto max-w-xl z-50 py-2 pl-5 pr-2 rounded-[26px] bg-[#E2433B] text-white text-[14px] flex items-center justify-between gap-3 shadow-[0_14px_40px_-14px_rgba(0,0,0,.45)]">
      <div className="flex items-center gap-2 min-w-0">
        <ShieldAlert size={15} className="shrink-0" />
        <p className="font-medium line-clamp-3" title={bookError}>{bookError}</p>
      </div>
      <button
        className="shrink-0 h-9 px-4 rounded-full bg-white/20 hover:bg-white/30 font-medium cursor-pointer transition-colors"
        onClick={() => {
          setBookError(null);
          if (libraryFailed) loadLibrary();
        }}
      >
        {libraryFailed ? "Try again" : "Dismiss"}
      </button>
    </motion.div>
  );

  // No book open: the library home fills the screen, without the reader chrome
  if (!activePdf) {
    return (
      <div className="h-dvh w-full overflow-hidden relative text-[var(--text)]">
        {errorBanner}
        <LibraryHome />
        {chatOpen && (
          <Suspense fallback={null}>
            <ChatDrawer />
          </Suspense>
        )}
        <Suspense fallback={null}>
          <CommandPalette />
        </Suspense>
      </div>
    );
  }

  return (
    <div className="h-dvh w-full flex flex-col overflow-hidden transition-colors duration-300 bg-[var(--app-bg)] text-[var(--text)] relative font-sans">
      <ReaderBar />
      <ConnectionNotice slim />

      <div className="flex-1 min-h-0 flex relative">
      {/* ── Main Viewport ── */}
      <div className="flex-1 h-full flex flex-col min-w-0 overflow-hidden relative">
        

        {/* Content Viewport */}
        <div className="flex-1 min-h-0 relative bg-[var(--app-bg)] overflow-hidden">
          {errorBanner}

          {activePdf && (
            <div className="w-full h-full flex flex-col md:flex-row overflow-hidden">
              {/* PDF Viewer Portion */}
              <div
                className={`overflow-hidden ${
                  viewMode === "pdf"
                    ? "w-full h-full"
                    : viewMode === "split"
                      ? "w-full h-1/2 md:h-full md:w-1/2 border-b md:border-b-0 md:border-r border-stone-200 dark:border-stone-800"
                      : "hidden"
                }`}
              >
                <Suspense fallback={<ViewFallback />}>
                <PDFReader
                  source={activePdf}
                  currentPage={activeBookPage}
                  onChangePage={handleChangePage}
                  highlights={currentHighlights}
                  notes={currentNotes}
                  inkStrokes={currentInkStrokes}
                  shapes={currentShapes}
                  textBoxes={currentTextBoxes}
                  onAddHighlight={(h: any) =>
                    updateBookStats(activeBookId!, (p) => {
                      const id =
                        h.id ||
                        `hl-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
                      const createdAt = h.createdAt || new Date().toISOString();
                      return {
                        ...p,
                        highlights: [...p.highlights, { ...h, id, createdAt }],
                        lastReadTime: new Date().toISOString(),
                      };
                    })
                  }
                  onDeleteHighlight={(id: string) =>
                    updateBookStats(activeBookId!, (p) => ({
                      ...p,
                      highlights: p.highlights.filter(
                        (h, idx) =>
                          (h.id || `legacy-hl-${idx}-${h.page}`) !== id,
                      ),
                      lastReadTime: new Date().toISOString(),
                    }))
                  }
                  onAddNote={(n: any) =>
                    updateBookStats(activeBookId!, (p) => {
                      const id =
                        n.id ||
                        `note-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
                      const createdAt = n.createdAt || new Date().toISOString();
                      return {
                        ...p,
                        notes: [...p.notes, { ...n, id, createdAt }],
                        lastReadTime: new Date().toISOString(),
                      };
                    })
                  }
                  onDeleteNote={(id: string) =>
                    updateBookStats(activeBookId!, (p) => ({
                      ...p,
                      notes: p.notes.filter(
                        (n, idx) =>
                          (n.id || `legacy-note-${idx}-${n.page}-${n.x}`) !==
                          id,
                      ),
                      lastReadTime: new Date().toISOString(),
                    }))
                  }
                  onAddInkStroke={(s: any) =>
                    updateBookStats(activeBookId!, (p) => {
                      const id =
                        s.id ||
                        `ink-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
                      const createdAt = s.createdAt || new Date().toISOString();
                      return {
                        ...p,
                        inkStrokes: [...p.inkStrokes, { ...s, id, createdAt }],
                        lastReadTime: new Date().toISOString(),
                      };
                    })
                  }
                  onDeleteInkStroke={(id: string) =>
                    updateBookStats(activeBookId!, (p) => ({
                      ...p,
                      inkStrokes: p.inkStrokes.filter(
                        (s, idx) =>
                          (s.id || `legacy-ink-${idx}-${s.page}`) !== id,
                      ),
                      lastReadTime: new Date().toISOString(),
                    }))
                  }
                  onAddShape={(s: any) =>
                    updateBookStats(activeBookId!, (p) => {
                      const id =
                        s.id ||
                        `shape-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
                      const createdAt = s.createdAt || new Date().toISOString();
                      return {
                        ...p,
                        shapes: [...p.shapes, { ...s, id, createdAt }],
                        lastReadTime: new Date().toISOString(),
                      };
                    })
                  }
                  onDeleteShape={(id: string) =>
                    updateBookStats(activeBookId!, (p) => ({
                      ...p,
                      shapes: p.shapes.filter(
                        (s, idx) =>
                          (s.id || `legacy-shape-${idx}-${s.page}`) !== id,
                      ),
                      lastReadTime: new Date().toISOString(),
                    }))
                  }
                  onAddTextBox={(t: any) =>
                    updateBookStats(activeBookId!, (p) => {
                      const id =
                        t.id ||
                        `tb-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
                      const createdAt = t.createdAt || new Date().toISOString();
                      return {
                        ...p,
                        textBoxes: [...p.textBoxes, { ...t, id, createdAt }],
                        lastReadTime: new Date().toISOString(),
                      };
                    })
                  }
                  onDeleteTextBox={(id: string) =>
                    updateBookStats(activeBookId!, (p) => ({
                      ...p,
                      textBoxes: p.textBoxes.filter(
                        (t, idx) =>
                          (t.id || `legacy-tb-${idx}-${t.page}`) !== id,
                      ),
                      lastReadTime: new Date().toISOString(),
                    }))
                  }
                  selectedNoteId={selectedNoteId}
                  onClearSelectedNoteId={() => setSelectedNoteId(null)}
                  onDocumentLoad={handleDocumentLoad}
                  darkMode={darkMode}
                />
                </Suspense>
              </div>

              {/* Markdown Portion */}
              <div
                className={`min-h-0 ${
                  viewMode === "markdown"
                    ? "w-full h-full"
                    : viewMode === "split"
                      ? "w-full h-1/2 md:h-full md:w-1/2"
                      : "hidden"
                }`}
              >
                {/* Mounted once first shown, then kept so switching back keeps its scroll */}
                {markdownShown && (
                  <Suspense fallback={<ViewFallback />}>
                    <MarkdownReader
                      markdown={activeMarkdown}
                      isLoading={loadingMarkdown}
                      indexingStatus={activeStatus}
                      bookTitle={currentBook?.name}
                      onStartIndexing={() =>
                        activeBookId && startIndexing(activeBookId)
                      }
                    />
                  </Suspense>
                )}
              </div>
            </div>
          )}

          {/* ── On-Demand Interactive Animation Studio Window ── */}
          {animationStudioOpen && (
            <Suspense fallback={null}>
              <AnimationStudioWindow onJumpToPage={handleChangePage} />
            </Suspense>
          )}
        </div>
      </div>

      {/* ── Annotation panel: Slide-over drawer on mobile/tablet, docked on desktop ── */}
      {annotationsOpen && activeBookId && (
        <div
          onClick={() => setAnnotationsOpen(false)}
          className="fixed inset-0 bg-black/40 backdrop-blur-xs z-40 md:hidden"
        />
      )}

      {activeBookId && (
        <div
          className={`fixed inset-y-0 right-0 z-50 md:static md:z-auto transition-transform duration-300 ease-in-out ${
            annotationsOpen ? "translate-x-0" : "translate-x-full md:hidden"
          }`}
        >
          <AnnotationPanel
            highlights={currentHighlights}
            notes={currentNotes}
            inkStrokes={currentInkStrokes}
            shapes={currentShapes}
            textBoxes={currentTextBoxes}
            onPageSelect={(pageNumber: number, noteId?: string) => {
              handleChangePage(pageNumber);
              if (noteId) {
                setSelectedNoteId(noteId);
              }
            }}
            onDeleteHighlight={(id: string) =>
              updateBookStats(activeBookId, (p) => ({
                ...p,
                highlights: p.highlights.filter(
                  (h, idx) => (h.id || `legacy-hl-${idx}-${h.page}`) !== id,
                ),
                lastReadTime: new Date().toISOString(),
              }))
            }
            onDeleteNote={(id: string) =>
              updateBookStats(activeBookId, (p) => ({
                ...p,
                notes: p.notes.filter(
                  (n, idx) =>
                    (n.id || `legacy-note-${idx}-${n.page}-${n.x}`) !== id,
                ),
                lastReadTime: new Date().toISOString(),
              }))
            }
            onDeleteInkStroke={(id: string) =>
              updateBookStats(activeBookId, (p) => ({
                ...p,
                inkStrokes: p.inkStrokes.filter(
                  (s, idx) => (s.id || `legacy-ink-${idx}-${s.page}`) !== id,
                ),
                lastReadTime: new Date().toISOString(),
              }))
            }
            onDeleteShape={(id: string) =>
              updateBookStats(activeBookId, (p) => ({
                ...p,
                shapes: p.shapes.filter(
                  (s, idx) => (s.id || `legacy-shape-${idx}-${s.page}`) !== id,
                ),
                lastReadTime: new Date().toISOString(),
              }))
            }
            onDeleteTextBox={(id: string) =>
              updateBookStats(activeBookId, (p) => ({
                ...p,
                textBoxes: p.textBoxes.filter(
                  (t, idx) => (t.id || `legacy-tb-${idx}-${t.page}`) !== id,
                ),
                lastReadTime: new Date().toISOString(),
              }))
            }
            darkMode={darkMode}
            onClose={() => setAnnotationsOpen(false)}
          />
        </div>
      )}

      </div>

      {/* ── Collapsible AI Chat Assistant Drawer ── */}
      {chatOpen && (
        <Suspense fallback={null}>
          <ChatDrawer />
        </Suspense>
      )}

      {/* ── Global Semantic Search Modal (Cmd+K); stays mounted for its shortcut ── */}
      <Suspense fallback={null}>
        <CommandPalette />
      </Suspense>
    </div>
  );
};

export default MainDashboard;
