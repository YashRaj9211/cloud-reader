import axios, { AxiosError, InternalAxiosRequestConfig } from 'axios';
import {
  Book,
  BookProgress,
  ChatSessionResponse,
  CreateSessionRequest,
  DocumentMarkdownResponse,
  DocumentProcessingResponse,
  FolderCreatePayload,
  FolderDetailResponse,
  FolderResponse,
  FolderUpdatePayload,
  LibraryResponse,
  PdfSource,
  QueryRequest,
  QueryResponse,
  SendMessageResponse,
  SyncData,
  User,
  DocumentNotesGroup,
} from '../types';

import * as drive from './drive';
import { getDriveToken } from './googleAccess';
import { loadPdf, storePdf } from './localStore';
import { mergeProgress } from './mergeProgress';
import { getConnection, isGatewayStatus, isServerUp, reportServerTrouble, ServerDownError } from './connection';

const API_BASE = import.meta.env.VITE_API_URL || '';
/** The backend is not in use: the functions below then go to Google Drive themselves */
const isDirect = () => getConnection() !== 'server';
export const SESSION_TOKEN_KEY = 'cloud_pdf_session_token';

export function getStoredSessionToken(): string | null {
  try {
    return localStorage.getItem(SESSION_TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setStoredSessionToken(token: string | null): void {
  try {
    if (token) {
      localStorage.setItem(SESSION_TOKEN_KEY, token);
    } else {
      localStorage.removeItem(SESSION_TOKEN_KEY);
    }
  } catch { }
}

export const apiClient = axios.create({
  baseURL: API_BASE,
  withCredentials: true,
});

// Request Interceptor: Attach session token
apiClient.interceptors.request.use(
  (config: InternalAxiosRequestConfig) => {
    const token = getStoredSessionToken();
    if (token && !config.headers.Authorization) {
      config.headers.Authorization = `Bearer ${token}`;
    }
    return config;
  },
  (error) => Promise.reject(error)
);

// Response Interceptor: Catch 401 and trigger global logout (excluding initial auth check)
apiClient.interceptors.response.use(
  (response) => response,
  (error: AxiosError) => {
    if (error.response?.status === 401) {
      const url = error.config?.url || '';
      if (!url.includes('/api/auth/me')) {
        notifyAuthExpired();
      }
    } else if (!axios.isCancel(error) && isNoAnswer(error)) {
      reportServerTrouble();
    }
    return Promise.reject(error);
  }
);

/** The request failed without the backend itself having answered */
export function isNoAnswer(error: unknown): boolean {
  if (!axios.isAxiosError(error)) return error instanceof TypeError; // fetch without a connection
  const status = error.response?.status;
  // The dev proxy answers 500 with an empty text body when nothing listens behind it
  return isGatewayStatus(status) || (status === 500 && typeof error.response?.data === 'string');
}

// Helper for extracting clean error message
export function getApiErrorMessage(error: unknown): string {
  if (axios.isAxiosError(error)) {
    let data: any = error.response?.data;
    // Binary requests (responseType: 'arraybuffer') return the JSON error body as bytes
    if (data instanceof ArrayBuffer) {
      try {
        const text = new TextDecoder().decode(data);
        try {
          data = JSON.parse(text);
        } catch {
          data = text;
        }
      } catch {
        data = undefined;
      }
    }
    if (typeof data === 'string' && data.trim()) return data;
    if (data?.detail) {
      return typeof data.detail === 'string' ? data.detail : JSON.stringify(data.detail);
    }
    if (data?.message) return data.message;
    return error.message || 'Network request failed';
  }
  if (error instanceof Error) return error.message;
  return 'An unexpected error occurred';
}

// ── Auth & User API ──────────────────────────────────────────────────────────

export async function getGoogleAuthUrl(redirectUri?: string, state?: string): Promise<string> {
  const params: Record<string, string> = {};
  if (redirectUri) params.redirect_uri = redirectUri;
  const configuredFrontend = import.meta.env.VITE_FRONTEND_URL || import.meta.env.APP_URL;
  const effectiveState = state || (typeof window !== 'undefined' ? (configuredFrontend || window.location.origin) : undefined);
  if (effectiveState) params.state = effectiveState;

  const { data } = await apiClient.get<{ url: string }>('/api/auth/url', { params });
  return data.url;
}

/** Throws a ServerDownError when the backend does not answer: that says nothing about the session */
export async function checkAuthSession(): Promise<{ authenticated: boolean; user?: User }> {
  // Asked at the same time, so a hanging server costs one timeout and not two
  const isUp = isServerUp();
  try {
    const { data } = await apiClient.get<{ authenticated: boolean; user?: User }>('/api/auth/me', { timeout: 8000 });
    // A static host may answer unknown paths with the app's own page
    if (typeof data?.authenticated === 'boolean') return data;
  } catch (error) {
    if (axios.isAxiosError(error) && error.response?.status === 401) return { authenticated: false };
  }
  if (!(await isUp)) throw new ServerDownError();
  return { authenticated: false };
}

export async function fetchUserProfile(): Promise<User> {
  const { data } = await apiClient.get<User>('/api/user/me');
  return data;
}

export async function loginWithToken(payload: {
  code?: string;
  access_token?: string;
  id_token?: string;
  redirect_uri?: string;
}): Promise<{ user: User; session_token: string }> {
  const { data } = await apiClient.post<{
    authenticated: boolean;
    user: User;
    session_token: string;
    access_token?: string;
  }>('/api/auth/token', payload);

  const token = data.session_token || data.access_token || '';
  if (token) {
    setStoredSessionToken(token);
  }

  return { user: data.user, session_token: token };
}

export async function logoutUser(): Promise<void> {
  try {
    if (!isDirect()) await apiClient.post('/api/auth/logout');
  } finally {
    setStoredSessionToken(null);
  }
}

// ── Directories & Folders API ────────────────────────────────────────────────

export async function fetchDirectories(parentId?: string): Promise<FolderResponse[]> {
  if (isDirect()) return drive.fetchFolders();
  const params = parentId ? { parent_id: parentId } : undefined;
  const { data } = await apiClient.get<FolderResponse[]>('/api/directories', { params });
  return data;
}

export async function createDirectory(payload: FolderCreatePayload): Promise<FolderResponse> {
  if (isDirect()) return drive.createFolder(payload.name, payload.parent_folder_id);
  const { data } = await apiClient.post<FolderResponse>('/api/directories', payload);
  return data;
}

export async function fetchDirectoryDetails(directoryId: string): Promise<FolderDetailResponse> {
  const { data } = await apiClient.get<FolderDetailResponse>(`/api/directories/${directoryId}`);
  return data;
}

export async function updateDirectory(
  directoryId: string,
  payload: FolderUpdatePayload
): Promise<FolderResponse> {
  if (isDirect() && payload.name) return drive.renameFolder(directoryId, payload.name);
  const { data } = await apiClient.patch<FolderResponse>(
    `/api/directories/${directoryId}`,
    payload
  );
  return data;
}

export async function deleteDirectory(directoryId: string): Promise<{ message: string }> {
  if (isDirect()) return drive.deleteFolder(directoryId).then(() => ({ message: 'ok' }));
  const { data } = await apiClient.delete<{ message: string }>(`/api/directories/${directoryId}`);
  return data;
}

export async function fetchDirectoryBooks(directoryId: string): Promise<Book[]> {
  const { data } = await apiClient.get<Book[]>(`/api/directories/${directoryId}/books`);
  return data;
}

export async function moveBookToDirectory(
  directoryId: string,
  bookId: string
): Promise<{ message: string }> {
  if (isDirect()) return drive.moveToFolder(bookId, directoryId).then(() => ({ message: 'ok' }));
  const { data } = await apiClient.post<{ message: string }>(
    `/api/directories/${directoryId}/books/${bookId}`
  );
  return data;
}

export async function removeBookFromDirectory(
  directoryId: string,
  bookId: string
): Promise<{ message: string }> {
  if (isDirect()) return drive.removeFromFolder(bookId, directoryId).then(() => ({ message: 'ok' }));
  const { data } = await apiClient.delete<{ message: string }>(
    `/api/directories/${directoryId}/books/${bookId}`
  );
  return data;
}

// ── Books & Drive API ────────────────────────────────────────────────────────

export async function fetchLibrary(): Promise<LibraryResponse> {
  if (isDirect()) return drive.loadLibrary();
  const { data } = await apiClient.get<LibraryResponse>('/api/books');
  return data;
}

/**
 * Where the reader gets a PDF: from this device if it is kept here, else from the backend
 * (pdf.js loads it in ranges, so the first page shows early), else whole from Google Drive.
 */
export function getPdfSource(book: Pick<Book, 'id' | 'contentHash'>): PdfSource {
  const source: PdfSource = {
    url: '',
    httpHeaders: {},
    open: async (onProgress) => {
      const stored = await loadPdf(book.id, book.contentHash);
      source.isRemote = !stored && !isDirect();
      if (stored) return { url: URL.createObjectURL(stored), httpHeaders: {} };
      if (source.isRemote) {
        const token = getStoredSessionToken();
        const version = book.contentHash ? `?v=${encodeURIComponent(book.contentHash)}` : '';
        return {
          url: `${API_BASE || window.location.origin}/api/books/${encodeURIComponent(book.id)}/content${version}`,
          httpHeaders: token ? { Authorization: `Bearer ${token}` } : {},
        };
      }
      if (!getDriveToken()) {
        throw new Error('This document is not kept on this device. Connect Google Drive to open it.');
      }
      const file = await drive.downloadPdf(book.id, onProgress);
      void storePdf(book.id, book.contentHash, file);
      return { url: URL.createObjectURL(file), httpHeaders: {} };
    },
  };
  return source;
}

/** The whole file, to keep it on this device */
export async function fetchPdfFile(book: Pick<Book, 'id' | 'contentHash'>): Promise<Blob> {
  const stored = await loadPdf(book.id, book.contentHash);
  if (stored) return stored;
  if (isDirect()) return drive.downloadPdf(book.id);
  return new Blob([await fetchBookBytes(book.id)], { type: 'application/pdf' });
}

/** Signs the user out of the UI; also used by requests that bypass axios. */
export function notifyAuthExpired(): void {
  setStoredSessionToken(null);
  window.dispatchEvent(new CustomEvent('cloud_pdf:auth_expired'));
}

export async function fetchBookBytes(bookId: string): Promise<ArrayBuffer> {
  const res = await apiClient.get(`/api/books/${bookId}/content`, {
    responseType: 'arraybuffer',
  });
  return res.data;
}

export async function uploadBookFile(file: File): Promise<Book> {
  if (isDirect()) return drive.uploadPdf(file);
  const formData = new FormData();
  formData.append('file', file);

  const { data } = await apiClient.post<Book>('/api/books/upload', formData, {
    headers: { 'Content-Type': 'multipart/form-data' },
  });
  return data;
}

export async function deleteBookFile(bookId: string): Promise<void> {
  if (isDirect()) return drive.deletePdf(bookId);
  await apiClient.delete(`/api/books/${bookId}`);
}

/**
 * Saves a document's page and annotations and returns what is stored now. `base` is the
 * version `progress` started from: without the backend, changes that another device made
 * in the meantime are merged in.
 */
export async function updateBookProgress(
  bookId: string,
  progress: BookProgress,
  base: BookProgress | null = null
): Promise<BookProgress> {
  if (isDirect()) return drive.saveProgress(bookId, (stored) => mergeProgress(base, progress, stored));
  await apiClient.patch(`/api/books/${bookId}/progress`, progress);
  return progress;
}

// ── Indexing & Markdown API ──────────────────────────────────────────────────

export async function triggerBookIndex(
  bookId: string,
  force = false
): Promise<{ status: string; document_id: string; message: string }> {
  const { data } = await apiClient.post<{ status: string; document_id: string; message: string }>(
    `/api/books/${bookId}/index`,
    null,
    force ? { params: { force: true } } : undefined
  );
  return data;
}

export async function fetchBookIndexStatus(bookId: string): Promise<DocumentProcessingResponse> {
  const { data } = await apiClient.get<DocumentProcessingResponse>(
    `/api/books/${bookId}/index-status`
  );
  return data;
}

export async function fetchBookMarkdown(bookId: string): Promise<DocumentMarkdownResponse> {
  const { data } = await apiClient.get<DocumentMarkdownResponse>(
    `/api/books/${bookId}/markdown`
  );
  return data;
}

export async function removeBookIndex(
  bookId: string
): Promise<{ status: string; document_id: string; message: string }> {
  const { data } = await apiClient.delete<{ status: string; document_id: string; message: string }>(
    `/api/books/${bookId}/index`
  );
  return data;
}


// ── AI Chat & Scoped RAG API ─────────────────────────────────────────────────

export async function fetchChatSessions(): Promise<ChatSessionResponse[]> {
  const { data } = await apiClient.get<ChatSessionResponse[]>('/api/chat/sessions');
  return data;
}

export async function createChatSession(
  payload: CreateSessionRequest
): Promise<ChatSessionResponse> {
  const { data } = await apiClient.post<ChatSessionResponse>('/api/chat/sessions', payload);
  return data;
}

export async function fetchChatSession(sessionId: string): Promise<ChatSessionResponse> {
  const { data } = await apiClient.get<ChatSessionResponse>(`/api/chat/sessions/${sessionId}`);
  return data;
}

export async function updateChatSession(
  sessionId: string,
  title: string
): Promise<ChatSessionResponse> {
  const { data } = await apiClient.patch<ChatSessionResponse>(
    `/api/chat/sessions/${sessionId}`,
    { title }
  );
  return data;
}

export async function deleteChatSession(sessionId: string): Promise<{ status: string }> {
  const { data } = await apiClient.delete<{ status: string }>(`/api/chat/sessions/${sessionId}`);
  return data;
}

export async function* sendChatMessageStream(
  sessionId: string,
  message: string
): AsyncGenerator<any> {
  const token = getStoredSessionToken();
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (token) headers['Authorization'] = `Bearer ${token}`;

  const res = await fetch(`${API_BASE}/api/chat/sessions/${sessionId}/message`, {
    method: 'POST',
    credentials: 'include',
    headers,
    body: JSON.stringify({ message }),
  });

  if (!res.ok) {
    if (res.status === 401) {
      notifyAuthExpired();
    }
    let detail = res.statusText;
    try {
      const body = await res.json();
      if (body?.detail) detail = typeof body.detail === 'string' ? body.detail : JSON.stringify(body.detail);
    } catch { /* non-JSON error body */ }
    throw new Error(`Chat request failed (${res.status})${detail ? `: ${detail}` : ''}`);
  }
  if (!res.body) throw new Error('No readable stream');

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    const lines = buffer.split('\n');
    buffer = lines.pop() || '';

    for (const rawLine of lines) {
      const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
      if (line.startsWith('data: ')) {
        const dataStr = line.slice(6);
        if (!dataStr) continue;
        try {
          const data = JSON.parse(dataStr);
          yield data;
        } catch (e) {
          console.error("Failed to parse SSE data", e, dataStr);
        }
      }
    }
  }
}

export async function querySemanticSearch(payload: QueryRequest): Promise<QueryResponse> {
  const { data } = await apiClient.post<QueryResponse>('/api/chat/query', payload);
  return data;
}

// ── Sync & Notes API ─────────────────────────────────────────────────────────

export async function fetchSyncData(): Promise<SyncData> {
  const { data } = await apiClient.get<SyncData>('/api/sync');
  return data;
}

export async function saveSyncData(syncData: SyncData): Promise<SyncData> {
  const { data } = await apiClient.put<SyncData>('/api/sync', syncData);
  return data;
}

// ── Legacy / BookAIPanel RAG API Compatibility ──────────────────────────────

export interface RagStatus {
  book_id: string;
  status: 'pending' | 'processing' | 'completed' | 'failed';
  total_chunks?: number;
  error_message?: string;
  updated_at?: string;
}

export interface ChatSource {
  page: number;
  chunk_index: number;
  text_preview: string;
}

export interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
  sources?: ChatSource[];
  timestamp: string;
}

export interface BookNote {
  id: string;
  book_id: string;
  scope: 'chapter' | 'full';
  chapter_title?: string;
  chapter_index?: number;
  content?: string;
  status: 'pending' | 'generating' | 'completed' | 'failed';
  error_message?: string;
  updated_at?: string;
}

export async function processBook(bookId: string): Promise<{ book_id: string; task_id: string; message: string }> {
  const { data } = await apiClient.post(`/api/books/${bookId}/index`);
  return data;
}

export async function getRagStatus(bookId: string): Promise<RagStatus> {
  const { data } = await apiClient.get<DocumentProcessingResponse>(`/api/books/${bookId}/index-status`);
  return {
    book_id: data.document_id || bookId,
    status: data.status as any,
    total_chunks: data.total_chunks,
    error_message: data.error_message || undefined,
    updated_at: data.completed_at || data.started_at || undefined,
  };
}

export async function* chatWithBookStream(bookId: string, query: string): AsyncGenerator<string> {
  const token = getStoredSessionToken();
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (token) headers['Authorization'] = `Bearer ${token}`;

  const res = await fetch(`${API_BASE}/api/chat/query`, {
    method: 'POST',
    credentials: 'include',
    headers,
    body: JSON.stringify({ query, document_id: bookId }),
  });

  if (!res.ok) throw new Error(`Chat request failed: ${res.statusText}`);
  const data = await res.json();
  if (data?.answer) {
    yield data.answer;
  }
}

export async function generateNotes(
  bookId: string,
  scope: 'chapter' | 'full',
  bookTitle?: string
): Promise<{ book_id: string; scope: string; orchestrator_task_id: string; message: string }> {
  const { data } = await apiClient.post(`/api/notes/generate`, {
    book_id: bookId,
    scope,
    book_title: bookTitle,
  });
  return data;
}

export async function fetchNotes(bookId: string): Promise<BookNote[]> {
  try {
    const { data } = await apiClient.get<BookNote[]>(`/api/notes?book_id=${bookId}`);
    return data;
  } catch {
    return [];
  }
}

export async function retryNote(bookId: string, noteId: string): Promise<{ message: string; note_id: string }> {
  const { data } = await apiClient.post(`/api/notes/${noteId}/retry`, { book_id: bookId });
  return data;
}

export async function clearNotes(bookId: string): Promise<{ message: string }> {
  const { data } = await apiClient.delete(`/api/notes?book_id=${bookId}`);
  return data;
}

export async function fetchDriveNotes(): Promise<DocumentNotesGroup[]> {
  try {
    const { data } = await apiClient.get<DocumentNotesGroup[]>('/api/notes/drive');
    return data || [];
  } catch (err) {
    console.error('Failed to fetch Drive notes:', err);
    return [];
  }
}

