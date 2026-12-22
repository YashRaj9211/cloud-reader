import { create } from 'zustand';
import {
  Book,
  BookProgress,
  ChatMessageResponse,
  ChatSessionResponse,
  DocumentProcessingResponse,
  DocumentNotesGroup,
  FolderDetailResponse,
  FolderResponse,
  PdfSource,
  QueryChunkResult,
  QueryScope,
  ScopeType,
  SyncData,
  User,
  ViewMode,
} from '../types';
import {
  checkAuthSession,
  createChatSession as apiCreateChatSession,
  createDirectory as apiCreateDirectory,
  deleteBookFile as apiDeleteBookFile,
  deleteChatSession as apiDeleteChatSession,
  deleteDirectory as apiDeleteDirectory,
  fetchBookIndexStatus,
  fetchBookMarkdown,
  fetchChatSession,
  fetchChatSessions,
  fetchDirectories,
  fetchDirectoryDetails,
  fetchDriveNotes,
  fetchLibrary,
  fetchPdfFile,
  getApiErrorMessage,
  getGoogleAuthUrl,
  getPdfSource,
  isNoAnswer,
  logoutUser,
  moveBookToDirectory,
  querySemanticSearch,
  removeBookFromDirectory,
  removeBookIndex,
  sendChatMessageStream as apiSendChatMessageStream,
  setStoredSessionToken,
  triggerBookIndex,
  updateBookProgress,
  updateChatSession,
  updateDirectory as apiUpdateDirectory,
  uploadBookFile,
} from '../lib/api';
import { Connection, getConnection, isServerUp, ServerDownError, setConnectionMode } from '../lib/connection';
import { canReachDrive, DriveAccessError } from '../lib/drive';
import {
  canUseDriveDirectly,
  forgetDriveAccess,
  getDriveToken,
  getDriveUser,
  prepareGoogle,
  requestDriveAccess,
} from '../lib/googleAccess';
import {
  clearDevice,
  deletePending,
  listStoredPdfs,
  loadPending,
  loadSnapshot,
  PendingChange,
  removePdf,
  savePending,
  saveSnapshot,
  storePdf,
} from '../lib/localStore';
import { mergeProgress } from '../lib/mergeProgress';
import { emptyProgress } from '../utils/helpers';
import { notIndexed } from '../lib/indexing';

export interface AppState {
  // ── Auth State ──
  user: User | null;
  needsAuth: boolean;
  loadingInit: boolean;
  authError: string | null;
  initAuth: () => Promise<void>;
  login: () => Promise<void>;
  logout: () => Promise<void>;
  setAuthError: (error: string | null) => void;

  // ── Connection State ──
  /** Where data comes from; AI features need `server` */
  connection: Connection;
  /** Documents with changes that are only on this device so far */
  unsavedIds: string[];
  /** Google's window is open, or the library is being fetched after it */
  isConnecting: boolean;
  /** The backend is back, but wants a new sign-in before it can be used */
  serverNeedsSignIn: boolean;
  /** Documents that open without a connection; `pinned` ones were chosen to stay */
  storedPdfs: Record<string, { pinned: boolean }>;
  /** Connects the browser to Google Drive itself. Call it straight from a click. */
  connectDrive: () => Promise<void>;
  /** Looks for the backend and Drive, and moves to the best connection there is */
  checkConnection: () => Promise<void>;
  keepOnDevice: (bookId: string, keep: boolean) => Promise<void>;
  refreshStoredPdfs: () => Promise<void>;

  // ── UI State ──
  darkMode: boolean;
  sidebarOpen: boolean;
  annotationsOpen: boolean;
  chatOpen: boolean;
  commandPaletteOpen: boolean;
  viewMode: ViewMode;
  activeSidebarTab: 'documents' | 'folders' | 'notes';
  setDarkMode: (enabled: boolean) => void;
  toggleDarkMode: () => void;
  setSidebarOpen: (open: boolean) => void;
  toggleSidebar: () => void;
  setAnnotationsOpen: (open: boolean) => void;
  toggleAnnotations: () => void;
  setChatOpen: (open: boolean) => void;
  toggleChat: () => void;
  setCommandPaletteOpen: (open: boolean) => void;
  toggleCommandPalette: () => void;
  setViewMode: (mode: ViewMode) => void;
  setActiveSidebarTab: (tab: 'documents' | 'folders' | 'notes') => void;

  // ── Animation Studio Window State (On-Demand Interactive Dock) ──
  activeAnimation: {
    code: string;
    title?: string;
    groundedPage?: number | string;
    sourceDocId?: string;
  } | null;
  animationStudioOpen: boolean;
  setActiveAnimation: (
    anim: {
      code: string;
      title?: string;
      groundedPage?: number | string;
      sourceDocId?: string;
    } | null
  ) => void;
  setAnimationStudioOpen: (open: boolean) => void;

  // ── Books & Library State ──
  books: Book[];
  activeBookId: string | null;
  activePdf: PdfSource | null;
  activeBookPage: number;
  syncFileId: string | null;
  syncData: SyncData;
  isSaving: boolean;
  loadingLibrary: boolean;
  /** The last attempt to load the library failed, so an empty list means nothing */
  libraryFailed: boolean;
  /** Name of the file being uploaded, for the progress message */
  uploadingName: string | null;
  bookError: string | null;
  activeMarkdown: string | null;
  loadingMarkdown: boolean;
  loadLibrary: () => Promise<void>;
  selectBook: (bookId: string) => Promise<void>;
  /** Leaves the reader and goes back to the library home */
  closeBook: () => void;
  /** Folder open on the library home; kept while reading so Back returns to it */
  libraryFolderId: string | null;
  calendarOpen: boolean;
  setCalendarOpen: (open: boolean) => void;
  setLibraryFolderId: (id: string | null) => void;
  changePage: (page: number) => void;
  uploadBook: (file: File) => Promise<void>;
  deleteBook: (bookId: string) => Promise<void>;
  updateBookStats: (
    bookId: string,
    updater: (prev: BookProgress) => BookProgress,
    /** Quiet time before the change is sent; page turns wait longer than annotations */
    delayMs?: number
  ) => Promise<void>;
  /** Sends every pending progress save now (the tab is being hidden or closed) */
  flushPendingSaves: () => void;
  loadBookMarkdown: (bookId: string) => Promise<void>;
  setBookError: (err: string | null) => void;

  // ── Folder & Directory State ──
  folders: FolderResponse[];
  activeFolderId: string | null;
  folderDetails: Record<string, FolderDetailResponse>;
  loadingFolders: boolean;
  loadFolders: (parentId?: string) => Promise<void>;
  createFolder: (name: string, parentFolderId?: string | null) => Promise<void>;
  renameFolder: (folderId: string, name: string) => Promise<void>;
  deleteFolder: (folderId: string) => Promise<void>;
  moveBookToFolder: (folderId: string, bookId: string) => Promise<void>;
  removeBookFromFolder: (folderId: string, bookId: string) => Promise<void>;
  setActiveFolderId: (folderId: string | null) => void;

  // ── Indexing & Pipeline State ──
  indexingStatus: Record<string, DocumentProcessingResponse>;
  startIndexing: (bookId: string) => Promise<void>;
  unindexBook: (bookId: string) => Promise<void>;
  pollIndexingStatus: (bookId: string) => Promise<void>;
  stopIndexingPoll: (bookId: string) => void;

  // ── AI Chat & Scoped RAG State ──
  chatSessions: ChatSessionResponse[];
  activeSessionId: string | null;
  activeSession: ChatSessionResponse | null;
  chatLoading: boolean;
  chatError: string | null;
  chatScope: { type: ScopeType; id?: string | null };
  loadChatSessions: () => Promise<void>;
  createSession: (
    title?: string,
    scopeType?: ScopeType,
    scopeId?: string | null
  ) => Promise<ChatSessionResponse | null>;
  selectSession: (sessionId: string) => Promise<void>;
  deleteSession: (sessionId: string) => Promise<void>;
  renameSession: (sessionId: string, title: string) => Promise<void>;
  sendMessage: (content: string) => Promise<void>;
  setChatScope: (scope: { type: ScopeType; id?: string | null }) => void;

  // ── Global Notes & Semantic Search ──
  driveNotes: DocumentNotesGroup[];
  loadingDriveNotes: boolean;
  searchResults: QueryChunkResult[];
  isSearching: boolean;
  searchQuery: string;
  loadDriveNotes: () => Promise<void>;
  performSemanticSearch: (query: string, scope?: QueryScope) => Promise<void>;
  clearSearchResults: () => void;
  setSearchQuery: (query: string) => void;
}

/**
 * Map any document identifier to the library's book id (the Google Drive file id).
 * Chat citations and vector-search hits carry the backend's internal Document UUID;
 * the index status of each book holds both ids, which lets us translate.
 */
export function resolveLibraryBookId(
  id: string,
  state: Pick<AppState, 'books' | 'indexingStatus'>
): string {
  if (!id || state.books.some((b) => b.id === id)) return id;
  for (const [key, st] of Object.entries(state.indexingStatus)) {
    if (key !== id && st?.document_id === id && state.books.some((b) => b.id === key)) {
      return key;
    }
  }
  return id;
}

// Re-entrancy guard for auth initialization
let isAuthInitializing = false;
let isChecking = false;
const saveDebounceTimers: Record<string, ReturnType<typeof setTimeout>> = {};
const saveDueAt: Record<string, number> = {};
const ANNOTATION_SAVE_DELAY_MS = 600;
const PAGE_SAVE_DELAY_MS = 4000;

// ── Changes on their way to Drive ───────────────────────────────────────────
// A change is written to this device first, and removed there once Drive has it. It can
// wait for as long as there is no connection.

/** Every document's data when it was last in step with Drive */
let inStep: Record<string, BookProgress> = {};
const pending = new Map<string, PendingChange>();
/** Saves on their way, by document: one at a time each, so that every one starts from the last */
const sending = new Map<string, Promise<void>>();
/** While the library is fetched nothing is sent: the answer would already be outdated */
let isFetchingLibrary = false;

const showUnsaved = () => useAppStore.setState({ unsavedIds: [...pending.keys()] });

/** Sends a book's latest progress; reads it when it fires, not when scheduled */
function sendProgress(bookId: string): Promise<void> {
  const work = (sending.get(bookId) ?? Promise.resolve())
    .then(() => sendChange(bookId))
    .finally(() => {
      if (sending.get(bookId) === work) sending.delete(bookId);
    });
  sending.set(bookId, work);
  return work;
}

async function sendChange(bookId: string) {
  clearTimeout(saveDebounceTimers[bookId]);
  delete saveDebounceTimers[bookId];
  delete saveDueAt[bookId];
  const change = pending.get(bookId);
  if (!change) return;
  const { mine, base } = change;
  const isKept = await savePending({ ...change });

  if (getConnection() === 'local' || isFetchingLibrary) {
    if (!isKept) {
      useAppStore.setState({
        bookError: 'This browser does not let the app store your changes. Keep the page open until you are connected again.',
      });
    }
    showUnsaved();
    return;
  }

  useAppStore.setState({ isSaving: true });
  try {
    const saved = await updateBookProgress(bookId, mine, base);
    inStep[bookId] = saved;
    // The document may have been changed further, or deleted, while this was on its way
    const now = pending.get(bookId);
    if (now) {
      const merged = mergeProgress(mine, now.mine, saved);
      if (now.mine === mine) {
        pending.delete(bookId);
        await deletePending(bookId);
      } else {
        now.base = saved;
        now.mine = merged;
      }
      if (saved !== mine) {
        useAppStore.setState((state) => ({
          syncData: { ...state.syncData, books: { ...state.syncData.books, [bookId]: merged } },
        }));
      }
    }
    showUnsaved();
  } catch (err) {
    console.error('Progress sync failed:', err);
    showUnsaved();
    if (getConnection() === 'drive' && (err instanceof DriveAccessError || isNoAnswer(err))) goLocal();
    watchConnection();
  } finally {
    useAppStore.setState({ isSaving: false });
  }
}

const flushPending = () => Promise.all([...pending.keys()].map(sendProgress));

// ── Moving between the backend, Google Drive and this device ────────────────

const setConnection = (connection: Connection) => {
  setConnectionMode(connection);
  useAppStore.setState({ connection });
};

/** Google access has run out, or there is no signal */
function goLocal() {
  setConnection('local');
  // Loaded now, so that the click on Connect can open Google's window at once
  prepareGoogle().catch(() => {});
}

let watching: ReturnType<typeof setInterval> | null = null;
const WATCH_MS = 30_000;
/** Looks again from time to time, until the backend is back and everything is saved */
function watchConnection() {
  watching ??= setInterval(() => {
    if (document.visibilityState !== 'visible') return;
    if (getConnection() === 'server' && pending.size === 0) {
      clearInterval(watching!);
      watching = null;
      return;
    }
    void useAppStore.getState().checkConnection();
  }, WATCH_MS);
}

/** The backend does not answer: carry on with Google Drive, or with what is on this device */
async function leaveServer() {
  if (getConnection() !== 'server') return;
  const { user: signedIn } = useAppStore.getState();
  const driveUser = getDriveUser();
  setConnection('local'); // before the first wait, so that nothing goes to the backend anymore
  stopAllIndexPolls();
  prepareGoogle().catch(() => {});
  watchConnection();

  const snapshot = signedIn ? null : await loadSnapshot();
  const user = signedIn ?? snapshot?.user ?? null;
  if (snapshot) {
    const books = { ...snapshot.syncData.books };
    inStep = { ...books };
    for (const change of await loadPending(snapshot.user.email)) {
      pending.set(change.bookId, change);
      books[change.bookId] = change.mine;
    }
    useAppStore.setState({
      user: snapshot.user,
      books: snapshot.books,
      folders: snapshot.folders,
      indexingStatus: snapshot.indexingStatus,
      syncData: { books },
      needsAuth: false,
      libraryFailed: false,
    });
    showUnsaved();
  } else if (!user) {
    useAppStore.setState({ needsAuth: true });
  }
  useAppStore.setState({ bookError: null, loadingInit: false });

  if (driveUser && getDriveToken() && (!user || user.email === driveUser.email)) {
    setConnection('drive');
    useAppStore.setState({ user: user ?? driveUser, needsAuth: false });
    await useAppStore.getState().loadLibrary();
  }
  reopenBook();
}

/** An open document that still fetches pages from the backend continues from another source */
function reopenBook() {
  const { activeBookId, activePdf, books, connection, storedPdfs } = useAppStore.getState();
  if (!activeBookId || !activePdf?.isRemote || connection === 'server') return;
  // Without another source it stays open: the pages loaded so far can still be read
  if (connection !== 'drive' && !storedPdfs[activeBookId]) return;
  useAppStore.setState({ activePdf: getPdfSource(books.find((b) => b.id === activeBookId) ?? { id: activeBookId }) });
}

/** For features that need the backend. True means: do not try. */
const isAiOff = () => getConnection() !== 'server';

// Active index polls: bookId → pending timer. A poll that is no longer in the map is stopped.
const indexPolls = new Map<string, { timer?: ReturnType<typeof setTimeout> }>();
const INDEX_POLL_MS = 2500;

function stopAllIndexPolls() {
  indexPolls.forEach((poll) => clearTimeout(poll.timer));
  indexPolls.clear();
}

// Global auth expired listener
if (typeof window !== 'undefined') {
  window.addEventListener('cloud_pdf:auth_expired', () => {
    stopAllIndexPolls();
    useAppStore.setState({
      user: null,
      needsAuth: true,
      loadingInit: false,
      authError: 'Your Google session expired. Please sign in again.',
    });
  });

  // A request failed without an answer, the network came back, or the app was reopened
  const check = () => {
    const { needsAuth, loadingInit, checkConnection } = useAppStore.getState();
    if (!loadingInit && (getConnection() !== 'server' || pending.size > 0 || !needsAuth)) void checkConnection();
  };
  window.addEventListener('cloud_pdf:server_trouble', check);
  window.addEventListener('online', check);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && (getConnection() !== 'server' || pending.size > 0)) check();
  });
}

/** The page to open a book at: the most recent of the synced and the local position. */
function lastReadPage(bookId: string, state: Pick<AppState, 'books' | 'syncData'>): number {
  const synced = state.syncData.books[bookId];
  const book = state.books.find((b) => b.id === bookId);
  let localPage = 0;
  let localTime = 0;
  try {
    localPage = parseInt(localStorage.getItem(`cloudreader_last_page_${bookId}`) || '0', 10);
    localTime = parseInt(localStorage.getItem(`cloudreader_last_time_${bookId}`) || '0', 10);
  } catch { /* storage unavailable */ }
  const time = (iso?: string | null) => (iso ? new Date(iso).getTime() || 0 : 0);
  const [latest] = [
    { page: synced?.currentPage || 0, time: time(synced?.lastReadTime) },
    { page: book?.currentPage || 0, time: time(book?.lastReadTime) },
    { page: localPage || 0, time: localTime || 0 },
  ]
    .filter((c) => c.page > 0)
    .sort((a, b) => b.time - a.time);
  return latest?.page ?? 1;
}

export const useAppStore = create<AppState>((set, get) => ({
  // ── Auth State Defaults ──
  user: null,
  needsAuth: false,
  loadingInit: true,
  authError: null,

  initAuth: async () => {
    if (isAuthInitializing) return;
    isAuthInitializing = true;
    set({ loadingInit: true, authError: null });

    // Handle token from URL if returned from OAuth redirect
    if (typeof window !== 'undefined') {
      const urlParams = new URLSearchParams(window.location.search);
      const tokenParam = urlParams.get('token');
      const authSuccess = urlParams.get('auth_success');
      const authErrorParam = urlParams.get('auth_error');

      if (tokenParam) {
        setStoredSessionToken(tokenParam);
      }
      if (tokenParam || authSuccess || authErrorParam) {
        window.history.replaceState({}, document.title, window.location.pathname);
      }
      if (authErrorParam) {
        set({ authError: `Sign-in failed: ${authErrorParam}` });
      }
    }

    try {
      const authStatus = await checkAuthSession();
      if (authStatus.authenticated && authStatus.user) {
        set({ user: authStatus.user, needsAuth: false });
        // One request fills books, folders, progress and index statuses.
        // Drive notes are secondary and wait for it; chat sessions load with the chat drawer.
        get().loadLibrary().then(() => get().loadDriveNotes());
        void get().refreshStoredPdfs();
      } else {
        set({ needsAuth: true });
      }
    } catch (err) {
      if (err instanceof ServerDownError) {
        await get().refreshStoredPdfs();
        await leaveServer();
      } else {
        set({ needsAuth: true, authError: getApiErrorMessage(err) });
      }
    } finally {
      isAuthInitializing = false;
      set({ loadingInit: false });
    }
  },

  login: async () => {
    // The backend's sign-in is out of reach: Google's own window does it
    if (getConnection() !== 'server' && !get().serverNeedsSignIn) return get().connectDrive();
    await flushPending(); // the page is left: changes must at least be on this device
    set({ loadingInit: true, authError: null });
    try {
      const authUrl = await getGoogleAuthUrl();
      if (typeof window !== 'undefined') {
        window.location.href = authUrl;
      }
    } catch (err) {
      if (isNoAnswer(err) && !(await isServerUp())) {
        await leaveServer();
        set({ loadingInit: false });
        return;
      }
      set({ loadingInit: false, authError: getApiErrorMessage(err) });
    }
  },

  logout: async () => {
    if (pending.size > 0) await Promise.race([flushPending(), new Promise((done) => setTimeout(done, 4000))]);
    if (
      pending.size > 0 &&
      !window.confirm('Some of your notes are only on this device and not in Google Drive yet. Signing out deletes them. Sign out anyway?')
    ) {
      return;
    }
    try {
      await logoutUser();
    } catch (err) {
      console.error('Logout error:', err);
    } finally {
      // Clear timers (index polling + pending annotation saves)
      stopAllIndexPolls();
      Object.keys(saveDebounceTimers).forEach((id) => {
        clearTimeout(saveDebounceTimers[id]);
        delete saveDebounceTimers[id];
      });
      pending.clear();
      inStep = {};
      forgetDriveAccess();
      await clearDevice();

      set({
        unsavedIds: [],
        storedPdfs: {},
        serverNeedsSignIn: false,
        user: null,
        needsAuth: true,
        books: [],
        activeBookId: null,
        activePdf: null,
        activeBookPage: 1,
        activeMarkdown: null,
        bookError: null,
        activeFolderId: null,
        folderDetails: {},
        syncData: { books: {} },
        syncFileId: null,
        indexingStatus: {},
        chatSessions: [],
        activeSession: null,
        activeSessionId: null,
        chatScope: { type: 'ALL', id: null },
        folders: [],
        driveNotes: [],
        searchResults: [],
        searchQuery: '',
        chatOpen: false,
        activeAnimation: null,
        animationStudioOpen: false,
      });
    }
  },

  setAuthError: (authError) => set({ authError }),

  // ── Connection State Defaults ──
  connection: 'server',
  unsavedIds: [],
  isConnecting: false,
  serverNeedsSignIn: false,
  storedPdfs: {},

  connectDrive: async () => {
    if (get().isConnecting) return;
    if (!canUseDriveDirectly) {
      set({ authError: 'The server cannot be reached right now. Please try again later.' });
      return;
    }
    set({ isConnecting: true, authError: null, bookError: null });
    try {
      const { user } = get();
      const driveUser = await requestDriveAccess(user?.email);
      if (user && user.email !== driveUser.email) {
        forgetDriveAccess();
        throw new Error(`This library belongs to ${user.email}. Please choose that Google account.`);
      }
      // The backend may have come back while Google's window was open
      if (getConnection() !== 'server') {
        setConnection('drive');
        set({ user: user ?? driveUser, needsAuth: false });
        watchConnection();
        await get().loadLibrary();
        reopenBook();
      }
    } catch (err) {
      set(get().needsAuth ? { authError: getApiErrorMessage(err) } : { bookError: getApiErrorMessage(err) });
    } finally {
      set({ isConnecting: false });
    }
  },

  checkConnection: async () => {
    if (isChecking) return;
    isChecking = true;
    try {
      let isUp = await isServerUp();
      if (getConnection() === 'server') {
        // One failed answer can be a hiccup
        if (!isUp) {
          await new Promise((done) => setTimeout(done, 1500));
          isUp = await isServerUp();
        }
        if (isUp) await flushPending();
        else await leaveServer();
        return;
      }

      if (isUp) {
        const { user } = get();
        const session = await checkAuthSession().catch(() => null);
        if (session?.authenticated && session.user && (!user || user.email === session.user.email)) {
          setConnection('server');
          set({ user: session.user, needsAuth: false, serverNeedsSignIn: false, authError: null });
          await get().loadLibrary();
          return;
        }
        // Reading and writing notes goes on; only the AI features wait for the sign-in
        if (session) set({ serverNeedsSignIn: true });
        if (session && !user) setConnection('server');
      } else {
        set({ serverNeedsSignIn: false });
      }

      if (getConnection() === 'local' && get().user && getDriveToken() && (await canReachDrive())) {
        setConnection('drive');
        await get().loadLibrary();
        reopenBook();
      } else if (getConnection() === 'drive') {
        await flushPending();
      }
    } finally {
      isChecking = false;
    }
  },

  refreshStoredPdfs: async () => set({ storedPdfs: await listStoredPdfs() }),

  keepOnDevice: async (bookId, keep) => {
    const book = get().books.find((b) => b.id === bookId);
    if (!book) return;
    try {
      if (keep) {
        const file = await fetchPdfFile(book);
        if (!(await storePdf(book.id, book.contentHash, file, true))) {
          throw new Error('There is no room for it on this device.');
        }
        // Asks the browser not to clear it when space runs low
        void navigator.storage?.persist?.();
      } else {
        await removePdf(bookId);
      }
    } catch (err) {
      set({ bookError: `Could not keep the document on this device: ${getApiErrorMessage(err)}` });
    }
    await get().refreshStoredPdfs();
  },

  // ── UI State Defaults ──
  darkMode: (() => {
    if (typeof window === 'undefined') return false;
    const stored = localStorage.getItem('theme');
    if (stored) {
      const isDark = stored === 'dark';
      if (isDark) document.documentElement.classList.add('dark');
      else document.documentElement.classList.remove('dark');
      return isDark;
    }
    const prefersDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
    if (prefersDark) document.documentElement.classList.add('dark');
    else document.documentElement.classList.remove('dark');
    return prefersDark;
  })(),
  sidebarOpen: typeof window !== 'undefined' ? window.innerWidth >= 1024 : true,
  annotationsOpen: false,
  chatOpen: false,
  commandPaletteOpen: false,
  viewMode: 'pdf',
  activeSidebarTab: 'documents',

  setDarkMode: (enabled) => {
    if (typeof window !== 'undefined') {
      const root = window.document.documentElement;
      if (enabled) {
        root.classList.add('dark');
        localStorage.setItem('theme', 'dark');
      } else {
        root.classList.remove('dark');
        localStorage.setItem('theme', 'light');
      }
    }
    set({ darkMode: enabled });
  },

  toggleDarkMode: () => {
    const next = !get().darkMode;
    get().setDarkMode(next);
  },

  setSidebarOpen: (sidebarOpen) => set({ sidebarOpen }),
  toggleSidebar: () => set((s) => ({ sidebarOpen: !s.sidebarOpen })),

  setAnnotationsOpen: (annotationsOpen) => set({ annotationsOpen }),
  toggleAnnotations: () => set((s) => ({ annotationsOpen: !s.annotationsOpen })),

  setChatOpen: (chatOpen) => set({ chatOpen }),
  toggleChat: () => set((s) => ({ chatOpen: !s.chatOpen })),

  setCommandPaletteOpen: (commandPaletteOpen) => set({ commandPaletteOpen }),
  toggleCommandPalette: () =>
    set((s) => ({ commandPaletteOpen: !s.commandPaletteOpen })),

  setViewMode: (viewMode) => set({ viewMode }),
  setActiveSidebarTab: (activeSidebarTab) => set({ activeSidebarTab }),

  // ── Animation Studio Window Defaults ──
  activeAnimation: null,
  animationStudioOpen: false,
  setActiveAnimation: (anim) =>
    set({
      activeAnimation: anim,
      animationStudioOpen: anim !== null,
    }),
  setAnimationStudioOpen: (animationStudioOpen) => set({ animationStudioOpen }),

  // ── Books & Library State Defaults ──
  books: [],
  activeBookId: null,
  activePdf: null,
  activeBookPage: 1,
  syncFileId: null,
  syncData: { books: {} },
  isSaving: false,
  loadingLibrary: false,
  libraryFailed: false,
  uploadingName: null,
  bookError: null,
  activeMarkdown: null,
  loadingMarkdown: false,

  setBookError: (bookError) => set({ bookError }),

  loadLibrary: async () => {
    set({ loadingLibrary: true, bookError: null });
    isFetchingLibrary = true;
    let isLoaded = false;
    try {
      // What is being saved right now must be in the answer
      await Promise.allSettled([...sending.values()]);
      const data = await fetchLibrary();
      const fetched = data.syncData?.books ?? {};
      const known = new Set([...(data.books ?? []), ...get().books].map((b) => b.id));

      // Changes that have not reached Drive are laid over what came from there
      const owner = get().user?.email ?? '';
      for (const change of await loadPending(owner)) {
        if (!pending.has(change.bookId)) pending.set(change.bookId, change);
      }
      inStep = { ...fetched };
      const progress = { ...fetched };
      for (const [bookId, change] of pending) {
        if (!known.has(bookId)) {
          pending.delete(bookId); // the document has been deleted elsewhere
          void deletePending(bookId);
          continue;
        }
        change.mine = mergeProgress(change.base, change.mine, fetched[bookId]);
        change.base = fetched[bookId] ?? null;
        progress[bookId] = change.mine;
      }

      set((state) => ({
        libraryFailed: false,
        books: data.books || [],
        syncData: { books: progress },
        syncFileId: data.syncFileId || null,
        folders: data.folders || [],
        // null: nobody could tell; keep what we know instead of guessing
        indexingStatus: data.indexStatuses ?? state.indexingStatus,
      }));
      Object.entries(data.indexStatuses ?? {}).forEach(([id, status]) => {
        if (status.status === 'PROCESSING') get().pollIndexingStatus(id);
      });
      isLoaded = true;
      showUnsaved();

      // The app opens on the library home; the last-read book is offered there as "Keep reading"
    } catch (err) {
      const wasServer = getConnection() === 'server';
      if (wasServer && isNoAnswer(err) && !(await isServerUp())) {
        isFetchingLibrary = false;
        await leaveServer();
        return;
      }
      if (!wasServer && (err instanceof DriveAccessError || isNoAnswer(err))) goLocal();
      // A library that is already on screen stays there
      const hasLibrary = get().books.length > 0 || get().folders.length > 0;
      set({
        libraryFailed: !hasLibrary,
        bookError: hasLibrary && !wasServer ? null : `Could not load your library: ${getApiErrorMessage(err)}`,
      });
    } finally {
      isFetchingLibrary = false;
      set({ loadingLibrary: false });
    }
    if (isLoaded) void flushPending();
  },

  selectBook: async (requestedId: string) => {
    const bookId = resolveLibraryBookId(requestedId, get());
    const { activeBookId: prevBookId, activeBookPage: prevPage, activePdf } = get();
    if (prevBookId === bookId && activePdf) return;

    // Persist previous book's page before switching
    if (prevBookId && prevPage) {
      try {
        localStorage.setItem(`cloudreader_last_page_${prevBookId}`, String(prevPage));
        localStorage.setItem(`cloudreader_last_time_${prevBookId}`, String(Date.now()));
      } catch (e) { }
    }

    const book = get().books.find((b) => b.id === bookId);
    set({
      activeBookId: bookId,
      activeBookPage: lastReadPage(bookId, get()),
      activePdf: getPdfSource(book ?? { id: bookId }),
      bookError: null,
      activeMarkdown: null,
    });

    if (!get().indexingStatus[bookId]) get().pollIndexingStatus(bookId);
  },

  libraryFolderId: null,
  calendarOpen: false,
  setCalendarOpen: (calendarOpen) => set({ calendarOpen }),
  setLibraryFolderId: (libraryFolderId) => set({ libraryFolderId }),

  closeBook: () => {
    const { activeBookId, activeBookPage } = get();
    if (activeBookId && activeBookPage) {
      try {
        localStorage.setItem(`cloudreader_last_page_${activeBookId}`, String(activeBookPage));
        localStorage.setItem(`cloudreader_last_time_${activeBookId}`, String(Date.now()));
      } catch (e) { }
    }
    get().flushPendingSaves();
    set({
      activeBookId: null,
      activePdf: null,
      activeMarkdown: null,
      annotationsOpen: false,
      viewMode: 'pdf',
    });
  },

  changePage: (page: number) => {
    const { activeBookId, updateBookStats } = get();
    if (!Number.isFinite(page) || page < 1 || page === get().activeBookPage) return;
    set({ activeBookPage: page });
    if (activeBookId) {
      // Synchronously record last read page so immediate tab closing/switching retains it
      try {
        localStorage.setItem(`cloudreader_last_page_${activeBookId}`, String(page));
        localStorage.setItem(`cloudreader_last_time_${activeBookId}`, String(Date.now()));
      } catch (e) { }

      // localStorage already holds the page, so the Drive write can wait for a pause
      updateBookStats(activeBookId, (prev) => ({
        ...prev,
        currentPage: page,
        lastReadTime: new Date().toISOString(),
      }), PAGE_SAVE_DELAY_MS);
    }
  },

  uploadBook: async (file: File) => {
    if (file.type !== 'application/pdf' && !/\.pdf$/i.test(file.name)) {
      set({ bookError: `"${file.name}" is not a PDF. Only PDF files can be added.` });
      return;
    }
    set({ loadingLibrary: true, uploadingName: file.name, bookError: null });
    try {
      const newBook = await uploadBookFile(file);
      const initialStats = emptyProgress(1);
      const nextSyncData: SyncData = {
        ...get().syncData,
        books: { ...get().syncData.books, [newBook.id]: initialStats },
      };
      set((state) => ({
        books: [newBook, ...state.books],
        syncData: nextSyncData,
        indexingStatus: { ...state.indexingStatus, [newBook.id]: notIndexed(newBook.id) },
      }));
      await get().selectBook(newBook.id);
    } catch (err) {
      set({ bookError: `Upload failed: ${getApiErrorMessage(err)}` });
    } finally {
      set({ loadingLibrary: false, uploadingName: null });
    }
  },

  deleteBook: async (bookId: string) => {
    const bookName =
      get().books.find((b) => b.id === bookId)?.name || 'this document';
    if (!window.confirm(`Permanently delete "${bookName}" from Drive and AI index?`)) {
      return;
    }
    set({ loadingLibrary: true });
    try {
      await apiDeleteBookFile(bookId);
      // A pending save would write the deleted book back into the sync file
      pending.delete(bookId);
      await deletePending(bookId);
      await removePdf(bookId);
      void get().refreshStoredPdfs();
      showUnsaved();
      if (saveDebounceTimers[bookId]) {
        clearTimeout(saveDebounceTimers[bookId]);
        delete saveDebounceTimers[bookId];
      }
      get().stopIndexingPoll(bookId);

      set((state) => {
        const { [bookId]: _removed, ...remainingBooks } = state.syncData.books;
        const { [bookId]: _status, ...remainingStatus } = state.indexingStatus;
        const wasActive = state.activeBookId === bookId;
        return {
          books: state.books.filter((b) => b.id !== bookId),
          syncData: { ...state.syncData, books: remainingBooks },
          indexingStatus: remainingStatus,
          activeBookId: wasActive ? null : state.activeBookId,
          activePdf: wasActive ? null : state.activePdf,
          activeMarkdown: wasActive ? null : state.activeMarkdown,
          activeBookPage: wasActive ? 1 : state.activeBookPage,
        };
      });
    } catch (err) {
      set({ bookError: `Delete failed: ${getApiErrorMessage(err)}` });
    } finally {
      set({ loadingLibrary: false });
    }
  },

  updateBookStats: async (
    bookId: string,
    updater: (prev: BookProgress) => BookProgress,
    delayMs: number = ANNOTATION_SAVE_DELAY_MS
  ) => {
    const current = get().syncData.books[bookId] || emptyProgress(get().activeBookPage);
    const next = updater({ ...current });
    const updatedSyncData: SyncData = {
      ...get().syncData,
      books: { ...get().syncData.books, [bookId]: next },
    };
    set({ syncData: updatedSyncData });
    const change = pending.get(bookId);
    if (change) change.mine = next;
    else pending.set(bookId, { bookId, owner: get().user?.email ?? '', base: inStep[bookId] ?? null, mine: next });

    // Debounce network sync per book so continuous scrolling does not storm the backend.
    // Per-book timers: switching books within the debounce window must not drop the
    // previous book's pending save. Always send the latest state at fire time.
    // A save already due sooner is not pushed back: it sends the latest state anyway
    const dueAt = Date.now() + delayMs;
    if (saveDebounceTimers[bookId]) {
      if ((saveDueAt[bookId] ?? Infinity) <= dueAt && delayMs > ANNOTATION_SAVE_DELAY_MS) return;
      clearTimeout(saveDebounceTimers[bookId]);
    }
    saveDueAt[bookId] = dueAt;
    saveDebounceTimers[bookId] = setTimeout(() => sendProgress(bookId), delayMs);
  },

  flushPendingSaves: () => {
    for (const bookId of Object.keys(saveDebounceTimers)) {
      clearTimeout(saveDebounceTimers[bookId]);
      sendProgress(bookId);
    }
  },

  loadBookMarkdown: async (bookId: string) => {
    if (isAiOff()) return;
    set({ loadingMarkdown: true });
    try {
      const res = await fetchBookMarkdown(bookId);
      if (get().activeBookId === bookId) set({ activeMarkdown: res.markdown });
    } catch (err) {
      console.error('Failed to load markdown for book:', err);
      if (get().activeBookId === bookId) set({ activeMarkdown: null });
    } finally {
      set({ loadingMarkdown: false });
    }
  },

  // ── Folders & Directories State Defaults ──
  folders: [],
  activeFolderId: null,
  folderDetails: {},
  loadingFolders: false,

  setActiveFolderId: (activeFolderId) => set({ activeFolderId }),

  loadFolders: async (parentId?: string) => {
    set({ loadingFolders: true });
    try {
      const folders = await fetchDirectories(parentId);
      set({ folders });
    } catch (err) {
      console.error('Failed to load folders:', err);
    } finally {
      set({ loadingFolders: false });
    }
  },

  createFolder: async (name: string, parentFolderId?: string | null) => {
    try {
      const newFolder = await apiCreateDirectory({
        name,
        parent_folder_id: parentFolderId,
      });
      set((state) => ({ folders: [newFolder, ...state.folders] }));
    } catch (err) {
      alert(`Create folder failed: ${getApiErrorMessage(err)}`);
    }
  },

  renameFolder: async (folderId: string, name: string) => {
    try {
      const updated = await apiUpdateDirectory(folderId, { name });
      set((state) => ({
        folders: state.folders.map((f) => (f.id === folderId ? updated : f)),
      }));
    } catch (err) {
      alert(`Rename folder failed: ${getApiErrorMessage(err)}`);
    }
  },

  deleteFolder: async (folderId: string) => {
    if (!window.confirm('Delete this folder from Google Drive?')) return;
    try {
      await apiDeleteDirectory(folderId);
      set((state) => ({
        folders: state.folders.filter((f) => f.id !== folderId),
        activeFolderId:
          state.activeFolderId === folderId ? null : state.activeFolderId,
      }));
    } catch (err) {
      alert(`Delete folder failed: ${getApiErrorMessage(err)}`);
    }
  },

  moveBookToFolder: async (folderId: string, bookId: string) => {
    try {
      await moveBookToDirectory(folderId, bookId);
      set((state) => ({
        books: state.books.map((b) =>
          b.id === bookId ? { ...b, directoryId: folderId } : b
        ),
      }));
      // refresh folders list to update book_count
      get().loadFolders();
    } catch (err) {
      alert(`Move document failed: ${getApiErrorMessage(err)}`);
    }
  },

  removeBookFromFolder: async (folderId: string, bookId: string) => {
    try {
      await removeBookFromDirectory(folderId, bookId);
      set((state) => ({
        books: state.books.map((b) =>
          b.id === bookId ? { ...b, directoryId: null } : b
        ),
      }));
      get().loadFolders();
    } catch (err) {
      alert(`Remove from folder failed: ${getApiErrorMessage(err)}`);
    }
  },

  // ── Indexing & Pipeline State Defaults ──
  indexingStatus: {},

  startIndexing: async (bookId: string) => {
    if (isAiOff()) return;
    // The server has the final say; this only avoids a pointless request
    const previous = get().indexingStatus[bookId];
    if (previous?.status === 'INDEXED' || previous?.status === 'PROCESSING') return;

    const setStatus = (status?: DocumentProcessingResponse) =>
      set((state) => {
        const { [bookId]: _old, ...others } = state.indexingStatus;
        return { indexingStatus: status ? { ...others, [bookId]: status } : others };
      });

    // Optimistic status update
    setStatus({ ...notIndexed(bookId), status: 'PROCESSING' });
    try {
      // Answers already_indexed / already_processing without starting over
      await triggerBookIndex(bookId);
    } catch (err) {
      setStatus(previous);
      alert(`Could not start indexing: ${getApiErrorMessage(err)}`);
    }
    get().pollIndexingStatus(bookId);
  },

  unindexBook: async (bookId: string) => {
    if (isAiOff()) return;
    get().stopIndexingPoll(bookId);
    try {
      await removeBookIndex(bookId);
      set((state) => ({
        indexingStatus: { ...state.indexingStatus, [bookId]: notIndexed(bookId) },
      }));
    } catch (err) {
      alert(`Could not remove from index: ${getApiErrorMessage(err)}`);
    }
  },

  pollIndexingStatus: async (bookId: string) => {
    if (isAiOff()) return;
    get().stopIndexingPoll(bookId);
    const poll: { timer?: ReturnType<typeof setTimeout> } = {};
    indexPolls.set(bookId, poll);

    // Each request is scheduled after the previous one finished, so slow responses never pile up
    const check = async () => {
      const before = get().indexingStatus[bookId]?.status;
      try {
        const status = await fetchBookIndexStatus(bookId);
        if (indexPolls.get(bookId) !== poll) return;
        set((state) => ({
          indexingStatus: { ...state.indexingStatus, [bookId]: status },
          // A finished run may have produced new Markdown
          activeMarkdown:
            before === 'PROCESSING' && status.status === 'INDEXED' && state.activeBookId === bookId
              ? null
              : state.activeMarkdown,
        }));
      } catch {
        // Keep the last known status; while it is PROCESSING the next check retries
        if (indexPolls.get(bookId) !== poll) return;
      }
      if (get().indexingStatus[bookId]?.status === 'PROCESSING') {
        poll.timer = setTimeout(check, INDEX_POLL_MS);
      } else {
        indexPolls.delete(bookId);
      }
    };
    await check();
  },

  stopIndexingPoll: (bookId: string) => {
    clearTimeout(indexPolls.get(bookId)?.timer);
    indexPolls.delete(bookId);
  },

  // ── AI Chat & Scoped RAG State Defaults ──
  chatSessions: [],
  activeSessionId: null,
  activeSession: null,
  chatLoading: false,
  chatError: null,
  chatScope: { type: 'ALL', id: null },

  setChatScope: (chatScope) => set({ chatScope }),

  loadChatSessions: async () => {
    if (isAiOff()) return;
    try {
      const sessions = await fetchChatSessions();
      set({ chatSessions: sessions });
    } catch (err) {
      console.error('Failed to fetch chat sessions:', err);
    }
  },

  createSession: async (
    title = 'New Discussion',
    scopeType?: ScopeType,
    scopeId?: string | null
  ) => {
    const activeBookId = get().activeBookId;
    const finalScopeType = scopeType || (activeBookId ? 'DOCUMENT' : 'ALL');
    const finalScopeId =
      scopeId !== undefined ? scopeId : finalScopeType === 'DOCUMENT' ? activeBookId : null;

    try {
      const created = await apiCreateChatSession({
        title,
        scope_type: finalScopeType,
        scope_id: finalScopeId,
      });

      set((state) => ({
        chatSessions: [created, ...state.chatSessions],
        activeSession: created,
        activeSessionId: created.id,
        chatScope: { type: created.scope_type, id: created.scope_id },
      }));

      return created;
    } catch (err) {
      alert(`Failed to create chat session: ${getApiErrorMessage(err)}`);
      return null;
    }
  },

  selectSession: async (sessionId: string) => {
    set({ activeSessionId: sessionId, chatLoading: true, chatError: null });
    try {
      const session = await fetchChatSession(sessionId);
      // Ignore a slow response for a session the user already switched away from
      if (get().activeSessionId !== sessionId) return;
      set({
        activeSession: session,
        chatScope: { type: session.scope_type, id: session.scope_id },
      });
    } catch (err) {
      if (get().activeSessionId === sessionId) set({ chatError: getApiErrorMessage(err) });
    } finally {
      set({ chatLoading: false });
    }
  },

  deleteSession: async (sessionId: string) => {
    try {
      await apiDeleteChatSession(sessionId);
      const wasActive = get().activeSessionId === sessionId;
      const remaining = get().chatSessions.filter((s) => s.id !== sessionId);
      set({
        chatSessions: remaining,
        ...(wasActive ? { activeSessionId: null, activeSession: null } : {}),
      });
      // The list holds no messages, so the next session has to be loaded
      if (wasActive && remaining.length > 0) await get().selectSession(remaining[0].id);
    } catch (err) {
      console.error('Delete session failed:', err);
      set({ chatError: `Delete session failed: ${getApiErrorMessage(err)}` });
    }
  },

  renameSession: async (sessionId: string, title: string) => {
    try {
      const updated = await updateChatSession(sessionId, title);
      set((state) => ({
        chatSessions: state.chatSessions.map((s) =>
          s.id === sessionId ? { ...s, title: updated.title } : s
        ),
        activeSession:
          state.activeSession?.id === sessionId
            ? { ...state.activeSession, title: updated.title }
            : state.activeSession,
      }));
    } catch (err) {
      console.error('Rename session failed:', err);
      set({ chatError: `Rename session failed: ${getApiErrorMessage(err)}` });
    }
  },

  sendMessage: async (content: string) => {
    const { activeSessionId, activeBookId, createSession } = get();
    let sessionId = activeSessionId;
    if (get().chatLoading) return;

    // If no active session, automatically create one scoped to current document or ALL
    if (!sessionId) {
      const trimmed = content.trim().replace(/\s+/g, ' ');
      const newSession = await createSession(
        trimmed.length > 30 ? `${trimmed.slice(0, 30)}…` : trimmed,
        activeBookId ? 'DOCUMENT' : 'ALL',
        activeBookId
      );
      if (!newSession) return;
      sessionId = newSession.id;
    }

    set({ chatLoading: true, chatError: null });

    // Optimistically append user message
    const tempUserMsgId = `temp-user-${Date.now()}`;
    const tempUserMsg: ChatMessageResponse = {
      id: tempUserMsgId,
      session_id: sessionId,
      role: 'USER',
      content,
      created_at: new Date().toISOString(),
    };

    const tempAssistantMsgId = `temp-ast-${Date.now()}`;
    const tempAssistantMsg: ChatMessageResponse = {
      id: tempAssistantMsgId,
      session_id: sessionId,
      role: 'ASSISTANT',
      content: '',
      created_at: new Date().toISOString(),
    };

    set((state) => {
      if (!state.activeSession || state.activeSession.id !== sessionId) return state;
      return {
        activeSession: {
          ...state.activeSession,
          messages: [...(state.activeSession.messages || []), tempUserMsg, tempAssistantMsg],
        },
      };
    });

    try {
      const stream = apiSendChatMessageStream(sessionId, content);
      for await (const payload of stream) {
        if (payload.chunk) {
          set((state) => {
            if (!state.activeSession || state.activeSession.id !== sessionId) return state;
            const msgs = state.activeSession.messages || [];
            const updatedMsgs = msgs.map((m) =>
              m.id === tempAssistantMsgId ? { ...m, content: m.content + payload.chunk, status: undefined } : m
            );
            return {
              activeSession: {
                ...state.activeSession,
                messages: updatedMsgs,
              },
            };
          });
        } else if (payload.thought) {
          set((state) => {
            if (!state.activeSession || state.activeSession.id !== sessionId) return state;
            const msgs = state.activeSession.messages || [];
            const updatedMsgs = msgs.map((m) =>
              m.id === tempAssistantMsgId ? { ...m, thought: (m.thought || '') + payload.thought } : m
            );
            return {
              activeSession: {
                ...state.activeSession,
                messages: updatedMsgs,
              },
            };
          });
        } else if (payload.status) {
          set((state) => {
            if (!state.activeSession || state.activeSession.id !== sessionId) return state;
            const msgs = state.activeSession.messages || [];
            const updatedMsgs = msgs.map((m) =>
              m.id === tempAssistantMsgId ? { ...m, status: payload.status } : m
            );
            return {
              activeSession: {
                ...state.activeSession,
                messages: updatedMsgs,
              },
            };
          });
        } else if (payload.assistant_message) {
          // Final payload - preserve accumulated thought if present
          set((state) => {
            if (!state.activeSession || state.activeSession.id !== sessionId) return state;
            const msgs = state.activeSession.messages || [];
            const tempAssistant = msgs.find((m) => m.id === tempAssistantMsgId);
            const filtered = msgs.filter(
              (m) => m.id !== tempAssistantMsgId && m.id !== tempUserMsgId
            );
            return {
              activeSession: {
                ...state.activeSession,
                messages: [
                  ...filtered,
                  payload.user_message || tempUserMsg,
                  {
                    ...payload.assistant_message,
                    thought: tempAssistant?.thought,
                    sources: payload.sources,
                    generated_pdf: payload.generated_pdf,
                  },
                ],
              },
            };
          });
          if (payload.generated_pdf) {
            get().loadDriveNotes();
          }
        } else if (payload.error) {
          throw new Error(payload.error);
        }
      }
    } catch (err) {
      if (isNoAnswer(err)) void get().checkConnection();
      set((state) => {
        const next: Partial<AppState> = { chatError: getApiErrorMessage(err) };
        if (state.activeSession && state.activeSession.id === sessionId) {
          // Remove the empty assistant placeholder so no blank bubble is left behind
          next.activeSession = {
            ...state.activeSession,
            messages: (state.activeSession.messages || []).filter(
              (m) => !(m.id === tempAssistantMsgId && !m.content)
            ),
          };
        }
        return next;
      });
    } finally {
      set({ chatLoading: false });
    }
  },

  // ── Global Notes & Semantic Search Defaults ──
  driveNotes: [],
  loadingDriveNotes: false,
  searchResults: [],
  isSearching: false,
  searchQuery: '',

  setSearchQuery: (searchQuery) => set({ searchQuery }),

  loadDriveNotes: async () => {
    if (isAiOff()) return;
    set({ loadingDriveNotes: true });
    try {
      const notes = await fetchDriveNotes();
      set({ driveNotes: notes });
    } catch (err) {
      console.error('Failed to load Drive notes:', err);
    } finally {
      set({ loadingDriveNotes: false });
    }
  },

  performSemanticSearch: async (query: string, scope?: QueryScope) => {
    if (!query.trim() || isAiOff()) {
      set({ searchResults: [], isSearching: false });
      return;
    }

    set({ isSearching: true, searchQuery: query });
    try {
      const finalScope: QueryScope = scope || {
        type: get().activeBookId ? 'DOCUMENT' : 'ALL',
        id: get().activeBookId,
      };

      const res = await querySemanticSearch({
        query,
        scope: finalScope,
        n_results: 8,
      });

      set({ searchResults: res.results || [] });
    } catch (err) {
      console.error('Semantic search failed:', err);
      set({ searchResults: [] });
    } finally {
      set({ isSearching: false });
    }
  },

  clearSearchResults: () => set({ searchResults: [], searchQuery: '' }),
}));

// The library as last seen, for the next start without a connection
let snapshotTimer: ReturnType<typeof setTimeout> | undefined;
useAppStore.subscribe((state, before) => {
  if (
    state.books === before.books &&
    state.folders === before.folders &&
    state.syncData === before.syncData &&
    state.indexingStatus === before.indexingStatus
  ) return;
  clearTimeout(snapshotTimer);
  snapshotTimer = setTimeout(() => {
    const { user, needsAuth, libraryFailed, loadingLibrary, books, folders, syncData, indexingStatus } = useAppStore.getState();
    if (!user || needsAuth || libraryFailed || loadingLibrary) return;
    void saveSnapshot({ user, books, folders, syncData, indexingStatus });
  }, 1000);
});
