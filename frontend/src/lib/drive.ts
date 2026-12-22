// The library straight from Google Drive, without the backend. It must read and write the
// same way as backend/app/services/google_drive_service.py and library_service.py: both
// work on the same files, and on the same cloud_pdf_reader_sync.json.

import { Book, BookProgress, FolderResponse, LibraryResponse, SyncData } from '../types';
import { emptyProgress } from '../utils/helpers';
import { forgetDriveAccess, getDriveToken } from './googleAccess';

const FILES = 'https://www.googleapis.com/drive/v3/files';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3/files';
const FOLDER_MIME = 'application/vnd.google-apps.folder';
const SYNC_FILE = 'cloud_pdf_reader_sync.json';
const NOTES_ROOT_NAME = 'Cloud PDF Reader Notes';
const PDF_FIELDS = 'id,name,size,md5Checksum,createdTime,modifiedTime,parents';
const FOLDER_FIELDS = 'id,name,parents,createdTime,modifiedTime';

/** Google access is missing or has run out */
export class DriveAccessError extends Error {
  constructor() {
    super('Connect Google Drive first.');
  }
}
export class DriveError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

interface DriveFile {
  id: string;
  name?: string;
  size?: string;
  md5Checksum?: string;
  createdTime?: string;
  modifiedTime?: string;
  parents?: string[];
}

async function request(url: string, init: RequestInit = {}): Promise<Response> {
  const token = getDriveToken();
  if (!token) throw new DriveAccessError();
  const res = await fetch(url, { ...init, headers: { ...init.headers, Authorization: `Bearer ${token}` } });
  if (res.status === 401) {
    forgetDriveAccess();
    throw new DriveAccessError();
  }
  if (!res.ok) {
    let reason = '';
    try {
      reason = (await res.json())?.error?.message || '';
    } catch {
      /* no readable body */
    }
    throw new DriveError(reason || `Google Drive answered with error ${res.status}.`, res.status);
  }
  return res;
}

async function list(query: string, fields: string, orderBy: string): Promise<DriveFile[]> {
  const files: DriveFile[] = [];
  let pageToken = '';
  do {
    const params = new URLSearchParams({
      q: query,
      fields: `nextPageToken,files(${fields})`,
      pageSize: '1000',
      orderBy,
      ...(pageToken ? { pageToken } : {}),
    });
    const data = await (await request(`${FILES}?${params}`)).json();
    files.push(...(data.files ?? []));
    pageToken = data.nextPageToken ?? '';
  } while (pageToken);
  return files;
}

const listPdfs = () => list("mimeType = 'application/pdf' and trashed = false", PDF_FIELDS, 'modifiedTime desc');
const listFolders = () => list(`mimeType = '${FOLDER_MIME}' and trashed = false`, FOLDER_FIELDS, 'name');

function multipart(metadata: object, type: string, content: BlobPart): { body: Blob; type: string } {
  const boundary = `cloudreader_${Math.random().toString(36).slice(2)}`;
  const body = new Blob([
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n`,
    `--${boundary}\r\nContent-Type: ${type}\r\n\r\n`,
    content,
    `\r\n--${boundary}--\r\n`,
  ]);
  return { body, type: `multipart/related; boundary=${boundary}` };
}

// ── The sync file ───────────────────────────────────────────────────────────

type RawSync = { books?: Record<string, unknown>; [key: string]: unknown };

async function findSyncFile(): Promise<string | null> {
  // Errors propagate: taking them for "no file" would create a second, empty one
  return (await list(`name = '${SYNC_FILE}' and trashed = false`, 'id', 'createdTime'))[0]?.id ?? null;
}

async function readSync(fileId: string): Promise<RawSync> {
  const text = await (await request(`${FILES}/${fileId}?alt=media`, { cache: 'no-store' })).text();
  if (!text.trim()) return {};
  const data = JSON.parse(text);
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new DriveError(`${SYNC_FILE} is damaged.`, 0);
  return data;
}

async function createSync(data: RawSync): Promise<string> {
  const { body, type } = multipart(
    { name: SYNC_FILE, mimeType: 'application/json' },
    'application/json',
    JSON.stringify(data),
  );
  const res = await request(`${UPLOAD}?uploadType=multipart`, { method: 'POST', headers: { 'Content-Type': type }, body });
  return (await res.json()).id;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** A stored entry with every list present; null if it cannot be read */
function toProgress(entry: unknown): BookProgress | null {
  if (!isRecord(entry)) return null;
  const progress = { ...emptyProgress(1), lastReadTime: '', ...entry } as BookProgress;
  for (const key of ['highlights', 'notes', 'inkStrokes', 'shapes', 'textBoxes'] as const) {
    if (!Array.isArray(progress[key])) (progress[key] as unknown[]) = [];
  }
  return progress;
}

let queue: Promise<unknown> = Promise.resolve();
/** One read-modify-write at a time, across tabs too where the browser can do that */
function exclusively<T>(work: () => Promise<T>): Promise<T> {
  const guarded = () =>
    navigator.locks ? (navigator.locks.request('cloudreader-sync-file', work) as Promise<T>) : work();
  const result = queue.then(guarded, guarded);
  queue = result.catch(() => {});
  return result;
}

/**
 * Changes one document's entry in the sync file. The file is read right before it is
 * written, and other entries are kept as they are, even if this version cannot read them.
 * `change` gets the stored entry and returns the new one, or null to remove it.
 */
function changeEntry(
  bookId: string,
  change: (stored: BookProgress | null) => BookProgress | null,
): Promise<BookProgress | null> {
  return exclusively(async () => {
    const fileId = await findSyncFile();
    const raw = fileId ? await readSync(fileId) : {};
    const books = isRecord(raw.books) ? raw.books : (raw.books = {});
    const next = change(toProgress(books[bookId]));
    if (next) books[bookId] = next;
    else if (bookId in books) delete books[bookId];
    else return null;
    if (fileId) {
      await request(`${UPLOAD}/${fileId}?uploadType=media`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(raw),
      });
    } else {
      await createSync(raw);
    }
    return next;
  });
}

export const saveProgress = (bookId: string, change: (stored: BookProgress | null) => BookProgress) =>
  changeEntry(bookId, change) as Promise<BookProgress>;

// ── Library ─────────────────────────────────────────────────────────────────

const toFolder = (f: DriveFile, bookCount = 0): FolderResponse => ({
  id: f.id,
  name: f.name || 'Untitled Folder',
  parent_folder_id: f.parents?.[0] ?? null,
  created_time: f.createdTime,
  modified_time: f.modifiedTime,
  book_count: bookCount,
});

/** Ids of the AI notes folder(s) and the folders in them, which the library leaves out */
function notesFolderIds(folders: DriveFile[]): Set<string> {
  const roots = new Set(folders.filter((f) => f.name === NOTES_ROOT_NAME).map((f) => f.id));
  const children = folders.filter((f) => f.parents?.some((p) => roots.has(p))).map((f) => f.id);
  return new Set([...roots, ...children]);
}

export async function loadLibrary(): Promise<LibraryResponse> {
  const [sync, pdfs, folders] = await Promise.all([
    findSyncFile().then(async (id) => ({ id, raw: id ? await readSync(id) : {} })),
    listPdfs(),
    listFolders(),
  ]);
  const syncData: SyncData = { books: {} };
  for (const [id, entry] of Object.entries(isRecord(sync.raw.books) ? sync.raw.books : {})) {
    const progress = toProgress(entry);
    if (progress) syncData.books[id] = progress;
  }

  const notes = notesFolderIds(folders);
  const known = new Set(folders.map((f) => f.id));
  const counts: Record<string, number> = {};
  for (const pdf of pdfs) for (const parent of pdf.parents ?? []) counts[parent] = (counts[parent] ?? 0) + 1;

  const books = pdfs
    .filter((pdf) => !pdf.parents?.some((p) => notes.has(p)))
    .map((pdf): Book => {
      const progress = syncData.books[pdf.id];
      return {
        id: pdf.id,
        name: pdf.name || 'Untitled.pdf',
        size: pdf.size ? Number(pdf.size) : undefined,
        createdTime: pdf.createdTime,
        currentPage: progress?.currentPage ?? 1,
        totalPages: progress?.totalPages ?? 1,
        lastReadTime: progress?.lastReadTime || undefined,
        directoryId: pdf.parents?.find((p) => known.has(p)) ?? null,
        contentHash: pdf.md5Checksum ?? null,
      } as Book;
    });
  return {
    books,
    syncData,
    syncFileId: sync.id,
    folders: folders.filter((f) => !notes.has(f.id)).map((f) => toFolder(f, counts[f.id])),
    indexStatuses: null, // only the backend knows; the last known ones are kept
  };
}

export async function fetchFolders(): Promise<FolderResponse[]> {
  const folders = await listFolders();
  const notes = notesFolderIds(folders);
  return folders.filter((f) => !notes.has(f.id)).map((f) => toFolder(f));
}

// ── Files ───────────────────────────────────────────────────────────────────

/** `onProgress` gets the share downloaded so far, 0–1 */
export async function downloadPdf(id: string, onProgress?: (share: number) => void): Promise<Blob> {
  const res = await request(`${FILES}/${encodeURIComponent(id)}?alt=media`);
  const total = Number(res.headers.get('Content-Length'));
  if (!res.body || !total || !onProgress) return res.blob();
  const chunks: BlobPart[] = [];
  let received = 0;
  const reader = res.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    received += value.length;
    onProgress(Math.min(1, received / total));
  }
  return new Blob(chunks, { type: 'application/pdf' });
}

/** Whether Google Drive answers and still accepts our access */
export async function canReachDrive(): Promise<boolean> {
  try {
    await request(`${FILES}?pageSize=1&fields=files(id)`);
    return true;
  } catch {
    return false;
  }
}

export async function uploadPdf(file: File): Promise<Book> {
  const start = new TextDecoder('latin1').decode(await file.slice(0, 1024).arrayBuffer());
  if (!start.includes('%PDF-')) throw new DriveError('This file is not a valid PDF.', 400);
  const { body, type } = multipart({ name: file.name, mimeType: 'application/pdf' }, 'application/pdf', file);
  const res = await request(`${UPLOAD}?uploadType=multipart&fields=${PDF_FIELDS}`, {
    method: 'POST',
    headers: { 'Content-Type': type },
    body,
  });
  const created: DriveFile = await res.json();
  return {
    id: created.id,
    name: created.name || file.name,
    size: file.size,
    createdTime: created.createdTime,
    currentPage: 1,
    totalPages: 1,
    contentHash: created.md5Checksum ?? null,
  } as Book;
}

export async function deletePdf(id: string): Promise<void> {
  try {
    await request(`${FILES}/${id}`, { method: 'DELETE' });
  } catch (err) {
    // Already gone from Drive: still remove what is kept about it
    if (!(err instanceof DriveError && err.status === 404)) throw err;
  }
  await changeEntry(id, () => null).catch((err) => console.error('Sync entry not removed:', err));
}

const json = (method: string, body: object): RequestInit => ({
  method,
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});

export const createFolder = async (name: string, parentId?: string | null): Promise<FolderResponse> =>
  toFolder(
    await (
      await request(
        `${FILES}?fields=${FOLDER_FIELDS}`,
        json('POST', { name, mimeType: FOLDER_MIME, ...(parentId ? { parents: [parentId] } : {}) }),
      )
    ).json(),
  );

export const renameFolder = async (id: string, name: string): Promise<FolderResponse> =>
  toFolder(await (await request(`${FILES}/${id}?fields=${FOLDER_FIELDS}`, json('PATCH', { name }))).json());

export const deleteFolder = async (id: string): Promise<void> => {
  await request(`${FILES}/${id}`, { method: 'DELETE' });
};

export async function moveToFolder(bookId: string, folderId: string): Promise<void> {
  const { parents = [] }: DriveFile = await (await request(`${FILES}/${bookId}?fields=parents`)).json();
  const params = new URLSearchParams({ addParents: folderId, fields: 'id' });
  const others = parents.filter((p) => p !== folderId);
  if (others.length) params.set('removeParents', others.join(','));
  await request(`${FILES}/${bookId}?${params}`, { method: 'PATCH' });
}

export const removeFromFolder = async (bookId: string, folderId: string): Promise<void> => {
  await request(`${FILES}/${bookId}?${new URLSearchParams({ removeParents: folderId, fields: 'id' })}`, { method: 'PATCH' });
};
