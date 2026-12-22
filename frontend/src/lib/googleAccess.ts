// Google sign-in without the backend, through Google Identity Services ("token model").
// It hands the browser an access token for about an hour. There is no way to renew it in
// the background: a new one needs a click, because Google opens a small window for it.

import { User } from '../types';

const CLIENT_ID: string = import.meta.env.VITE_GOOGLE_CLIENT_ID || '';
/** Without a client id the browser cannot sign in by itself; only stored data is available */
export const canUseDriveDirectly = CLIENT_ID !== '';

const STORAGE_KEY = 'cloudreader_drive_access';
const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
// The same as the backend's: `drive.file` covers the files added with this app, whichever
// way they were added
const SCOPES = [
  'https://www.googleapis.com/auth/userinfo.profile',
  'https://www.googleapis.com/auth/userinfo.email',
  DRIVE_SCOPE,
].join(' ');

interface TokenResponse {
  access_token?: string;
  expires_in?: number | string;
  error?: string;
  error_description?: string;
}
interface GoogleOAuth {
  initTokenClient(config: {
    client_id: string;
    scope: string;
    login_hint?: string;
    prompt?: string;
    callback: (response: TokenResponse) => void;
    error_callback?: (error: { type: string; message?: string }) => void;
  }): { requestAccessToken: () => void };
  hasGrantedAllScopes(response: TokenResponse, ...scopes: string[]): boolean;
}
declare global {
  interface Window {
    google?: { accounts?: { oauth2?: GoogleOAuth } };
  }
}

interface Access {
  token: string;
  expiresAt: number;
  user: User;
}

/** Used when the browser offers no storage; lasts until the page is reloaded */
let inMemory: Access | null = null;

function read(): Access | null {
  try {
    const access: Access | null = inMemory ?? JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
    // Requests started just before the end would fail halfway
    return access && access.expiresAt - 60_000 > Date.now() ? access : null;
  } catch {
    return null;
  }
}

export const getDriveToken = () => read()?.token ?? null;
export const getDriveUser = () => read()?.user ?? null;
export const forgetDriveAccess = () => {
  inMemory = null;
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    /* storage unavailable */
  }
};

let loading: Promise<void> | null = null;
/** Loads Google's script ahead of the click: a window opened after a wait gets blocked */
export function prepareGoogle(): Promise<void> {
  if (!canUseDriveDirectly || window.google?.accounts?.oauth2) return Promise.resolve();
  loading ??= new Promise<void>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => {
      script.remove();
      loading = null;
      reject(new Error('Google cannot be reached. Check your internet connection.'));
    };
    document.head.appendChild(script);
  });
  return loading;
}

/** Asks the user for access. Call it straight from a click. */
export async function requestDriveAccess(email?: string): Promise<User> {
  if (!window.google?.accounts?.oauth2) await prepareGoogle();
  const oauth = window.google?.accounts?.oauth2;
  if (!oauth) throw new Error('Google cannot be reached. Check your internet connection.');

  const response = await new Promise<TokenResponse>((resolve, reject) => {
    oauth
      .initTokenClient({
        client_id: CLIENT_ID,
        scope: SCOPES,
        login_hint: email,
        prompt: '', // ask for permission the first time only
        callback: resolve,
        error_callback: ({ type }) =>
          reject(
            new Error(
              type === 'popup_failed_to_open'
                ? "Your browser blocked Google's window. Allow pop-ups for this site and try again."
                : type === 'popup_closed'
                  ? 'Google Drive was not connected.'
                  : 'Google sign-in did not work. Please try again.',
            ),
          ),
      })
      .requestAccessToken();
  });
  if (response.error || !response.access_token) {
    throw new Error(
      response.error === 'access_denied'
        ? 'Google Drive was not connected.'
        : `Google sign-in failed: ${response.error_description || response.error || 'no access given'}`,
    );
  }
  if (!oauth.hasGrantedAllScopes(response, DRIVE_SCOPE)) {
    throw new Error('Google Drive access is needed. Please try again and tick the box for Google Drive.');
  }

  const res = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
    headers: { Authorization: `Bearer ${response.access_token}` },
  });
  if (!res.ok) throw new Error('Your Google profile could not be read. Please try again.');
  const profile = await res.json();
  const user: User = { id: profile.sub, email: profile.email, name: profile.name || profile.email, picture: profile.picture };
  const access: Access = {
    token: response.access_token,
    expiresAt: Date.now() + Number(response.expires_in || 3600) * 1000,
    user,
  };
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(access));
  } catch {
    inMemory = access;
  }
  return user;
}
