import { useEffect, useRef } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useAppStore } from '../store';

/**
 * Makes the phone's Back button (and the browser's) close what is on top: search, then chat,
 * notes, the document, the folder. Without this, Back leaves the app in the middle of a
 * document. Each open layer has one history entry, whose state holds its number.
 */
export function useBackButton() {
  const layers = useAppStore(
    useShallow((s) => [
      s.libraryFolderId !== null || s.calendarOpen,
      s.activePdf !== null,
      // Beside the page on large screens, on top of it on small ones
      s.activePdf !== null && s.annotationsOpen && window.innerWidth < 768,
      s.animationStudioOpen,
      s.chatOpen,
      s.commandPaletteOpen,
    ]),
  );
  const depth = layers.filter(Boolean).length;
  const latest = useRef({ depth, layers });
  latest.current = { depth, layers };
  /** A step through the history that the app itself has asked for */
  const isStepping = useRef(false);

  const sync = useRef(() => {
    if (isStepping.current) return; // looked at again when the step has arrived
    const at: number = history.state?.layer ?? 0;
    const { depth: wanted } = latest.current;
    for (let layer = at + 1; layer <= wanted; layer++) history.pushState({ layer }, '');
    if (wanted < at) {
      isStepping.current = true;
      history.go(wanted - at);
    }
  });

  useEffect(() => {
    // After a reload the entry may still carry the number of a layer that is closed now
    history.replaceState({ layer: 0 }, '');
    const onPopState = (e: PopStateEvent) => {
      if (isStepping.current) {
        isStepping.current = false;
        sync.current(); // something may have opened or closed meanwhile
        return;
      }
      const at: number = e.state?.layer ?? 0;
      const { depth: open, layers: now } = latest.current;
      if (at > open) {
        // Forward, to a layer that is no longer there
        isStepping.current = true;
        history.go(open - at);
        return;
      }
      const s = useAppStore.getState();
      const close = [
        () => {
          s.setLibraryFolderId(null);
          s.setCalendarOpen(false);
        },
        s.closeBook,
        () => s.setAnnotationsOpen(false),
        () => s.setAnimationStudioOpen(false),
        () => s.setChatOpen(false),
        () => s.setCommandPaletteOpen(false),
      ];
      let steps = open - at;
      for (let i = now.length - 1; i >= 0 && steps > 0; i--) {
        if (!now[i]) continue;
        close[i]();
        steps--;
      }
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  useEffect(() => sync.current(), [depth]);
}
