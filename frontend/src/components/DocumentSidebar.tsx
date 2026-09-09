import React, { useRef, useState } from "react";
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
import { useAppStore } from "../store";
import { FolderTree } from "./folders/FolderTree";
import { IndexingProgressBar } from "./common/IndexingProgressBar";
import { Button } from "./ui/Button";
import { BookLoader, BookAsciiIcon } from "./ui/BookLoader";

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
    globalNotes,
    driveNotes,
    loadingDriveNotes,
    loadDriveNotes,
    changePage,
  } = useAppStore();

  const [searchQuery, setSearchQuery] = useState("");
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
    <div className="w-full sm:w-72 md:w-72 h-full flex flex-col border-r border-stone-200/60 dark:border-stone-800/60 bg-white/95 dark:bg-stone-900/95 backdrop-blur-xl text-stone-900 dark:text-stone-100 select-none">
      {/* Top Header: Minimal Library title & actions */}
      <div className="px-4 py-3 border-b border-stone-200/50 dark:border-stone-800/50 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <span className="text-xs font-semibold uppercase tracking-wider text-stone-400">
            Library
          </span>
          <span className="text-[10px] font-mono text-stone-400 bg-stone-100 dark:bg-stone-800 px-1.5 py-0.5 rounded-full">
            {books.length}
          </span>
        </div>

        <div className="flex items-center gap-1">
          {/* Subtle upload button */}
          <button
            onClick={() => fileInputRef.current?.click()}
            title="Upload PDF"
            className="p-1.5 rounded-lg text-stone-500 hover:text-[#fa5d19] hover:bg-stone-100 dark:hover:bg-stone-800 transition-colors"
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
      <div className="flex items-center px-3 pt-2 pb-1 gap-1 border-b border-stone-200/40 dark:border-stone-800/40 text-xs">
        <button
          onClick={() => setActiveSidebarTab("documents")}
          className={`flex-1 py-1 px-2 rounded-lg text-center font-medium transition-all ${
            activeSidebarTab === "documents"
              ? "bg-stone-200/60 dark:bg-stone-800 text-stone-900 dark:text-white"
              : "text-stone-400 hover:text-stone-700 dark:hover:text-stone-300"
          }`}
        >
          Files
        </button>
        <button
          onClick={() => setActiveSidebarTab("folders")}
          className={`flex-1 py-1 px-2 rounded-lg text-center font-medium transition-all ${
            activeSidebarTab === "folders"
              ? "bg-stone-200/60 dark:bg-stone-800 text-stone-900 dark:text-white"
              : "text-stone-400 hover:text-stone-700 dark:hover:text-stone-300"
          }`}
        >
          Folders
        </button>
        <button
          onClick={() => setActiveSidebarTab("notes")}
          className={`flex-1 py-1 px-2 rounded-lg text-center font-medium transition-all ${
            activeSidebarTab === "notes"
              ? "bg-stone-200/60 dark:bg-stone-800 text-stone-900 dark:text-white"
              : "text-stone-400 hover:text-stone-700 dark:hover:text-stone-300"
          }`}
        >
          Notes
        </button>
      </div>

      {/* Tab Content 1: Documents list */}
      {activeSidebarTab === "documents" && (
        <>
          {/* Subtle Search bar */}
          <div className="px-3 pt-2.5 pb-1">
            <div className="relative">
              <Search
                className="absolute left-2.5 top-2 text-stone-400"
                size={13}
              />
              <input
                type="text"
                placeholder="Filter files…"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full bg-stone-100/70 dark:bg-stone-800/50 rounded-lg pl-7 pr-3 py-1.5 text-xs text-stone-900 dark:text-stone-100 placeholder-stone-400 focus:outline-none focus:bg-white dark:focus:bg-stone-800 border border-transparent focus:border-stone-200 dark:focus:border-stone-700 transition-all"
              />
            </div>
            {uploadError && (
              <p className="mt-1 text-[10px] text-red-500 font-medium">
                {uploadError}
              </p>
            )}
          </div>

          {/* Book List */}
          <div className="flex-1 overflow-y-auto px-2 py-1 space-y-0.5">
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
                const totalPages = book.totalPages || 1;
                const percent = Math.min(
                  100,
                  Math.max(0, Math.round((currentPage / totalPages) * 100)),
                );

                // SVG Circle Progress calculation (radius = 9, circumference = 2 * PI * 9 ~= 56.55)
                const radius = 9;
                const circumference = 2 * Math.PI * radius;
                const strokeDashoffset =
                  circumference - (percent / 100) * circumference;

                const bookStatus = indexingStatus[book.id];
                const status = bookStatus?.status;

                return (
                  <div
                    key={book.id}
                    onClick={() => selectBook(book.id)}
                    className={`group px-2.5 py-2 rounded-lg cursor-pointer flex items-center justify-between gap-2 transition-all ${
                      isActive
                        ? "bg-stone-200/70 dark:bg-stone-800 text-stone-900 dark:text-white font-medium"
                        : "text-stone-600 dark:text-stone-400 hover:bg-stone-100/80 dark:hover:bg-stone-850 hover:text-stone-900 dark:hover:text-stone-200"
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0 flex-1">
                      <FileText
                        size={14}
                        className={`shrink-0 ${isActive ? "text-[#fa5d19]" : "text-stone-400"}`}
                      />
                      <span className="text-xs truncate" title={book.name}>
                        {book.name.replace(/\.[^/.]+$/, "")}
                      </span>
                    </div>

                    <div className="flex items-center gap-0 shrink-0">
                      {/* Reading progress: Circular progress + page fraction */}
                      <div className="flex items-center gap-1 text-[10px] font-mono text-stone-400 group-hover:text-stone-600 dark:group-hover:text-stone-300 transition-colors">
                        {book.totalPages && book.totalPages > 1 && (
                          <span className="hidden sm:inline-block">
                            {currentPage}/{totalPages}
                          </span>
                        )}

                        {/* Circular Progress Gauge */}
                        <div
                          className="relative w-5 h-5 flex items-center justify-center"
                          title={`${percent}% read (${currentPage}/${totalPages} pages)`}
                        >
                          <svg
                            className="w-5 h-5 -rotate-90 transform"
                            viewBox="0 0 24 24"
                          >
                            {/* Track */}
                            <circle
                              cx="12"
                              cy="12"
                              r={radius}
                              stroke="currentColor"
                              strokeWidth="2.5"
                              fill="none"
                              className="text-stone-200 dark:text-stone-700/60"
                            />
                            {/* Fill */}
                            <circle
                              cx="12"
                              cy="12"
                              r={radius}
                              stroke="currentColor"
                              strokeWidth="2.5"
                              strokeDasharray={circumference}
                              strokeDashoffset={strokeDashoffset}
                              strokeLinecap="round"
                              fill="none"
                              className={
                                isActive
                                  ? "text-[#fa5d19]"
                                  : "text-stone-400 dark:text-stone-500"
                              }
                            />
                          </svg>
                          <span className="absolute text-[7.5px] font-mono font-medium leading-none">
                            {percent}
                          </span>
                        </div>
                      </div>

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
                              {status === "INDEXED" ? (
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
                                  onClick={() => {
                                    setOpenMenuBookId(null);
                                    startIndexing(book.id);
                                  }}
                                  className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-stone-100 dark:hover:bg-stone-800 text-stone-700 dark:text-stone-200 transition-colors"
                                >
                                  <Sparkles
                                    size={13}
                                    className="text-[#fa5d19] shrink-0"
                                  />
                                  <span>
                                    {status === "PROCESSING"
                                      ? "Indexing in progress…"
                                      : "Index for AI"}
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
                  </div>
                );
              })
            )}
          </div>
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
              <span className="text-[10px] font-semibold text-stone-400 uppercase tracking-wider">
                Document Notes (AI)
              </span>
              <button
                onClick={() => loadDriveNotes()}
                disabled={loadingDriveNotes}
                title="Refresh notes from Google Drive"
                className="p-1 rounded text-stone-400 hover:text-[#fa5d19] hover:bg-stone-100 dark:hover:bg-stone-800 transition-colors"
              >
                <RefreshCw size={12} className={loadingDriveNotes ? "animate-spin text-[#fa5d19]" : ""} />
              </button>
            </div>

            {loadingDriveNotes && driveNotes.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-6 text-stone-400 gap-2">
                <BookLoader
                  size="xs"
                  color="brand"
                  text="Loading notes from Drive…"
                  showGlow
                  progress={true}
                />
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
                          <FolderIcon size={14} className="text-[#fa5d19] shrink-0" />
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
                                className="group p-2 rounded-lg bg-white dark:bg-stone-900 border border-stone-200/60 dark:border-stone-800 hover:border-[#fa5d19]/40 hover:shadow-xs transition-all flex items-center justify-between gap-2"
                              >
                                <div
                                  onClick={() => selectBook(note.id)}
                                  className="min-w-0 flex-1 cursor-pointer"
                                  title={`Open "${note.title}" in reader`}
                                >
                                  <div className="flex items-center gap-1.5">
                                    <FileText size={13} className="text-emerald-500 shrink-0" />
                                    <span className="font-medium text-stone-800 dark:text-stone-200 truncate group-hover:text-[#fa5d19] transition-colors text-xs">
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
                                    className="p-1 rounded text-stone-400 hover:text-[#fa5d19] hover:bg-stone-100 dark:hover:bg-stone-800 transition-colors"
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
            <div className="text-[10px] font-semibold text-stone-400 uppercase tracking-wider px-1">
              Sticky Notes ({globalNotes.length})
            </div>
            {globalNotes.length === 0 ? (
              <p className="text-stone-400 text-center py-4 text-xs">
                No sticky notes added yet. Click Sticky Note while viewing any page to annotate!
              </p>
            ) : (
              globalNotes.map((note) => (
                <div
                  key={note.id}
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
      {user && (
        <div className="px-3 py-2.5 border-t border-stone-200/50 dark:border-stone-800/50 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            {user.picture ? (
              <img
                src={user.picture}
                alt={user.name || "Avatar"}
                referrerPolicy="no-referrer"
                className="w-7 h-7 rounded-full object-cover ring-1 ring-stone-200 dark:ring-stone-700 shrink-0"
              />
            ) : (
              <div className="w-7 h-7 rounded-full bg-[#fa5d19] flex items-center justify-center text-white text-xs font-semibold shrink-0">
                <User size={13} />
              </div>
            )}

            <div className="min-w-0">
              <p className="text-xs font-medium truncate text-stone-800 dark:text-stone-200">
                {user.name || "User"}
              </p>
            </div>
          </div>

          <button
            onClick={logout}
            className="p-1.5 rounded-lg text-stone-400 hover:text-red-500 hover:bg-stone-100 dark:hover:bg-stone-800 transition-colors"
            title="Log out"
          >
            <LogOut size={14} />
          </button>
        </div>
      )}
    </div>
  );
};

export default DocumentSidebar;
