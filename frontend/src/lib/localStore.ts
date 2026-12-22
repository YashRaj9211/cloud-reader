// What the app keeps on this device (IndexedDB): the library as last seen, changes that are
// not in Google Drive yet, and PDFs. Every function degrades to "nothing stored" when the
// browser offers no storage, as in some private windows.

import { Book, BookProgress, DocumentProcessingResponse, FolderResponse, SyncData, User } from '../types';

export interface Snapshot {
  user: User;
  books: Book[];
  folders: FolderResponse[];
  syncData: SyncData;
  indexingStatus: Record<string, DocumentProcessingResponse>;
}

/** Changes to one document that have not reached Drive */
export interface PendingChange {
  bookId: string;
  /** Whose library it belongs to: never saved into another account */
  owner: string;
  /** The document's data when it was last in step with Drive; null for a new document */
  base: BookProgress | null;
  mine: BookProgress;
}

interface StoredPdf {
  id: string;
  hash: string;
  size: number;
  usedAt: number;
  /** Chosen by the user to stay; the others make room for newer ones */
  pinned: boolean;
}

const DB_NAME = 'cloudreader';
const MAX_UNPINNED = 12;
const MAX_UNPINNED_BYTES = 400 * 1024 * 1024;

let opening: Promise<IDBDatabase> | null = null;
function open(): Promise<IDBDatabase> {
  opening ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore('meta');
      request.result.createObjectStore('pending', { keyPath: 'bookId' });
      // The list of PDFs is read without loading the files themselves
      request.result.createObjectStore('pdfInfo', { keyPath: 'id' });
      request.result.createObjectStore('pdfFile');
    };
    request.onsuccess = () => {
      // Another tab may need to upgrade or delete the database
      request.result.onversionchange = () => {
        request.result.close();
        opening = null;
      };
      resolve(request.result);
    };
    request.onerror = () => reject(request.error);
  });
  opening.catch(() => {
    opening = null;
  });
  return opening;
}

/** Runs one transaction; resolves once it is safely written */
async function run<T>(
  stores: string[],
  mode: IDBTransactionMode,
  work: (tx: IDBTransaction) => IDBRequest<T> | void,
): Promise<T | undefined> {
  const db = await open();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(stores, mode);
    const request = work(tx);
    tx.oncomplete = () => resolve(request ? request.result : undefined);
    tx.onerror = tx.onabort = () => reject(tx.error);
  });
}

async function quietly<T>(work: Promise<T>, fallback: T): Promise<T> {
  try {
    return await work;
  } catch (err) {
    console.warn('Device storage is not available:', err);
    return fallback;
  }
}

// ── The library as last seen ────────────────────────────────────────────────

export const saveSnapshot = (snapshot: Snapshot) =>
  quietly(run(['meta'], 'readwrite', (tx) => void tx.objectStore('meta').put(snapshot, 'snapshot')), undefined);

export const loadSnapshot = async (): Promise<Snapshot | null> =>
  (await quietly(run<Snapshot>(['meta'], 'readonly', (tx) => tx.objectStore('meta').get('snapshot')), undefined)) ?? null;

// ── Changes waiting for Drive ───────────────────────────────────────────────

/** Returns false if the change could not be kept, so the caller can warn */
export const savePending = (change: PendingChange): Promise<boolean> =>
  quietly(
    run(['pending'], 'readwrite', (tx) => void tx.objectStore('pending').put(change)).then(() => true),
    false,
  );

export const deletePending = (bookId: string) =>
  quietly(run(['pending'], 'readwrite', (tx) => void tx.objectStore('pending').delete(bookId)), undefined);

export const loadPending = async (owner: string): Promise<PendingChange[]> => {
  const all = await quietly(run<PendingChange[]>(['pending'], 'readonly', (tx) => tx.objectStore('pending').getAll()), []);
  return (all ?? []).filter((change) => change.owner === owner);
};

// ── PDFs ────────────────────────────────────────────────────────────────────

const loadPdfList = async (): Promise<StoredPdf[]> =>
  (await quietly(run<StoredPdf[]>(['pdfInfo'], 'readonly', (tx) => tx.objectStore('pdfInfo').getAll()), [])) ?? [];

/** Ids of the documents that open without a connection */
export const listStoredPdfs = async (): Promise<Record<string, { pinned: boolean }>> =>
  Object.fromEntries((await loadPdfList()).map(({ id, pinned }) => [id, { pinned }]));

/** The stored file, unless the one in Drive has changed since (`hash`) */
export async function loadPdf(id: string, hash?: string | null): Promise<Blob | null> {
  const info = (await loadPdfList()).find((p) => p.id === id);
  if (!info || (hash && info.hash && info.hash !== hash)) return null;
  const file = await quietly(run<Blob>(['pdfFile'], 'readonly', (tx) => tx.objectStore('pdfFile').get(id)), undefined);
  if (!file) return null;
  void quietly(
    run(['pdfInfo'], 'readwrite', (tx) => void tx.objectStore('pdfInfo').put({ ...info, usedAt: Date.now() })),
    undefined,
  );
  return file;
}

export async function storePdf(id: string, hash: string | null | undefined, file: Blob, pinned = false): Promise<boolean> {
  const list = await loadPdfList();
  const known = list.find((p) => p.id === id);
  const info: StoredPdf = { id, hash: hash ?? '', size: file.size, usedAt: Date.now(), pinned: pinned || !!known?.pinned };

  // Least recently opened files make room
  const others = list.filter((p) => p.id !== id && !p.pinned).sort((a, b) => b.usedAt - a.usedAt);
  let bytes = info.pinned ? 0 : info.size;
  const outdated = others.filter((p, i) => {
    bytes += p.size;
    return i >= MAX_UNPINNED - 1 || bytes > MAX_UNPINNED_BYTES;
  });
  return quietly(
    run(['pdfInfo', 'pdfFile'], 'readwrite', (tx) => {
      for (const { id: old } of outdated) {
        tx.objectStore('pdfInfo').delete(old);
        tx.objectStore('pdfFile').delete(old);
      }
      tx.objectStore('pdfInfo').put(info);
      tx.objectStore('pdfFile').put(file, id);
    }).then(() => true),
    false,
  );
}

export const removePdf = (id: string) =>
  quietly(
    run(['pdfInfo', 'pdfFile'], 'readwrite', (tx) => {
      tx.objectStore('pdfInfo').delete(id);
      tx.objectStore('pdfFile').delete(id);
    }),
    undefined,
  );

/** Forgets everything, when the user signs out */
export const clearDevice = () =>
  quietly(
    run(['meta', 'pending', 'pdfInfo', 'pdfFile'], 'readwrite', (tx) => {
      for (const name of ['meta', 'pending', 'pdfInfo', 'pdfFile']) tx.objectStore(name).clear();
    }),
    undefined,
  );
