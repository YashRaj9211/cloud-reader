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
  FolderUpdatePayload,
  GlobalNoteItem,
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
  fetchBookBytes,
  fetchBookIndexStatus,
  fetchBulkIndexStatuses,
  fetchBookMarkdown,
  fetchChatSession,
  fetchChatSessions,
  fetchDirectories,
  fetchDirectoryDetails,
  fetchDriveNotes,
  fetchGlobalNotes,
  fetchLibrary,
  getApiErrorMessage,
  getGoogleAuthUrl,
  getStoredSessionToken,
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
import { emptyProgress } from '../utils/helpers';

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
  activeBookBytes: ArrayBuffer | null;
  activeBookPage: number;
  syncFileId: string | null;
  syncData: SyncData;
  isSaving: boolean;
  loadingLibrary: boolean;
  loadingBookData: boolean;
  bookError: string | null;
  activeMarkdown: string | null;
  loadingMarkdown: boolean;
  loadLibrary: () => Promise<void>;
  selectBook: (bookId: string) => Promise<void>;
  changePage: (page: number) => void;
  uploadBook: (file: File) => Promise<void>;
  deleteBook: (bookId: string) => Promise<void>;
  updateBookStats: (
    bookId: string,
    updater: (prev: BookProgress) => BookProgress
  ) => Promise<void>;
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
  pollingTimers: Record<string, number>;
  loadAllIndexingStatuses: () => Promise<void>;
  startIndexing: (bookId: string, force?: boolean) => Promise<void>;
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
  globalNotes: GlobalNoteItem[];
  driveNotes: DocumentNotesGroup[];
  loadingDriveNotes: boolean;
  searchResults: QueryChunkResult[];
  isSearching: boolean;
  searchQuery: string;
  loadGlobalNotes: () => Promise<void>;
  loadDriveNotes: () => Promise<void>;
  performSemanticSearch: (query: string, scope?: QueryScope) => Promise<void>;
  clearSearchResults: () => void;
  setSearchQuery: (query: string) => void;
}

/**
 * Map any document identifier to the library's book id (the Google Drive file id).
 * Chat citations and vector-search hits carry the backend's internal Document UUID;
 * the bulk index-status map is keyed by both ids, which lets us translate.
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
const saveDebounceTimers: Record<string, ReturnType<typeof setTimeout>> = {};

// Global auth expired listener
if (typeof window !== 'undefined') {
  window.addEventListener('cloud_pdf:auth_expired', () => {
    Object.values(useAppStore.getState().pollingTimers).forEach((id) => window.clearInterval(id));
    useAppStore.setState({
      user: null,
      needsAuth: true,
      loadingInit: false,
      pollingTimers: {},
      authError: 'Your Google session expired. Please sign in again.',
    });
  });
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
        // Auto-load library, indexing statuses, folders, notes & chat sessions on successful auth
        get().loadLibrary(); // also loads bulk indexing statuses
        get().loadFolders();
        get().loadDriveNotes();
        get().loadChatSessions();
      } else {
        set({ needsAuth: true });
      }
    } catch (err) {
      set({ needsAuth: true, authError: getApiErrorMessage(err) });
    } finally {
      isAuthInitializing = false;
      set({ loadingInit: false });
    }
  },

  login: async () => {
    set({ loadingInit: true, authError: null });
    try {
      const authUrl = await getGoogleAuthUrl();
      if (typeof window !== 'undefined') {
        window.location.href = authUrl;
      }
    } catch (err) {
      set({ loadingInit: false, authError: getApiErrorMessage(err) });
    }
  },

  logout: async () => {
    try {
      await logoutUser();
    } catch (err) {
      console.error('Logout error:', err);
    } finally {
      // Clear timers (index polling + pending annotation saves)
      const { pollingTimers } = get();
      Object.values(pollingTimers).forEach((id) => window.clearInterval(id as any));
      Object.keys(saveDebounceTimers).forEach((id) => {
        clearTimeout(saveDebounceTimers[id]);
        delete saveDebounceTimers[id];
      });

      set({
        user: null,
        needsAuth: true,
        books: [],
        activeBookId: null,
        activeBookBytes: null,
        activeMarkdown: null,
        syncData: { books: {} },
        syncFileId: null,
        indexingStatus: {},
        chatSessions: [],
        activeSession: null,
        activeSessionId: null,
        chatScope: { type: 'ALL', id: null },
        folders: [],
        driveNotes: [],
        globalNotes: [],
        searchResults: [],
        searchQuery: '',
        pollingTimers: {},
        chatOpen: false,
        activeAnimation: null,
        animationStudioOpen: false,
      });
    }
  },

  setAuthError: (authError) => set({ authError }),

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
  activeBookBytes: null,
  activeBookPage: 1,
  syncFileId: null,
  syncData: { books: {} },
  isSaving: false,
  loadingLibrary: false,
  loadingBookData: false,
  bookError: null,
  activeMarkdown: null,
  loadingMarkdown: false,

  setBookError: (bookError) => set({ bookError }),

  loadLibrary: async () => {
    set({ loadingLibrary: true, bookError: null });
    try {
      const data = await fetchLibrary();
      const books = data.books || [];
      const syncData = data.syncData || { books: {} };
      set({
        books,
        syncData,
        syncFileId: data.syncFileId || null,
      });

      // Load all indexing statuses concurrently
      get().loadAllIndexingStatuses();

      if (books.length > 0 && !get().activeBookId) {
        const sorted = [...books].sort((a, b) => {
          const tA = a.lastReadTime ? new Date(a.lastReadTime).getTime() : 0;
          const tB = b.lastReadTime ? new Date(b.lastReadTime).getTime() : 0;
          return tB - tA;
        });
        const target = sorted[0];
        await get().selectBook(target.id);
      }
    } catch (err) {
      set({ bookError: getApiErrorMessage(err) });
    } finally {
      set({ loadingLibrary: false });
    }
  },

  selectBook: async (requestedId: string) => {
    const bookId = resolveLibraryBookId(requestedId, get());
    if (get().activeBookId === bookId && (get().activeBookBytes || get().loadingBookData)) {
      return;
    }

    // Persist previous book's page before switching
    const prevBookId = get().activeBookId;
    const prevPage = get().activeBookPage;
    if (prevBookId && prevPage) {
      try {
        localStorage.setItem(`cloudreader_last_page_${prevBookId}`, String(prevPage));
        localStorage.setItem(`cloudreader_last_time_${prevBookId}`, String(Date.now()));
      } catch (e) { }
    }

    set({
      activeBookId: bookId,
      activeBookBytes: null,
      loadingBookData: true,
      bookError: null,
      activeMarkdown: null,
    });

    try {
      const bytes = await fetchBookBytes(bookId);
      // User switched to another book while this one was downloading: drop it
      if (get().activeBookId !== bookId) return;

      // Determine last read page with multi-tier fallback, respecting timestamps:
      const cached = get().syncData.books[bookId];
      const bookObj = get().books.find((b) => b.id === bookId);
      const localSaved = parseInt(
        localStorage.getItem(`cloudreader_last_page_${bookId}`) || '0',
        10
      );
      const localSavedTime = parseInt(
        localStorage.getItem(`cloudreader_last_time_${bookId}`) || '0',
        10
      );

      const cachedTime = cached?.lastReadTime ? new Date(cached.lastReadTime).getTime() : 0;
      const bookObjTime = bookObj?.lastReadTime ? new Date(bookObj.lastReadTime).getTime() : 0;

      let page = 1;
      
      const candidates = [
        { page: cached?.currentPage || 0, time: cachedTime },
        { page: bookObj?.currentPage || 0, time: bookObjTime },
        { page: localSaved, time: localSavedTime }
      ].filter(c => c.page > 0);

      if (candidates.length > 0) {
        // Sort descending by time to pick the most recently saved page
        candidates.sort((a, b) => b.time - a.time);
        page = candidates[0].page;
      }

      set({
        activeBookBytes: bytes,
        activeBookPage: page,
      });

      // Also auto-poll if book is currently in PROCESSING state
      get().pollIndexingStatus(bookId);
    } catch (err) {
      if (get().activeBookId !== bookId) return;
      set({ bookError: `Failed to download file: ${getApiErrorMessage(err)}` });
    } finally {
      if (get().activeBookId === bookId) set({ loadingBookData: false });
    }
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

      updateBookStats(activeBookId, (prev) => ({
        ...prev,
        currentPage: page,
        lastReadTime: new Date().toISOString(),
      }));
    }
  },

  uploadBook: async (file: File) => {
    set({ loadingLibrary: true, bookError: null });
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
      }));
      await get().selectBook(newBook.id);
    } catch (err) {
      set({ bookError: `Upload failed: ${getApiErrorMessage(err)}` });
    } finally {
      set({ loadingLibrary: false });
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
      // A pending debounced save would PATCH the deleted book back into the sync file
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
          activeBookBytes: wasActive ? null : state.activeBookBytes,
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
    updater: (prev: BookProgress) => BookProgress
  ) => {
    const current = get().syncData.books[bookId] || emptyProgress(get().activeBookPage);
    const next = updater({ ...current });
    const updatedSyncData: SyncData = {
      ...get().syncData,
      books: { ...get().syncData.books, [bookId]: next },
    };
    set({ syncData: updatedSyncData });

    // Debounce network sync per book so continuous scrolling does not storm the backend.
    // Per-book timers: switching books within the debounce window must not drop the
    // previous book's pending save. Always send the latest state at fire time.
    if (saveDebounceTimers[bookId]) clearTimeout(saveDebounceTimers[bookId]);
    saveDebounceTimers[bookId] = setTimeout(async () => {
      delete saveDebounceTimers[bookId];
      const latest = get().syncData.books[bookId];
      if (!latest) return;
      set({ isSaving: true });
      try {
        await updateBookProgress(bookId, latest);
      } catch (err) {
        console.error('Annotation sync failed:', err);
      } finally {
        set({ isSaving: false });
      }
    }, 600);
  },

  loadBookMarkdown: async (bookId: string) => {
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
  pollingTimers: {},

  loadAllIndexingStatuses: async () => {
    try {
      const statuses = await fetchBulkIndexStatuses();
      if (!statuses) return;

      set((state) => ({
        indexingStatus: {
          ...state.indexingStatus,
          ...statuses,
        },
      }));

      // Check for any books currently processing and ensure polling is running
      Object.entries(statuses).forEach(([id, status]) => {
        if (status.status === 'PROCESSING' && !get().pollingTimers[id]) {
          get().pollIndexingStatus(id);
        }
      });
    } catch (err) {
      console.warn('Failed to pre-fetch bulk indexing statuses:', err);
    }
  },

  startIndexing: async (bookId: string, force = false) => {
    // Client-side guard: never re-index a book that is already indexed / in progress
    const existing = get().indexingStatus[bookId]?.status;
    if (!force && (existing === 'INDEXED' || existing === 'PROCESSING')) {
      return;
    }
    try {
      // Optimistic status update
      set((state) => ({
        indexingStatus: {
          ...state.indexingStatus,
          [bookId]: {
            id: bookId,
            document_id: bookId,
            status: 'PROCESSING',
            total_pages: 0,
            total_chunks: 0,
            processed_chunks: 0,
          },
        },
      }));

      // Server returns already_indexed / already_processing without re-running;
      // polling then refreshes the real status either way.
      await triggerBookIndex(bookId, force);
      get().pollIndexingStatus(bookId);
    } catch (err) {
      alert(`Could not start indexing: ${getApiErrorMessage(err)}`);
      set((state) => ({
        indexingStatus: {
          ...state.indexingStatus,
          [bookId]: {
            id: bookId,
            document_id: bookId,
            status: 'FAILED',
            total_pages: 0,
            total_chunks: 0,
            processed_chunks: 0,
            error_message: getApiErrorMessage(err),
          },
        },
      }));
    }
  },

  unindexBook: async (bookId: string) => {
    get().stopIndexingPoll(bookId);
    try {
      await removeBookIndex(bookId);
      // Reset the book's indexing status in store to NOT_INDEXED
      set((state) => ({
        indexingStatus: {
          ...state.indexingStatus,
          [bookId]: {
            id: bookId,
            document_id: bookId,
            status: 'NOT_INDEXED' as any,
            total_pages: 0,
            total_chunks: 0,
            processed_chunks: 0,
          },
        },
        activeMarkdown: state.activeBookId === bookId ? null : state.activeMarkdown,
      }));
    } catch (err) {
      alert(`Could not remove from index: ${getApiErrorMessage(err)}`);
    }
  },

  pollIndexingStatus: async (bookId: string) => {
    // Clear any existing poll timer for this book
    get().stopIndexingPoll(bookId);

    const check = async () => {
      try {
        const status = await fetchBookIndexStatus(bookId);
        set((state) => ({
          indexingStatus: {
            ...state.indexingStatus,
            [bookId]: status,
          },
        }));

        // Stop polling once finished, failed, or unindexed
        if (status.status === 'INDEXED' || status.status === 'FAILED' || status.status === 'UPLOADED') {
          get().stopIndexingPoll(bookId);
        }
      } catch (err) {
        const httpStatus = (err as any)?.response?.status;
        if (httpStatus === 404) {
          // Document unknown to the backend: genuinely not indexed
          set((state) => ({
            indexingStatus: {
              ...state.indexingStatus,
              [bookId]: {
                id: bookId,
                document_id: bookId,
                status: 'NOT_INDEXED' as any,
                total_pages: 0,
                total_chunks: 0,
                processed_chunks: 0,
              },
            },
          }));
          get().stopIndexingPoll(bookId);
        } else if (!get().indexingStatus[bookId]) {
          // Transient error (network/401/5xx) with no known status: leave undefined
          // ("unknown") rather than claiming NOT_INDEXED; keep previous status otherwise.
          get().stopIndexingPoll(bookId);
        }
        // Otherwise keep the previous status; an active poll will retry.
      }
    };

    // Initial check
    await check();

    // Another poll for this book may have started while we awaited; clear it so
    // only one interval exists (an overwritten id used to leak and poll forever).
    get().stopIndexingPoll(bookId);

    const currentStatus = get().indexingStatus[bookId];
    if (currentStatus?.status === 'PROCESSING' && get().user) {
      const intervalId = window.setInterval(check, 2500);
      set((state) => ({
        pollingTimers: {
          ...state.pollingTimers,
          [bookId]: intervalId,
        },
      }));
    }
  },

  stopIndexingPoll: (bookId: string) => {
    const existing = get().pollingTimers[bookId];
    if (existing) {
      window.clearInterval(existing);
      set((state) => {
        const next = { ...state.pollingTimers };
        delete next[bookId];
        return { pollingTimers: next };
      });
    }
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
      set((state) => {
        const filtered = state.chatSessions.filter((s) => s.id !== sessionId);
        const nextActive =
          state.activeSessionId === sessionId
            ? filtered.length > 0
              ? filtered[0].id
              : null
            : state.activeSessionId;
        return {
          chatSessions: filtered,
          activeSessionId: nextActive,
          activeSession: filtered.find((s) => s.id === nextActive) || null,
        };
      });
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
  globalNotes: [],
  driveNotes: [],
  loadingDriveNotes: false,
  searchResults: [],
  isSearching: false,
  searchQuery: '',

  setSearchQuery: (searchQuery) => set({ searchQuery }),

  loadGlobalNotes: async () => {
    try {
      const notes = await fetchGlobalNotes();
      set({ globalNotes: notes });
    } catch (err) {
      console.error('Failed to load global notes:', err);
    }
  },

  loadDriveNotes: async () => {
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
    if (!query.trim()) {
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
