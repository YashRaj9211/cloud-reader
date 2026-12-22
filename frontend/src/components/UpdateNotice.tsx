import React, { useEffect, useState } from 'react';
import { registerSW } from 'virtual:pwa-register';

/**
 * Starts the service worker, which opens the app without a connection, and says when a new
 * version is ready. The page is never reloaded by itself: someone may be writing a note.
 */
export const UpdateNotice: React.FC = () => {
  const [update, setUpdate] = useState<(() => void) | null>(null);
  useEffect(() => {
    const apply = registerSW({ onNeedRefresh: () => setUpdate(() => () => void apply(true)) });
  }, []);
  if (!update) return null;
  return (
    <div
      role="status"
      className="fixed z-[60] left-1/2 -translate-x-1/2 bottom-[calc(6.5rem+var(--safe-bottom))] w-max max-w-[calc(100%-2rem)] flex items-center gap-3 rounded-full bg-[#16150f] dark:bg-white text-white dark:text-black py-1.5 pl-5 pr-1.5 text-[14px] shadow-[0_14px_40px_-14px_rgba(0,0,0,.5)]"
    >
      A new version is ready
      <button onClick={update} className="h-9 px-4 rounded-full bg-white/20 dark:bg-black/10 font-medium cursor-pointer">
        Reload
      </button>
      <button onClick={() => setUpdate(null)} className="h-9 pr-3 opacity-70 cursor-pointer">
        Later
      </button>
    </div>
  );
};

export default UpdateNotice;
