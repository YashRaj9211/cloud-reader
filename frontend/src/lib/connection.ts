// Where data comes from right now. The app needs the backend only for AI features; the
// library, the PDFs and all annotations live in the user's Google Drive, which the browser
// can use by itself when the backend is stopped.

/**
 * `server`: everything goes through the backend.
 * `drive`:  the backend is down; the browser talks to Google Drive directly.
 * `local`:  neither is available (no signal, or Google access has run out); the app works
 *           with what is kept on this device and catches up later.
 */
export type Connection = 'server' | 'drive' | 'local';

const API_BASE = import.meta.env.VITE_API_URL || '';
const HEALTH_TIMEOUT_MS = 6000;

let current: Connection = 'server';
export const getConnection = () => current;
/** Called by the store only, which holds the same value for the UI */
export const setConnectionMode = (next: Connection) => {
  current = next;
};

export class ServerDownError extends Error {
  constructor() {
    super('The server cannot be reached.');
  }
}

/** Whether the backend answers. A proxy's error page or the app's own index.html does not count. */
export async function isServerUp(): Promise<boolean> {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), HEALTH_TIMEOUT_MS);
  try {
    const res = await fetch(`${API_BASE}/api/health`, {
      signal: abort.signal,
      cache: 'no-store',
      credentials: 'omit',
    });
    return res.ok && (await res.json())?.status === 'healthy';
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

/** Status codes that a proxy or tunnel sends when nothing is running behind it */
export const isGatewayStatus = (status?: number) =>
  status === undefined || (status >= 502 && status <= 504) || (status >= 520 && status <= 530);

/** Asks the store to check the server after a request failed without an answer from it */
export const reportServerTrouble = () => window.dispatchEvent(new CustomEvent('cloud_pdf:server_trouble'));
