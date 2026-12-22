import React, { useMemo, useRef, useState, useEffect, useCallback } from "react";
import {
  Plus,
  Search,
  Upload,
  MessageCircle,
  LayoutGrid,
  FolderPlus,
  Moon,
  Sun,
  LogOut,
  CalendarDays,
  RefreshCw,
  Compass,
  Smartphone,
} from "lucide-react";
import { motion, AnimatePresence } from "motion/react";
import { useShallow } from "zustand/react/shallow";
import { useAppStore } from "../../store";
import { popover, spring } from "../../lib/motion";
import type { Book, FolderResponse } from "../../types";
import AssetSlot from "./AssetSlot";
import { ConnectionNotice } from "../ConnectionNotice";
import { useInstall } from "../../lib/install";
import ReadingCalendar from "./ReadingCalendar";

import { PALETTE, LOOSE, title, plural, primaryBtn, quietBtn, Sheet, type Shelf } from "./shared";
import FolderView from "./FolderView";
import { FolderCard } from "./FolderCard";
import Onboarding, { isOnboarded } from "./Onboarding";

/* ── Screen ───────────────────────────────────────────────────────────────── */
export const LibraryHome: React.FC = () => {
  const {
    user,
    books,
    folders,
    syncData,
    loadingLibrary,
    uploadingName,
    libraryFailed,
    darkMode,
    selectBook,
    uploadBook,
    createFolder,
    toggleChat,
    setCommandPaletteOpen,
    toggleDarkMode,
    logout,
  } = useAppStore(
    useShallow((s) => ({
      user: s.user,
      books: s.books,
      folders: s.folders,
      syncData: s.syncData,
      loadingLibrary: s.loadingLibrary,
      uploadingName: s.uploadingName,
      libraryFailed: s.libraryFailed,
      darkMode: s.darkMode,
      selectBook: s.selectBook,
      uploadBook: s.uploadBook,
      createFolder: s.createFolder,
      toggleChat: s.toggleChat,
      setCommandPaletteOpen: s.setCommandPaletteOpen,
      toggleDarkMode: s.toggleDarkMode,
      logout: s.logout,
    })),
  );

  const openId = useAppStore((s) => s.libraryFolderId);
  const setOpenId = useAppStore((s) => s.setLibraryFolderId);
  const calendar = useAppStore((s) => s.calendarOpen);
  const setCalendar = useAppStore((s) => s.setCalendarOpen);
  const { way: installWay, install } = useInstall();
  const [showInstallHelp, setShowInstallHelp] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [naming, setNaming] = useState(false);
  const [folderName, setFolderName] = useState("");
  const [profileOpen, setProfileOpen] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const addRef = useRef<HTMLDivElement>(null);
  const profileRef = useRef<HTMLDivElement>(null);

  // The intro greets a new, empty library once; the account menu can bring it back
  const [intro, setIntro] = useState(false);
  const isEmpty = !books.length && !folders.length;
  useEffect(() => {
    if (!loadingLibrary && isEmpty && !libraryFailed && !isOnboarded()) setIntro(true);
  }, [loadingLibrary, isEmpty, libraryFailed]);

  // Menus close on a click elsewhere and on Escape
  useEffect(() => {
    if (!addOpen && !profileOpen) return;
    const close = () => {
      setAddOpen(false);
      setNaming(false);
      setProfileOpen(false);
    };
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (!addRef.current?.contains(target) && !profileRef.current?.contains(target)) close();
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    document.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [addOpen, profileOpen]);

  // A PDF can be dropped anywhere on the library
  const [dropping, setDropping] = useState(false);
  const hasFiles = (e: React.DragEvent) => e.dataTransfer.types.includes("Files");

  const pageOf = useCallback(
    (b: Book) => {
      const stats = syncData.books[b.id];
      return {
        page: stats?.currentPage ?? b.currentPage ?? 1,
        pages: stats?.totalPages ?? b.totalPages ?? 1,
      };
    },
    [syncData],
  );
  const lastReadOf = useCallback(
    (b: Book) => {
      const s = syncData.books[b.id]?.lastReadTime ?? b.lastReadTime;
      return s ? new Date(s).getTime() || 0 : 0;
    },
    [syncData],
  );

  const shelves = useMemo<Shelf[]>(() => {
    const known = new Set(folders.map((f) => f.id));
    const list: Shelf[] = folders.map((f: FolderResponse, i) => ({
      id: f.id,
      name: f.name,
      books: books.filter((b) => b.directoryId === f.id),
      color: PALETTE[i % PALETTE.length],
    }));
    const loose = books.filter((b) => !b.directoryId || !known.has(b.directoryId));
    if (loose.length) list.push({ id: "__loose", name: "Not in a folder", books: loose, color: LOOSE });
    return list;
  }, [folders, books]);

  const progressOf = (shelf: Shelf) => {
    if (!shelf.books.length) return 0;
    const sum = shelf.books.reduce((acc, b) => {
      const { page, pages } = pageOf(b);
      return acc + (pages > 1 ? Math.min(1, page / pages) : 0);
    }, 0);
    return sum / shelf.books.length;
  };

  const lastRead = useMemo(() => {
    const t = (b: Book) => {
      const s = syncData.books[b.id]?.lastReadTime ?? b.lastReadTime;
      return s ? new Date(s).getTime() || 0 : 0;
    };
    const sorted = [...books].filter((b) => t(b) > 0).sort((a, b) => t(b) - t(a));
    return sorted[0];
  }, [books, syncData]);

  const open = shelves.find((s) => s.id === openId) ?? null;
  const colorOf = useCallback(
    (b: Book) => (shelves.find((s) => s.books.some((x) => x.id === b.id)) ?? { color: LOOSE }).color,
    [shelves],
  );

  // Escape closes an opened folder
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpenId(null);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  const submitFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    const name = folderName.trim();
    if (!name) return;
    await createFolder(name);
    setFolderName("");
    setNaming(false);
    setAddOpen(false);
  };

  return (
    <div
      className="library-paper relative h-full w-full overflow-y-auto custom-scrollbar"
      onDragOver={(e) => {
        if (!hasFiles(e)) return;
        e.preventDefault();
        if (!intro) setDropping(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropping(false);
      }}
      onDrop={(e) => {
        if (!hasFiles(e)) return;
        e.preventDefault();
        setDropping(false);
        const f = e.dataTransfer.files[0];
        if (f && !uploadingName) uploadBook(f);
      }}
    >
      <input
        ref={fileRef}
        type="file"
        accept="application/pdf,.pdf"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) uploadBook(f);
          e.target.value = "";
        }}
      />

      <div className={`mx-auto max-w-6xl px-5 sm:px-8 ${intro ? "pt-[calc(1.25rem+var(--safe-top))] sm:pt-8" : "pt-[calc(2rem+var(--safe-top))] sm:pt-14 pb-[calc(10rem+var(--safe-bottom))]"}`}>
        <AnimatePresence mode="wait" initial={false}>
          {intro ? (
            <motion.div key="intro" exit={{ opacity: 0, transition: { duration: 0.12 } }}>
              <Onboarding onDone={() => setIntro(false)} onUpload={uploadBook} />
            </motion.div>
          ) : calendar ? (
            <motion.section key="calendar" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0, transition: spring.soft }} exit={{ opacity: 0, transition: { duration: 0.12 } }}>
              <ReadingCalendar books={books} syncData={syncData} colorOf={colorOf} onOpen={selectBook} />
            </motion.section>
          ) : !open ? (
            <motion.section
              key="home"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0, transition: spring.soft }}
              exit={{ opacity: 0, transition: { duration: 0.12 } }}
            >
              {/* heading row */}
              <header className="flex items-center justify-between gap-4">
                <h1 className="font-display font-bold text-[44px] sm:text-[64px] leading-none tracking-[-0.045em] text-[#16150f] dark:text-white">
                  Library
                </h1>
                <div ref={addRef} className="relative flex items-center gap-3">
                  {!libraryFailed && (
                    <span className="text-[16px] sm:text-[18px] text-[#16150f] dark:text-white/85">
                      {plural(folders.length, "folder")}
                    </span>
                  )}
                  <button
                    onClick={() => {
                      setAddOpen((v) => !v);
                      setNaming(false);
                    }}
                    aria-label="Add"
                    aria-expanded={addOpen}
                    className="w-12 h-12 sm:w-14 sm:h-14 rounded-full bg-[#e9e3d8] dark:bg-white/10 grid place-items-center text-[#16150f] dark:text-white cursor-pointer transition-transform hover:scale-105 active:scale-95"
                  >
                    <Plus size={22} strokeWidth={1.75} className={`transition-transform ${addOpen ? "rotate-45" : ""}`} />
                  </button>

                  <AnimatePresence>
                    {addOpen && (
                      <motion.div
                        variants={popover}
                        initial="hidden"
                        animate="show"
                        exit="exit"
                        className="absolute right-0 top-[calc(100%+10px)] z-30 w-64 rounded-2xl bg-white dark:bg-stone-850 shadow-[0_12px_40px_-12px_rgba(0,0,0,.3)] border border-black/5 dark:border-white/10 p-1.5"
                      >
                        {naming ? (
                          <form onSubmit={submitFolder} className="p-1.5">
                            <label htmlFor="new-folder" className="block text-[13px] text-[var(--text-muted)] mb-1.5">
                              Folder name
                            </label>
                            <input
                              id="new-folder"
                              autoFocus
                              value={folderName}
                              onChange={(e) => setFolderName(e.target.value)}
                              onKeyDown={(e) => e.key === "Escape" && setNaming(false)}
                              className="w-full rounded-xl bg-stone-100 dark:bg-white/5 px-3 py-2 text-[15px] outline-none focus:ring-2 ring-[#16150f] dark:ring-white"
                            />
                            <button
                              type="submit"
                              disabled={!folderName.trim()}
                              className="mt-2 w-full rounded-xl bg-[#16150f] dark:bg-white text-white dark:text-black py-2 text-[14px] font-medium cursor-pointer disabled:opacity-40"
                            >
                              Create folder
                            </button>
                          </form>
                        ) : (
                          <>
                            <MenuItem icon={<Upload size={17} />} label="Upload a PDF" onClick={() => { setAddOpen(false); fileRef.current?.click(); }} />
                            <MenuItem icon={<FolderPlus size={17} />} label="New folder" onClick={() => setNaming(true)} />
                          </>
                        )}
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
              </header>

              <ConnectionNotice />

              {lastRead && (
                <button
                  onClick={() => selectBook(lastRead.id)}
                  className="mt-6 inline-flex items-center gap-3 max-w-full rounded-full bg-white/80 dark:bg-white/[.06] border border-black/5 dark:border-white/10 pl-1.5 pr-5 py-1.5 text-left cursor-pointer transition-colors hover:bg-white dark:hover:bg-white/10"
                >
                  <span className="w-8 h-10 shrink-0 -rotate-3">
                    <Sheet book={lastRead} />
                  </span>
                  <span className="min-w-0">
                    <span className="block text-[12px] text-[var(--text-muted)]">Keep reading</span>
                    <span className="block text-[15px] font-medium truncate text-[var(--text)]">
                      {title(lastRead)} · p. {pageOf(lastRead).page}
                    </span>
                  </span>
                </button>
              )}

              {/* folders */}
              <div className="mt-10 sm:mt-14 grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-x-5 sm:gap-x-10 gap-y-8 sm:gap-y-12">
                {loadingLibrary && !uploadingName && !shelves.length
                  ? Array.from({ length: 6 }).map((_, i) => (
                      <div key={i} className="aspect-[1.18] rounded-[16px] bg-black/[.05] dark:bg-white/[.05] animate-pulse" />
                    ))
                  : shelves.map((s, i) => (
                      <motion.div
                        key={s.id}
                        initial={{ opacity: 0, y: 14 }}
                        animate={{ opacity: 1, y: 0, transition: { ...spring.soft, delay: Math.min(i, 10) * 0.04 } }}
                      >
                        <FolderCard shelf={s} progress={progressOf(s)} onOpen={() => setOpenId(s.id)} />
                      </motion.div>
                    ))}
              </div>

              {!loadingLibrary && libraryFailed && !shelves.length && (
                <div className="mx-auto max-w-md pt-10 text-center">
                  <p className="font-display font-semibold text-[26px] sm:text-[30px] leading-tight tracking-[-0.03em] text-[var(--text)]">
                    Your library could not be loaded
                  </p>
                  <p className="mt-2 text-[16px] leading-relaxed text-[var(--text-muted)]">
                    Your documents are still in your Google Drive. Try again in a moment.
                  </p>
                </div>
              )}

              {(!loadingLibrary || uploadingName) && !libraryFailed && !shelves.length && (
                <div className="mx-auto max-w-md flex flex-col items-center text-center">
                  <AssetSlot file="empty.webp" className="w-56 h-56 sm:w-72 sm:h-72" />
                  <p className="mt-4 font-display font-semibold text-[26px] sm:text-[30px] leading-tight tracking-[-0.03em] text-[var(--text)]">
                    Your library is empty
                  </p>
                  <p className="mt-2 text-[16px] leading-relaxed text-[var(--text-muted)]">
                    Upload a PDF, or drop one anywhere on this page. It is saved to your Google Drive.
                  </p>
                  <div className="mt-6 flex flex-wrap justify-center gap-2.5">
                    <button onClick={() => fileRef.current?.click()} disabled={!!uploadingName} className={primaryBtn}>
                      <Upload size={17} /> Upload a PDF
                    </button>
                    <button onClick={() => { setAddOpen(true); setNaming(true); }} className={quietBtn}>
                      <FolderPlus size={17} /> New folder
                    </button>
                  </div>
                </div>
              )}
            </motion.section>
          ) : (
            <motion.div
              key={open.id}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0, transition: spring.soft }}
              exit={{ opacity: 0, transition: { duration: 0.12 } }}
            >
              <FolderView
                shelf={open}
                progressOf={pageOf}
                lastReadOf={lastReadOf}
                onBack={() => setOpenId(null)}
                onOpenBook={selectBook}
              />
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {dropping && (
        <div className="pointer-events-none fixed inset-3 sm:inset-5 z-50 rounded-[32px] border-[3px] border-dashed border-[#16150f] dark:border-white bg-[#FFD21F]/85 dark:bg-[#141412]/90 grid place-items-center">
          <p className="font-display font-bold text-[36px] sm:text-[56px] leading-none tracking-[-0.04em] text-[#16150f] dark:text-white">Drop your PDF</p>
        </div>
      )}

      {uploadingName && !intro && (
        <div
          role="status"
          className="fixed z-40 bottom-[calc(100px+var(--safe-bottom))] sm:bottom-[116px] left-1/2 -translate-x-1/2 max-w-[calc(100%-2rem)] inline-flex items-center gap-2.5 rounded-full bg-[#16150f] dark:bg-white text-white dark:text-black h-11 px-5 text-[14px]"
        >
          <RefreshCw size={15} className="animate-spin shrink-0" />
          <span className="truncate">Uploading {uploadingName}</span>
        </div>
      )}

      {!intro && (<>
      {/* soft fade where content scrolls under the nav */}
      <div
        aria-hidden
        className="pointer-events-none fixed inset-x-0 bottom-0 h-36 z-20 backdrop-blur-[3px] [mask-image:linear-gradient(to_top,black_30%,transparent)] bg-gradient-to-t from-[var(--paper)] to-transparent"
      />

      {/* oversized cutout that sits over the folders, like a sticker on the page */}
      {!open && !calendar && shelves.length > 0 && (
        <AssetSlot
          file="frog.webp"
          className="[@media(max-height:620px)]:hidden pointer-events-none fixed z-30 bottom-0 left-[4%] sm:left-[10%] w-[58vw] max-w-[440px] aspect-square translate-y-[12%]"
          imgClassName="drop-shadow-[0_24px_30px_rgba(0,0,0,.25)]"
        />
      )}

      {/* floating nav */}
      <nav
        aria-label="Main"
        className="fixed z-40 bottom-[calc(1.25rem+var(--safe-bottom))] sm:bottom-8 left-1/2 -translate-x-1/2 flex items-center"
      >
        <div className="flex items-center gap-1 rounded-full bg-white dark:bg-stone-850 shadow-[0_14px_40px_-14px_rgba(0,0,0,.35)] border border-black/5 dark:border-white/10 p-1.5 pl-3">
          <NavBtn label="Calendar" active={calendar} onClick={() => setCalendar(true)}>
            <CalendarDays size={21} strokeWidth={1.6} />
          </NavBtn>
          <NavBtn label="Library" active={!open && !calendar} onClick={() => { setCalendar(false); setOpenId(null); }}>
            <LayoutGrid size={21} strokeWidth={1.6} />
          </NavBtn>
          <NavBtn label="Search" onClick={() => setCommandPaletteOpen(true)}>
            <Search size={21} strokeWidth={1.6} />
          </NavBtn>
          <NavBtn label="Upload a PDF" onClick={() => fileRef.current?.click()}>
            <Upload size={21} strokeWidth={1.6} />
          </NavBtn>
          <button
            onClick={toggleChat}
            aria-label="AI chat"
            title="AI chat"
            className="ml-1 w-[72px] h-12 rounded-full bg-[#16150f] dark:bg-white text-white dark:text-black grid place-items-center cursor-pointer transition-transform hover:scale-[1.03] active:scale-95"
          >
            <MessageCircle size={21} fill="currentColor" strokeWidth={0} />
          </button>
        </div>

        {user && (
          <div ref={profileRef} className="relative -ml-2">
            <button
              onClick={() => setProfileOpen((v) => !v)}
              aria-label="Account"
              aria-expanded={profileOpen}
              className="w-[60px] h-[60px] rounded-full border-[3px] border-white dark:border-stone-850 bg-[#16150f] text-white overflow-hidden grid place-items-center text-[18px] font-semibold cursor-pointer shadow-[0_10px_30px_-10px_rgba(0,0,0,.4)]"
            >
              {user.picture ? (
                <img src={user.picture} alt="" className="w-full h-full object-cover" referrerPolicy="no-referrer" />
              ) : (
                (user.name?.[0] || user.email?.[0] || "U").toUpperCase()
              )}
            </button>
            <AnimatePresence>
              {profileOpen && (
                <motion.div
                  variants={popover}
                  initial="hidden"
                  animate="show"
                  exit="exit"
                  className="absolute right-0 bottom-[calc(100%+12px)] w-60 rounded-2xl bg-white dark:bg-stone-850 shadow-[0_12px_40px_-12px_rgba(0,0,0,.3)] border border-black/5 dark:border-white/10 p-1.5"
                >
                  <div className="px-3 py-2">
                    <p className="text-[15px] font-medium truncate text-[var(--text)]">{user.name || "Signed in"}</p>
                    <p className="text-[13px] text-[var(--text-muted)] truncate">{user.email}</p>
                  </div>
                  <MenuItem
                    icon={darkMode ? <Sun size={17} /> : <Moon size={17} />}
                    label={darkMode ? "Light mode" : "Dark mode"}
                    onClick={toggleDarkMode}
                  />
                  {installWay && (
                    <MenuItem
                      icon={<Smartphone size={17} />}
                      label="Install the app"
                      onClick={() => (installWay === "prompt" ? void install() : setShowInstallHelp((v) => !v))}
                    />
                  )}
                  {showInstallHelp && (
                    <p className="px-3 pb-2 text-[13px] leading-relaxed text-[var(--text-muted)]">
                      Tap the Share button of your browser, then Add to Home Screen.
                    </p>
                  )}
                  <MenuItem
                    icon={<Compass size={17} />}
                    label="Show the intro"
                    onClick={() => { setProfileOpen(false); setCalendar(false); setOpenId(null); setIntro(true); }}
                  />
                  <MenuItem icon={<LogOut size={17} />} label="Sign out" onClick={logout} />
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        )}
      </nav>
      </>)}
    </div>
  );
};

const NavBtn: React.FC<{
  label: string;
  active?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}> = ({ label, active, onClick, children }) => (
  <button
    onClick={onClick}
    aria-label={label}
    title={label}
    aria-current={active ? "page" : undefined}
    className={`w-12 h-12 rounded-full grid place-items-center cursor-pointer transition-colors ${
      active
        ? "text-[#16150f] dark:text-white bg-black/[.05] dark:bg-white/10"
        : "text-stone-400 hover:text-[#16150f] dark:hover:text-white"
    }`}
  >
    {children}
  </button>
);

const MenuItem: React.FC<{ icon: React.ReactNode; label: string; onClick: () => void }> = ({
  icon,
  label,
  onClick,
}) => (
  <button
    onClick={onClick}
    className="w-full flex items-center gap-3 rounded-xl px-3 py-2.5 text-[15px] text-[var(--text)] hover:bg-black/[.04] dark:hover:bg-white/[.06] cursor-pointer"
  >
    <span className="text-[var(--text-muted)]">{icon}</span>
    {label}
  </button>
);

export default LibraryHome;
