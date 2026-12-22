import React, { useState, useEffect } from 'react';
import { motion } from 'motion/react';
import { Search, X } from 'lucide-react';
import { useAppStore, resolveLibraryBookId } from '../../store';
import { useShallow } from 'zustand/react/shallow';
import type { Book } from '../../types';
import AssetSlot from '../library/AssetSlot';
import { Sheet, title } from '../library/shared';
import { AI_OFF } from '../ConnectionNotice';

export const CommandPalette: React.FC = () => {
  const {
    commandPaletteOpen,
    setCommandPaletteOpen,
    books,
    selectBook,
    changePage,
    performSemanticSearch,
    searchResults,
    isSearching,
    clearSearchResults,
    indexingStatus,
    syncData,
  } = useAppStore(
    useShallow((s) => ({ commandPaletteOpen: s.commandPaletteOpen, setCommandPaletteOpen: s.setCommandPaletteOpen, books: s.books, selectBook: s.selectBook, changePage: s.changePage, performSemanticSearch: s.performSemanticSearch, searchResults: s.searchResults, isSearching: s.isSearching, clearSearchResults: s.clearSearchResults, indexingStatus: s.indexingStatus, syncData: s.syncData })),
  );

  const [query, setQuery] = useState('');
  const [chosenTab, setActiveTab] = useState<'filename' | 'semantic' | null>(null);
  const isAiOff = useAppStore((s) => s.connection !== 'server');
  // Without the backend only titles can be searched
  const activeTab = chosenTab ?? (isAiOff ? 'filename' : 'semantic');

  // Keybinding listener for Cmd+K / Ctrl+K
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCommandPaletteOpen(!commandPaletteOpen);
      } else if (e.key === 'Escape' && commandPaletteOpen) {
        setCommandPaletteOpen(false);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [commandPaletteOpen, setCommandPaletteOpen]);

  // Debounced semantic search
  useEffect(() => {
    if (!commandPaletteOpen) return;
    if (activeTab !== 'semantic') return;

    if (!query.trim()) {
      clearSearchResults();
      return;
    }

    const handler = setTimeout(() => {
      performSemanticSearch(query.trim());
    }, 350);

    return () => clearTimeout(handler);
  }, [query, activeTab, commandPaletteOpen, performSemanticSearch, clearSearchResults]);

  if (!commandPaletteOpen) return null;

  const close = () => setCommandPaletteOpen(false);
  const text = query.trim();
  const lastRead = (b: Book) => new Date(syncData.books[b.id]?.lastReadTime || b.lastReadTime || 0).getTime() || 0;
  // Before anything is typed, both tabs offer what was read last
  const listed = text
    ? books.filter((b) => b.name.toLowerCase().includes(text.toLowerCase()))
    : [...books].sort((a, b) => lastRead(b) - lastRead(a)).slice(0, 6);

  const bookRow = (book: Book) => {
    const page = syncData.books[book.id]?.currentPage || book.currentPage || 1;
    const pages = syncData.books[book.id]?.totalPages || book.totalPages || 1;
    return (
      <button
        key={book.id}
        onClick={() => {
          selectBook(book.id);
          close();
        }}
        className={rowClass}
      >
        <span className="w-9 h-12 shrink-0">
          <Sheet book={book} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[15px] font-medium text-[var(--text)]">{title(book)}</span>
          <span className="block text-[13px] tabular-nums text-[var(--text-muted)]">
            {pages > 1 ? `Page ${page} of ${pages}` : 'Not opened yet'}
          </span>
        </span>
      </button>
    );
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center pt-[calc(1rem+var(--safe-top))] sm:pt-[12vh] px-3 sm:px-4 bg-black/35 dark:bg-black/60"
      onClick={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <motion.div
        role="dialog"
        aria-modal="true"
        aria-label="Search your library"
        initial={{ opacity: 0, scale: 0.97, y: -10 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
        className="w-full max-w-2xl max-h-[calc(100dvh-2rem)] sm:max-h-[72vh] bg-[var(--surface)] rounded-[28px] shadow-[0_30px_80px_-30px_rgba(0,0,0,.6)] overflow-hidden flex flex-col"
      >
        <div className="flex items-center gap-3 pl-5 pr-3 h-[68px] shrink-0">
          <Search size={21} strokeWidth={1.75} className="text-[var(--text-muted)] shrink-0" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            aria-label="Search"
            placeholder={activeTab === 'semantic' ? 'What are you looking for?' : 'Title of a document'}
            className="flex-1 min-w-0 bg-transparent text-[18px] text-[var(--text)] placeholder:text-[var(--text-muted)] outline-none"
            autoFocus
          />
          <button
            onClick={() => (query ? setQuery('') : close())}
            aria-label={query ? 'Clear' : 'Close search'}
            className="w-10 h-10 shrink-0 rounded-full grid place-items-center text-[var(--text-muted)] hover:text-[var(--text)] hover:bg-black/[.05] dark:hover:bg-white/10 cursor-pointer"
          >
            <X size={19} />
          </button>
        </div>

        <div role="tablist" aria-label="Where to search" className="flex gap-1.5 px-4 pb-3 shrink-0">
          {(
            [
              ['semantic', 'Inside documents'],
              ['filename', 'Titles'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              role="tab"
              aria-selected={activeTab === id}
              onClick={() => setActiveTab(id)}
              className={`h-9 px-4 rounded-full text-[14px] cursor-pointer transition-colors ${
                activeTab === id
                  ? 'bg-[#16150f] dark:bg-white text-white dark:text-black font-medium'
                  : 'text-[var(--text-muted)] hover:text-[var(--text)] hover:bg-black/[.05] dark:hover:bg-white/10'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto custom-scrollbar px-2 pb-3 border-t border-[var(--line)] pt-2">
          {!text ? (
            books.length ? (
              <>
                <p className="px-3 pt-2 pb-1 text-[13px] text-[var(--text-muted)]">Read last</p>
                {listed.map(bookRow)}
              </>
            ) : (
              <p className={messageClass}>Your library is empty. Upload a PDF first.</p>
            )
          ) : activeTab === 'filename' ? (
            listed.length ? (
              listed.map(bookRow)
            ) : (
              <NothingFound hint={`No title contains “${text}”.`} />
            )
          ) : isAiOff ? (
            <p className={messageClass}>{AI_OFF}</p>
          ) : isSearching ? (
            <p className={messageClass} role="status">Searching your documents…</p>
          ) : searchResults.length === 0 ? (
            <NothingFound hint="Try other words. Only documents marked AI ready can be searched inside; you can index the others from their menu." />
          ) : (
            searchResults.map((res) => {
              const libraryId = resolveLibraryBookId(res.metadata.document_id, { books, indexingStatus });
              const book = books.find((b) => b.id === libraryId);
              return (
                <button
                  key={res.id}
                  onClick={() => {
                    close();
                    selectBook(libraryId).then(() => changePage(res.metadata.page_number));
                  }}
                  className={`${rowClass} items-start`}
                >
                  {book && (
                    <span className="w-9 h-12 shrink-0 mt-0.5">
                      <Sheet book={book} />
                    </span>
                  )}
                  <span className="min-w-0 flex-1">
                    <span className="flex items-baseline gap-2 text-[14px]">
                      <span className="truncate font-medium text-[var(--text)]">{book ? title(book) : 'Document'}</span>
                      <span className="shrink-0 tabular-nums text-[var(--text-muted)]">Page {res.metadata.page_number}</span>
                    </span>
                    <span className="mt-1 font-reading text-[15px] leading-relaxed text-[var(--text)]/80 line-clamp-3">
                      {res.document}
                    </span>
                  </span>
                </button>
              );
            })
          )}
        </div>
      </motion.div>
    </div>
  );
};

const rowClass =
  'w-full flex items-center gap-3.5 rounded-2xl px-3 py-2.5 text-left cursor-pointer outline-none hover:bg-black/[.04] focus-visible:bg-black/[.06] dark:hover:bg-white/[.06] dark:focus-visible:bg-white/10 transition-colors';
const messageClass = 'px-3 py-10 text-center text-[15px] text-[var(--text-muted)]';

const NothingFound: React.FC<{ hint: string }> = ({ hint }) => (
  <div className="flex flex-col items-center text-center px-5 py-8">
    <AssetSlot file="search-empty.webp" className="w-36 h-36 mb-3" />
    <p className="text-[17px] font-medium text-[var(--text)]">Nothing found</p>
    <p className="mt-1 max-w-sm text-[15px] leading-relaxed text-[var(--text-muted)]">{hint}</p>
  </div>
);
