import type { Transition, Variants } from 'motion/react';

/**
 * Central motion tokens. Tweak here to re-tune every animation in the app.
 * Springs for physical movement, short tweens for opacity/colour.
 */
export const spring = {
  /** Panels, drawers, sliding indicators */
  panel: { type: 'spring', stiffness: 380, damping: 36, mass: 0.9 } as Transition,
  /** Small controls: pills, buttons, toggles */
  snappy: { type: 'spring', stiffness: 520, damping: 34 } as Transition,
  /** Content entering the page */
  soft: { type: 'spring', bounce: 0.15, visualDuration: 0.45 } as Transition,
};

export const tween = {
  fast: { duration: 0.15, ease: [0.22, 1, 0.36, 1] } as Transition,
  base: { duration: 0.25, ease: [0.22, 1, 0.36, 1] } as Transition,
};

/** Fade + rise, for page-level content */
export const fadeUp: Variants = {
  hidden: { opacity: 0, y: 10 },
  show: { opacity: 1, y: 0, transition: spring.soft },
  exit: { opacity: 0, y: -6, transition: tween.fast },
};

/** Plain cross-fade */
export const fade: Variants = {
  hidden: { opacity: 0 },
  show: { opacity: 1, transition: tween.base },
  exit: { opacity: 0, transition: tween.fast },
};

/** Parent that staggers its children in */
export const stagger = (delay = 0.035): Variants => ({
  hidden: {},
  show: { transition: { staggerChildren: delay, delayChildren: 0.04 } },
});

/** List row that slides in from the left */
export const listItem: Variants = {
  hidden: { opacity: 0, x: -8 },
  show: { opacity: 1, x: 0, transition: spring.soft },
};

/** Floating menus / popovers */
export const popover: Variants = {
  hidden: { opacity: 0, scale: 0.96, y: -4 },
  show: { opacity: 1, scale: 1, y: 0, transition: tween.fast },
  exit: { opacity: 0, scale: 0.97, transition: { duration: 0.1 } },
};

/** Shared hover/tap for clickable controls */
export const press = {
  whileHover: { scale: 1.04 },
  whileTap: { scale: 0.94 },
  transition: spring.snappy,
};
