// Installing the app on the home screen. Chrome and Edge offer it through an event that
// comes once, early; on an iPhone the user has to do it through the Share menu.

import { useSyncExternalStore } from 'react';

interface InstallEvent extends Event {
  prompt: () => Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

let offer: InstallEvent | null = null;
const listeners = new Set<() => void>();
const setOffer = (event: InstallEvent | null) => {
  offer = event;
  listeners.forEach((notify) => notify());
};

if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault(); // offered in the account menu instead of a banner over the page
    setOffer(event as InstallEvent);
  });
  window.addEventListener('appinstalled', () => setOffer(null));
}

export const isInstalled = () =>
  window.matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;

const isIos = () =>
  /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

/** How the app can be installed here: by a `prompt`, by hand on an iPhone (`share`), or not */
export function useInstall(): { way: 'prompt' | 'share' | null; install: () => Promise<void> } {
  const event = useSyncExternalStore(
    (notify) => {
      listeners.add(notify);
      return () => listeners.delete(notify);
    },
    () => offer,
  );
  return {
    way: isInstalled() ? null : event ? 'prompt' : isIos() ? 'share' : null,
    install: async () => {
      await event?.prompt();
      setOffer(null); // the event can be used only once
    },
  };
}
