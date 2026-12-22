import React, { useRef, useState, useMemo } from "react";
import {
  FileText,
  Trash2,
  Search,
  UploadCloud,
  User,
  LogOut,
  Moon,
  Sun,
  Flame,
  X,
  Folder as FolderIcon,
  Sparkles,
  Layers,
  StickyNote,
  RefreshCw,
  AlertCircle,
  MoreVertical,
  DatabaseZap,
  ChevronDown,
  ChevronRight,
  Download,
  ExternalLink,
  BookOpen,
  Loader2,
} from "lucide-react";
import { motion } from "motion/react";
import { useShallow } from "zustand/react/shallow";
import { useAppStore } from "../store";
import { spring, stagger, listItem } from "../lib/motion";
import { FolderTree } from "./folders/FolderTree";
import { describeIndexing } from "../lib/indexing";
import { Button } from "./ui/Button";

export interface DocumentSidebarProps {
  onClose?: () => void;
}

export const DocumentSidebar: React.FC<DocumentSidebarProps> = ({
  onClose,
}) => {
  const {
    books,
    activeBookId,
    activeBookPage,
    syncData,
    selectBook,
    uploadBook,
    deleteBook,
    user,
    logout,
    darkMode,
    toggleDarkMode,
    activeSidebarTab,
    setActiveSidebarTab,
    activeFolderId,
    indexingStatus,
    startIndexing,
    unindexBook,
    pollIndexingStatus,
    driveNotes,
    loadingDriveNotes,
    loadDriveNotes,
    changePage,
  } = useAppStore(
    useShallow((s) => ({
      books: s.books,
      activeBookId: s.activeBookId,
      activeBookPage: s.activeBookPage,
      syncData: s.syncData,
      selectBook: s.selectBook,
      uploadBook: s.uploadBook,
      deleteBook: s.deleteBook,
      user: s.user,
      logout: s.logout,
      darkMode: s.darkMode,
      toggleDarkMode: s.toggleDarkMode,
      activeSidebarTab: s.activeSidebarTab,
      setActiveSidebarTab: s.setActiveSidebarTab,
      activeFolderId: s.activeFolderId,
      indexingStatus: s.indexingStatus,
      startIndexing: s.startIndexing,
      unindexBook: s.unindexBook,
      pollIndexingStatus: s.pollIndexingStatus,
      driveNotes: s.driveNotes,
      loadingDriveNotes: s.loadingDriveNotes,
      loadDriveNotes: s.loadDriveNotes,
      changePage: s.changePage,
    })),
  );

  const [searchQuery, setSearchQuery] = useState("");

  // All sticky notes of the library, newest first. They come with the library itself.
  const stickyNotes = useMemo(
    () =>
      books
        .flatMap((book) =>
          (syncData.books[book.id]?.notes || []).map((note) => ({
            ...note,
            bookId: book.id,
            bookTitle: book.name.replace(/\.[^/.]+$/, ""),
          })),
        )
        .sort((a, b) => (b.createdAt || "").localeCompare(a.createdAt || "")),
    [books, syncData.books],
  );
  const activeBook = books.find((b) => b.id === activeBookId);
  const [isDragging, setIsDragging] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [openMenuBookId, setOpenMenuBookId] = useState<string | null>(null);
  const [expandedNoteFolders, setExpandedNoteFolders] = useState<Record<string, boolean>>({});

  const toggleNoteFolder = (folderId: string) => {
    setExpandedNoteFolders((prev) => ({
      ...prev,
      [folderId]: prev[folderId] === undefined ? false : !prev[folderId],
    }));
  };

  // Filter books by active folder and search query
  const filteredBooks = books.filter((book) => {
    const matchesSearch = book.name
      .toLowerCase()
      .includes(searchQuery.toLowerCase());
    const matchesFolder = activeFolderId
      ? book.directoryId === activeFolderId
      : true;
    return matchesSearch && matchesFolder;
  });

  const triggerUpload = async (file: File) => {
    if (file.type !== "application/pdf" && !file.name.endsWith(".pdf")) {
      setUploadError("Only PDF files are supported.");
      return;
    }
    setUploadError(null);
    setUploading(true);
    try {
      await uploadBook(file);
    } catch (err: any) {
      console.error(err);
      setUploadError(err.message || "Error uploading file.");
    } finally {
      setUploading(false);
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files[0]) {
      await triggerUpload(e.target.files[0]);
    }
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(true);
  };

  const handleDragLeave = () => {
    setIsDragging(false);
  };

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    if (e.dataTransfer.files && e.dataTransfer.files[0]) {
      await triggerUpload(e.dataTransfer.files[0]);
    }
  };

  const formatSize = (bytes?: number) => {
    if (!bytes) return "0 B";
    const k = 1024;
    const sizes = ["B", "KB", "MB", "GB"];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + " " + sizes[i];
  };

  return (
    <div className="w-full sm:w-72 md:w-[17.5rem] h-full flex flex-col bg-[var(--surface-muted)] border-r border-[var(--line)] overflow-hidden text-[var(--text)] select-none">
      {/* Top Header: Minimal Library title & actions */}
      <div className="h-11 px-4 border-b border-[var(--line)] flex items-center justify-between shrink-0">
        <div className="flex items-center gap-2">
          <span className="font-display font-semibold text-[15px] tracking-tight text-[var(--text)]">
            Documents
          </span>
          <span className="text-[11px] text-stone-400">
            {books.length}
          </span>
        </div>

        <div className="flex items-center gap-1">
          {/* Subtle upload button */}
          <button
            onClick={() => fileInputRef.current?.click()}
            title="Upload PDF"
            className="p-1.5 rounded-lg text-stone-500 hover:text-brand hover:bg-stone-100 dark:hover:bg-stone-800 transition-colors"
          >
            <UploadCloud size={16} />
          </button>
          <input
            type="file"
            ref={fileInputRef}
            onChange={handleFileChange}
            accept=".pdf"
            className="hidden"
          />

          <button
            onClick={toggleDarkMode}
            title={darkMode ? "Switch to Light Mode" : "Switch to Dark Mode"}
            className="p-1.5 rounded-lg text-stone-400 hover:text-stone-700 dark:hover:text-stone-200 transition-colors"
          >
            {darkMode ? <Sun size={15} /> : <Moon size={15} />}
          </button>

          {onClose && (
            <button
              onClick={onClose}
              className="p-1.5 rounded-lg md:hidden text-stone-400 hover:text-stone-800 dark:hover:text-stone-200"
              title="Close library"
            >
              <X size={16} />
            </button>
          )}
        </div>
      </div>

      {/* Minimal Tabs: Files | Folders | Notes */}
      <div className="flex items-stretch px-2 border-b border-[var(--line)] text-xs">
        <button
          onClick={() => setActiveSidebarTab("documents")}
          className={`relative flex-1 py-2.5 text-center text-[13px] font-medium transition-colors ${
            activeSidebarTab === "documents"
              ? "text-brand"
              : "text-stone-400 hover:text-stone-700 dark:hover:text-stone-300"
          }`}
        >
          {activeSidebarTab === "documents" && (
            <motion.span
              layoutId="sidebar-tab"
              transition={spring.snappy}
              className="absolute inset-x-0 bottom-0 h-0.5 bg-brand"
            />
          )}
          <span className="relative z-10">Files</span>
        </button>
        <button
          onClick={() => setActiveSidebarTab("folders")}
          className={`relative flex-1 py-2.5 text-center text-[13px] font-medium transition-colors ${
            activeSidebarTab === "folders"
              ? "text-brand"
              : "text-stone-400 hover:text-stone-700 dark:hover:text-stone-300"
          }`}
        >
          {activeSidebarTab === "folders" && (
            <motion.span
              layoutId="sidebar-tab"
              transition={spring.snappy}
              className="absolute inset-x-0 bottom-0 h-0.5 bg-brand"
            />
          )}
          <span className="relative z-10">Folders</span>
        </button>
        <button
          onClick={() => setActiveSidebarTab("notes")}
          className={`relative flex-1 py-2.5 text-center text-[13px] font-medium transition-colors ${
            activeSidebarTab === "notes"
              ? "text-brand"
              : "text-stone-400 hover:text-stone-700 dark:hover:text-stone-300"
          }`}
        >
          {activeSidebarTab === "notes" && (
            <motion.span
              layoutId="sidebar-tab"
              transition={spring.snappy}
              className="absolute inset-x-0 bottom-0 h-0.5 bg-brand"
            />
          )}
          <span className="relative z-10">Notes</span>
        </button>
      </div>

      {/* Tab Content 1: Documents list */}
      {activeSidebarTab === "documents" && (
        <>
          {/* Subtle Search bar */}
          <div className="px-4 py-3 border-b border-[var(--line)]">
            <div className="relative">
              <Search
                className="absolute left-3 top-[9px] text-stone-400"
                size={13}
              />
              <input
                type="text"
                placeholder="Filter files…"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full bg-[var(--surface)] rounded-md pl-8 pr-3 h-8 text-xs text-stone-900 dark:text-stone-100 placeholder-stone-400 focus:outline-none focus:bg-white dark:focus:bg-stone-800 border border-transparent focus:border-stone-200 dark:focus:border-stone-700 transition-all"
              />
            </div>
            {uploadError && (
              <p className="mt-1 text-[10px] text-red-500 font-medium">
                {uploadError}
              </p>
            )}
          </div>

          {/* Book List */}
          <motion.div
            key={`${activeFolderId}-${searchQuery === "" ? "all" : "f"}`}
            variants={stagger()}
            initial="hidden"
            animate="show"
            className="flex-1 overflow-y-auto"
          >
            {filteredBooks.length === 0 ? (
              <div className="py-10 text-center flex flex-col items-center justify-center">
                <FileText
                  size={22}
                  className="text-stone-300 dark:text-stone-700 mb-1"
                />
                <p className="text-xs text-stone-400 font-medium">
                  No files found
                </p>
              </div>
            ) : (
              filteredBooks.map((book) => {
                const isActive = book.id === activeBookId;
                const currentPage = isActive 
                  ? activeBookPage 
                  : (syncData?.books?.[book.id]?.currentPage || book.currentPage || 1);
                const totalPages = syncData.books[book.id]?.totalPages || book.totalPages || 1;
                const percent = Math.min(
                  100,
                  Math.max(0, Math.round((currentPage / totalPages) * 100)),
                );

                const indexing = describeIndexing(indexingStatus[book.id]);

                return (
                  <motion.div
                    key={book.id}
                    variants={listItem}
                    whileTap={{ scale: 0.985 }}
                    onClick={() => selectBook(book.id)}
                    className={`group relative pl-4 pr-2 py-3 cursor-pointer flex items-center justify-between gap-2 border-b border-[var(--line)] transition-colors ${
                      isActive
                        ? "bg-[var(--surface)]"
                        : "hover:bg-[var(--surface-hover)]"
                    }`}
                  >
                    {isActive && (
                      <motion.span
                        layoutId="book-active-bar"
                        transition={spring.panel}
                        className="absolute left-0 top-3 bottom-3 w-[3px] rounded-r bg-[var(--text)]"
                      />
                    )}
                    <div className="min-w-0 flex-1">
                      <div
                        className={`text-[14px] font-medium leading-snug truncate ${isActive ? "text-[var(--text)]" : "text-stone-700 dark:text-stone-300"}`}
                        title={book.name}
                      >
                        {book.name.replace(/\.[^/.]+$/, "")}
                      </div>
                      <div className={`text-[12px] truncate mt-0.5 text-[var(--text-muted)] tabular-nums`}>
                        {totalPages > 1 ? `${totalPages} pages` : "PDF"}
                        {indexing.phase === "ready" && " · AI"}
                        {indexing.phase === "processing" && ` · indexing ${indexing.percent}%`}
                        {indexing.phase === "restore" && <span title={indexing.detail}> · index outdated</span>}
                        {indexing.phase === "failed" && <span className="text-rose-500" title={indexing.detail}> · index failed</span>}
                      </div>
                      <div className="h-[3px] mt-2 rounded-full bg-black/[.06] dark:bg-white/10 overflow-hidden">
                        <div className="h-full rounded-full bg-[var(--text)]/70 transition-[width] duration-500" style={{ width: `${percent}%` }} />
                      </div>
                    </div>

                    <div className="flex items-center gap-0 shrink-0">
                      <span className="text-[11px] text-stone-400 tabular-nums pr-1" title={`${percent}% read`}>
                        {currentPage}
                      </span>

                      {/* Three-dot context menu */}
                      <div className="relative -mr-1">
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            const nextOpen = openMenuBookId === book.id ? null : book.id;
                            setOpenMenuBookId(nextOpen);
                            if (nextOpen && !indexingStatus[book.id]) {
                              pollIndexingStatus(book.id);
                            }
                          }}
                          className={`p-1 rounded text-stone-400 hover:text-stone-700 dark:hover:text-stone-200 hover:bg-stone-200/60 dark:hover:bg-stone-700/60 transition-all opacity-100 ${
                            openMenuBookId === book.id
                              ? "bg-stone-200/60 dark:bg-stone-700/60 text-stone-700 dark:text-stone-200"
                              : ""
                          }`}
                          title="More options"
                        >
                          <MoreVertical size={13} />
                        </button>

                        {openMenuBookId === book.id && (
                          <>
                            {/* Dismiss backdrop */}
                            <div
                              className="fixed inset-0 z-40"
                              onClick={(e) => {
                                e.stopPropagation();
                                setOpenMenuBookId(null);
                              }}
                            />
                            {/* Context Menu Dropdown */}
                            <div
                              className="absolute right-0 top-full mt-1 w-36 py-1 bg-white dark:bg-stone-850 rounded-lg shadow-xl border border-stone-200/90 dark:border-stone-700/90 z-50 text-xs animate-in fade-in zoom-in-95 duration-100"
                              onClick={(e) => e.stopPropagation()}
                            >
                              {indexing.phase === "ready" ? (
                                <button
                                  onClick={() => {
                                    setOpenMenuBookId(null);
                                    unindexBook(book.id);
                                  }}
                                  className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-stone-100 dark:hover:bg-stone-800 text-stone-700 dark:text-stone-200 transition-colors"
                                >
                                  <DatabaseZap
                                    size={13}
                                    className="text-stone-400 shrink-0"
                                  />
                                  <span>Remove from Index</span>
                                </button>
                              ) : (
                                <button
                                  disabled={indexing.phase === "processing"}
                                  title={indexing.detail}
                                  onClick={() => {
                                    setOpenMenuBookId(null);
                                    startIndexing(book.id);
                                  }}
                                  className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-stone-100 dark:hover:bg-stone-800 text-stone-700 dark:text-stone-200 transition-colors"
                                >
                                  <Sparkles
                                    size={13}
                                    className="text-brand shrink-0"
                                  />
                                  <span>
                                    {indexing.phase === "unknown" ? "Index for AI" : indexing.label}
                                  </span>
                                </button>
                              )}

                              <div className="h-px bg-stone-100 dark:bg-stone-750 my-0.5" />

                              <button
                                onClick={() => {
                                  setOpenMenuBookId(null);
                                  deleteBook(book.id);
                                }}
                                className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-red-500/10 text-red-600 dark:text-red-400 transition-colors"
                              >
                                <Trash2 size={13} className="shrink-0" />
                                <span>Delete</span>
                              </button>
                            </div>
                          </>
                        )}
                      </div>
                    </div>
                  </motion.div>
                );
              })
            )}
          </motion.div>
        </>
      )}

      {/* Tab Content 2: Folder Tree */}
      {activeSidebarTab === "folders" && (
        <div className="flex-1 overflow-y-auto px-2 py-2">
          <FolderTree onSelectFolder={() => setActiveSidebarTab("documents")} />
        </div>
      )}

      {/* Tab Content 3: Document AI Notes & Sticky Notes */}
      {activeSidebarTab === "notes" && (
        <div className="flex-1 overflow-y-auto p-3 space-y-4 text-xs">
          {/* Section 1: AI Generated Notes by Document */}
          <div className="space-y-2">
            <div className="flex items-center justify-between px-1">
              <span className="text-[12px] font-medium text-[var(--text-muted)]">
                Document Notes (AI)
              </span>
              <button
                onClick={() => loadDriveNotes()}
                disabled={loadingDriveNotes}
                title="Refresh notes from Google Drive"
                className="p-1 rounded text-stone-400 hover:text-brand hover:bg-stone-100 dark:hover:bg-stone-800 transition-colors"
              >
                <RefreshCw size={12} className={loadingDriveNotes ? "animate-spin text-brand" : ""} />
              </button>
            </div>

            {loadingDriveNotes && driveNotes.length === 0 ? (
              <div className="flex items-center justify-center py-6 text-stone-400 gap-2">
                <Loader2 size={16} className="animate-spin text-brand" />
                <span className="text-xs">Loading notes from Drive…</span>
              </div>
            ) : driveNotes.length === 0 ? (
              <div className="text-center py-6 px-3 bg-stone-50 dark:bg-stone-850/50 rounded-xl border border-dashed border-stone-200 dark:border-stone-800 text-stone-400">
                <Sparkles className="w-5 h-5 mx-auto mb-1.5 text-stone-300 dark:text-stone-600" />
                <p className="font-medium text-stone-600 dark:text-stone-300 mb-0.5">No document notes yet</p>
                <p className="text-[11px] text-stone-400 dark:text-stone-500">
                  Ask the AI assistant in Chat to create revision notes for any document!
                </p>
              </div>
            ) : (
              <div className="space-y-1.5">
                {driveNotes.map((group) => {
                  const isExpanded = expandedNoteFolders[group.folder_id] !== false; // default expanded
                  return (
                    <div
                      key={group.folder_id}
                      className="rounded-xl border border-stone-200/70 dark:border-stone-800 bg-stone-50/50 dark:bg-stone-850/40 overflow-hidden"
                    >
                      {/* Document Folder Accordion Header */}
                      <button
                        onClick={() => toggleNoteFolder(group.folder_id)}
                        className="w-full px-2.5 py-2 flex items-center justify-between gap-2 hover:bg-stone-100 dark:hover:bg-stone-800/60 transition-colors text-left"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          {isExpanded ? (
                            <ChevronDown size={14} className="text-stone-400 shrink-0" />
                          ) : (
                            <ChevronRight size={14} className="text-stone-400 shrink-0" />
                          )}
                          <FolderIcon size={14} className="text-brand shrink-0" />
                          <span className="font-semibold text-stone-800 dark:text-stone-200 text-xs truncate">
                            {group.document_name}
                          </span>
                        </div>
                        <span className="text-[10px] font-mono text-stone-400 bg-stone-200/60 dark:bg-stone-800 px-1.5 py-0.5 rounded-full shrink-0">
                          {group.notes.length}
                        </span>
                      </button>

                      {/* Notes Inside Document Folder */}
                      {isExpanded && (
                        <div className="p-1.5 pt-0 space-y-1">
                          {group.notes.length === 0 ? (
                            <p className="text-[11px] text-stone-400 italic px-6 py-2">
                              No notes in this folder
                            </p>
                          ) : (
                            group.notes.map((note) => (
                              <div
                                key={note.id}
                                className="group p-2 rounded-lg bg-white dark:bg-stone-900 border border-stone-200/60 dark:border-stone-800 hover:border-brand/40 hover:shadow-xs transition-all flex items-center justify-between gap-2"
                              >
                                <div
                                  onClick={() => selectBook(note.id)}
                                  className="min-w-0 flex-1 cursor-pointer"
                                  title={`Open "${note.title}" in reader`}
                                >
                                  <div className="flex items-center gap-1.5">
                                    <FileText size={13} className="text-emerald-500 shrink-0" />
                                    <span className="font-medium text-stone-800 dark:text-stone-200 truncate group-hover:text-brand transition-colors text-xs">
                                      {note.title}
                                    </span>
                                  </div>
                                  <div className="text-[10px] text-stone-400 flex items-center gap-1.5 mt-0.5 pl-4">
                                    {note.size ? <span>{formatSize(note.size)}</span> : null}
                                    {note.created_time && (
                                      <>
                                        <span>•</span>
                                        <span>{new Date(note.created_time).toLocaleDateString()}</span>
                                      </>
                                    )}
                                  </div>
                                </div>

                                <div className="flex items-center gap-1 shrink-0">
                                  {/* Open in reader button */}
                                  <button
                                    onClick={() => selectBook(note.id)}
                                    title="Open note in reader"
                                    className="p-1 rounded text-stone-400 hover:text-brand hover:bg-stone-100 dark:hover:bg-stone-800 transition-colors"
                                  >
                                    <BookOpen size={13} />
                                  </button>

                                  {/* Open in Google Drive */}
                                  {note.web_view_link && (
                                    <a
                                      href={note.web_view_link}
                                      target="_blank"
                                      rel="noreferrer"
                                      title="Open in Google Drive"
                                      className="p-1 rounded text-stone-400 hover:text-blue-500 hover:bg-stone-100 dark:hover:bg-stone-800 transition-colors"
                                    >
                                      <ExternalLink size={13} />
                                    </a>
                                  )}
                                </div>
                              </div>
                            ))
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Section 2: Page Sticky Notes */}
          <div className="space-y-2 pt-2 border-t border-stone-200/50 dark:border-stone-800/50">
            <div className="text-[12px] font-medium text-[var(--text-muted)] px-1">
              Sticky Notes ({stickyNotes.length})
            </div>
            {stickyNotes.length === 0 ? (
              <p className="text-stone-400 text-center py-4 text-xs">
                No sticky notes added yet. Click Sticky Note while viewing any page to annotate!
              </p>
            ) : (
              stickyNotes.map((note) => (
                <div
                  key={`${note.bookId}-${note.id}`}
                  onClick={() => {
                    selectBook(note.bookId);
                    changePage(note.page);
                  }}
                  className="p-2.5 rounded-lg border border-stone-200 dark:border-stone-800 bg-amber-500/10 hover:border-amber-500 cursor-pointer transition-colors"
                >
                  <div className="flex items-center justify-between text-[10px] font-medium text-amber-600 dark:text-amber-400 mb-1">
                    <span className="truncate">{note.bookTitle}</span>
                    <span>Page {note.page}</span>
                  </div>
                  <p className="text-stone-700 dark:text-stone-200 line-clamp-2">
                    {note.text}
                  </p>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* User Session Profile Footer */}
    </div>
  );
};

export default DocumentSidebar;
