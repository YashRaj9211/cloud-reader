import React, { useState, useSyncExternalStore } from 'react';
import { CloudOff, RefreshCw, X } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { useAppStore } from '../store';
import { canUseDriveDirectly } from '../lib/googleAccess';

/** Shown wherever a feature needs the backend while it is off */
export const AI_OFF = 'AI features are paused because the server is off. Reading and notes work as usual.';

const subscribe = (onChange: () => void) => {
  window.addEventListener('online', onChange);
  window.addEventListener('offline', onChange);
  return () => {
    window.removeEventListener('online', onChange);
    window.removeEventListener('offline', onChange);
  };
};
export const useOnline = () => useSyncExternalStore(subscribe, () => navigator.onLine);

/**
 * Says where the user's changes are going when the backend is not in use, and offers the
 * one click that improves it. `slim` is the version under the reader's top bar, which only
 * appears when something is waiting for the user.
 */
export const ConnectionNotice: React.FC<{ slim?: boolean }> = ({ slim }) => {
  const { connection, unsavedIds, isConnecting, serverNeedsSignIn, connectDrive, login } = useAppStore(
    useShallow((s) => ({
      connection: s.connection,
      unsavedIds: s.unsavedIds,
      isConnecting: s.isConnecting,
      serverNeedsSignIn: s.serverNeedsSignIn,
      connectDrive: s.connectDrive,
      login: s.login,
    })),
  );
  const isOnline = useOnline();
  const [isHidden, setIsHidden] = useState(false);

  if (connection === 'server') return null;
  const isLocal = connection === 'local';
  if (!isLocal && (isHidden || slim)) return null;

  const n = unsavedIds.length;
  const kept = n ? `Changes to ${n === 1 ? 'one document' : `${n} documents`} are kept on this device.` : '';
  const text = isLocal
    ? !isOnline
      ? `No internet. ${kept || 'Documents kept on this device still open.'}`
      : `${kept || 'You see what is kept on this device.'}${canUseDriveDirectly ? '' : ' They are saved to Drive once the server is back.'}`
    : serverNeedsSignIn
      ? 'The server is back. Sign in again to use the AI features.'
      : AI_OFF;
  const action = isLocal
    ? isOnline && canUseDriveDirectly && { label: 'Connect Google Drive', run: connectDrive }
    : serverNeedsSignIn && { label: 'Sign in', run: login };

  return (
    <div
      role="status"
      className={
        slim
          ? 'shrink-0 flex items-center gap-3 pl-4 pr-2 py-1.5 bg-[#FFD21F] text-[#1b1a17] text-[14px] leading-snug'
          : `mt-6 max-w-2xl flex items-center gap-3 rounded-[22px] py-2.5 pl-4 pr-2.5 text-[15px] leading-snug ${
              isLocal
                ? 'bg-[#FFD21F] text-[#1b1a17]'
                : 'bg-white/80 dark:bg-white/[.06] border border-black/5 dark:border-white/10 text-[var(--text)]'
            }`
      }
    >
      <CloudOff size={18} strokeWidth={1.75} className="shrink-0 opacity-70" />
      <span className="flex-1 min-w-0">{text}</span>
      {action && (
        <button
          onClick={action.run}
          disabled={isConnecting}
          className={`shrink-0 inline-flex items-center gap-2 rounded-full h-9 px-4 text-[14px] font-medium cursor-pointer active:scale-[.98] transition-transform disabled:opacity-60 ${
            isLocal ? 'bg-[#16150f] text-white' : 'bg-[#16150f] dark:bg-white text-white dark:text-black'
          }`}
        >
          {isConnecting && <RefreshCw size={14} className="animate-spin" />}
          {/* The full label does not fit beside the text on a phone */}
          {isLocal ? <><span className="sm:hidden">Connect</span><span className="max-sm:hidden">{action.label}</span></> : action.label}
        </button>
      )}
      {!isLocal && (
        <button
          onClick={() => setIsHidden(true)}
          aria-label="Hide this message"
          className="shrink-0 w-9 h-9 rounded-full grid place-items-center text-[var(--text-muted)] hover:text-[var(--text)] cursor-pointer"
        >
          <X size={16} />
        </button>
      )}
    </div>
  );
};
