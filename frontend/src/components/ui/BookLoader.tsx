import React, { useEffect, useState } from 'react';

// The 8 sequential animation frames derived from frontend/book.txt
// Each frame is exactly 42 characters wide and 17 lines high.
export const BOOK_ASCII_FRAMES: readonly string[][] = [
  // Frame 0: Flat open book at rest
  [
    '     .%%-                        -%%.     ',
    '     @@@@@@@@@%+          +%@@@@@@@@@     ',
    '     @@@@@@@@@@@@@.    .@@@@@@@@@@@@@     ',
    '@@+  @@@@@@@@@@@@@@=  =@@@@@@@@@@@@@@  +@@',
    '@@+  @@@@@@@@@@@@@@@  @@@@@@@@@@@@@@@  +@@',
    '@@+  @@@@@@@@@@@@@@@  @@@@@@@@@@@@@@@  +@@',
    '@@+  @@@@@@@@@@@@@@@  @@@@@@@@@@@@@@@  +@@',
    '@@+  @@@@@@@@@@@@@@@  @@@@@@@@@@@@@@@  +@@',
    '@@+  @@@@@@@@@@@@@@@  @@@@@@@@@@@@@@@  +@@',
    '@@+  @@@@@@@@@@@@@@@  @@@@@@@@@@@@@@@  +@@',
    '@@+  @@@@@@@@@@@@@@@  @@@@@@@@@@@@@@@  +@@',
    '@@+  @@@@@@@@@@@@@@@  @@@@@@@@@@@@@@@  +@@',
    '@@+  @@@@@@@@@@@@@@@  @@@@@@@@@@@@@@@  +@@',
    '@@@:    :::-@@@@@@@@  @@@@@@@@-:::    :@@@',
    '@@@@@#++++-     =@@@  @@@=     -++++#@@@@@',
    '@@@@@@@@@@@@@@@-   +  +   -@@@@@@@@@@@@@@@',
    ' %.                                    .% ',
  ],
  // Frame 1: Right page outer edge lifts and curls inward
  [
    '     .%%-                        :%%.     ',
    '     @@@@@@@@@%+          +%@@@@@@@@*     ',
    '     @@@@@@@@@@@@@.    .@@@@@@@@@@@@:     ',
    '@@+  @@@@@@@@@@@@@@=  =@@@@@@@@@@@@(   +@@',
    '@@+  @@@@@@@@@@@@@@@  @@@@@@@@@@@@@%   +@@',
    '@@+  @@@@@@@@@@@@@@@  @@@@@@@@@@@@@%   +@@',
    '@@+  @@@@@@@@@@@@@@@  @@@@@@@@@@@@@%   +@@',
    '@@+  @@@@@@@@@@@@@@@  @@@@@@@@@@@@@%   +@@',
    '@@+  @@@@@@@@@@@@@@@  @@@@@@@@@@@@@%   +@@',
    '@@+  @@@@@@@@@@@@@@@  @@@@@@@@@@@@@%   +@@',
    '@@+  @@@@@@@@@@@@@@@  @@@@@@@@@@@@@%   +@@',
    '@@+  @@@@@@@@@@@@@@@  @@@@@@@@@@@@@%   +@@',
    '@@+  @@@@@@@@@@@@@@@  @@@@@@@@@@@@@%   +@@',
    '@@@:    :::-@@@@@@@@  @@@@@@@@-:::-:  :@@@',
    '@@@@@#++++-     =@@@  @@@=     -+++*#@@@@@',
    '@@@@@@@@@@@@@@@-   +  +   -@@@@@@@@@@@@@@@',
    ' %.                                    .% ',
  ],
  // Frame 2: Page rises higher, curving upwards at ~35 degrees
  [
    '     .%%-                   .++- -%%.     ',
    '     @@@@@@@@@%+          +%@@@@@|@@@     ',
    '     @@@@@@@@@@@@@.    .@@@@@@@@@/@@@     ',
    '@@+  @@@@@@@@@@@@@@=  =@@@@@@@@@/  @@  +@@',
    '@@+  @@@@@@@@@@@@@@@  @@@@@@@@@/   @@  +@@',
    '@@+  @@@@@@@@@@@@@@@  @@@@@@@@/    @@  +@@',
    '@@+  @@@@@@@@@@@@@@@  @@@@@@@/     @@  +@@',
    '@@+  @@@@@@@@@@@@@@@  @@@@@@/      @@  +@@',
    '@@+  @@@@@@@@@@@@@@@  @@@@@/       @@  +@@',
    '@@+  @@@@@@@@@@@@@@@  @@@@/        @@  +@@',
    '@@+  @@@@@@@@@@@@@@@  @@@/         @@  +@@',
    '@@+  @@@@@@@@@@@@@@@  @@/          @@  +@@',
    '@@+  @@@@@@@@@@@@@@@  @/           @@  +@@',
    '@@@:    :::-@@@@@@@@  @@@@@@@@-:::    :@@@',
    '@@@@@#++++-     =@@@  @@@=     -++++#@@@@@',
    '@@@@@@@@@@@@@@@-   +  +   -@@@@@@@@@@@@@@@',
    ' %.                                    .% ',
  ],
  // Frame 3: Page at ~65 degrees, approaching the center spine
  [
    '     .%%-              :%%|      -%%.     ',
    '     @@@@@@@@@%+      =@@@|       @@@     ',
    '     @@@@@@@@@@@@@.  .@@@@| .@@@@@@@@     ',
    '@@+  @@@@@@@@@@@@@@= =@@@@| @@@@@@@@@  +@@',
    '@@+  @@@@@@@@@@@@@@@ @@@@@| @@@@@@@@@  +@@',
    '@@+  @@@@@@@@@@@@@@@ @@@@|  @@@@@@@@@  +@@',
    '@@+  @@@@@@@@@@@@@@@ @@@@|  @@@@@@@@@  +@@',
    '@@+  @@@@@@@@@@@@@@@ @@@|   @@@@@@@@@  +@@',
    '@@+  @@@@@@@@@@@@@@@ @@@|   @@@@@@@@@  +@@',
    '@@+  @@@@@@@@@@@@@@@ @@|    @@@@@@@@@  +@@',
    '@@+  @@@@@@@@@@@@@@@ @@|    @@@@@@@@@  +@@',
    '@@+  @@@@@@@@@@@@@@@ @|     @@@@@@@@@  +@@',
    '@@+  @@@@@@@@@@@@@@@ @|     @@@@@@@@@  +@@',
    '@@@:    :::-@@@@@@@@  @@@@@@@@-:::    :@@@',
    '@@@@@#++++-     =@@@  @@@=     -++++#@@@@@',
    '@@@@@@@@@@@@@@@-   +  +   -@@@@@@@@@@@@@@@',
    ' %.                                    .% ',
  ],
  // Frame 4: Page directly vertical at the spine apex (90 degrees)
  [
    '     .%%-              |  |      -%%.     ',
    '     @@@@@@@@@%+       |@@|       @@@     ',
    '     @@@@@@@@@@@@@.    |@@| .@@@@@@@@     ',
    '@@+  @@@@@@@@@@@@@@=   |@@| =@@@@@@@@  +@@',
    '@@+  @@@@@@@@@@@@@@@   |@@| @@@@@@@@@  +@@',
    '@@+  @@@@@@@@@@@@@@@   |@@| @@@@@@@@@  +@@',
    '@@+  @@@@@@@@@@@@@@@   |@@| @@@@@@@@@  +@@',
    '@@+  @@@@@@@@@@@@@@@   |@@| @@@@@@@@@  +@@',
    '@@+  @@@@@@@@@@@@@@@   |@@| @@@@@@@@@  +@@',
    '@@+  @@@@@@@@@@@@@@@   |@@| @@@@@@@@@  +@@',
    '@@+  @@@@@@@@@@@@@@@   |@@| @@@@@@@@@  +@@',
    '@@+  @@@@@@@@@@@@@@@   |@@| @@@@@@@@@  +@@',
    '@@+  @@@@@@@@@@@@@@@   |@@| @@@@@@@@@  +@@',
    '@@@:    :::-@@@@@@@@   :@@: @@@@-:::  :@@@',
    '@@@@@#++++-     =@@@    ++   @@=  -+++#@@@',
    '@@@@@@@@@@@@@@@-   +    ++   -@@@@@@@@@@@@',
    ' %.                                    .% ',
  ],
  // Frame 5: Page crosses spine, arching leftwards at ~115 degrees
  [
    '     .%%-      |%%:              -%%.     ',
    '     @@@|       |@@@=         +%@@@@@     ',
    '     @@@@@@@@. |@@@@.      .@@@@@@@@@     ',
    '@@+  @@@@@@@@@ |@@@@= =@@@@@@@@@@@@@@  +@@',
    '@@+  @@@@@@@@@ |@@@@@ @@@@@@@@@@@@@@@  +@@',
    '@@+  @@@@@@@@@  |@@@@ @@@@@@@@@@@@@@@  +@@',
    '@@+  @@@@@@@@@  |@@@@ @@@@@@@@@@@@@@@  +@@',
    '@@+  @@@@@@@@@   |@@@ @@@@@@@@@@@@@@@  +@@',
    '@@+  @@@@@@@@@   |@@@ @@@@@@@@@@@@@@@  +@@',
    '@@+  @@@@@@@@@    |@@ @@@@@@@@@@@@@@@  +@@',
    '@@+  @@@@@@@@@    |@@ @@@@@@@@@@@@@@@  +@@',
    '@@+  @@@@@@@@@     |@ @@@@@@@@@@@@@@@  +@@',
    '@@+  @@@@@@@@@     |@ @@@@@@@@@@@@@@@  +@@',
    '@@@:    :::-@@@@@@@@  @@@@@@@@-:::    :@@@',
    '@@@@@#++++-     =@@@  @@@=     -++++#@@@@@',
    '@@@@@@@@@@@@@@@-   +  +   -@@@@@@@@@@@@@@@',
    ' %.                                    .% ',
  ],
  // Frame 6: Page landing down on left stack at ~145 degrees
  [
    '     .%%- -++:                   -%%.     ',
    '     @@@|@@@@@%+          +%@@@@@@@@@     ',
    '     @@@\\@@@@@@@@@.    .@@@@@@@@@@@@@     ',
    '@@+  @@  \\@@@@@@@@@=  =@@@@@@@@@@@@@@  +@@',
    '@@+  @@   \\@@@@@@@@@  @@@@@@@@@@@@@@@  +@@',
    '@@+  @@    \\@@@@@@@@  @@@@@@@@@@@@@@@  +@@',
    '@@+  @@     \\@@@@@@@  @@@@@@@@@@@@@@@  +@@',
    '@@+  @@      \\@@@@@@  @@@@@@@@@@@@@@@  +@@',
    '@@+  @@       \\@@@@@  @@@@@@@@@@@@@@@  +@@',
    '@@+  @@        \\@@@@  @@@@@@@@@@@@@@@  +@@',
    '@@+  @@         \\@@@  @@@@@@@@@@@@@@@  +@@',
    '@@+  @@          \\@@  @@@@@@@@@@@@@@@  +@@',
    '@@+  @@           \\@  @@@@@@@@@@@@@@@  +@@',
    '@@@:    :::-@@@@@@@@  @@@@@@@@-:::    :@@@',
    '@@@@@#++++-     =@@@  @@@=     -++++#@@@@@',
    '@@@@@@@@@@@@@@@-   +  +   -@@@@@@@@@@@@@@@',
    ' %.                                    .% ',
  ],
  // Frame 7: Page settling with subtle fluttering contact into rest
  [
    '     .%%:                        -%%.     ',
    '     *@@@@@@@@%+          +%@@@@@@@@@     ',
    '     :@@@@@@@@@@@@.    .@@@@@@@@@@@@@     ',
    '@@+   )@@@@@@@@@@@@=  =@@@@@@@@@@@@@@  +@@',
    '@@+   %@@@@@@@@@@@@@  @@@@@@@@@@@@@@@  +@@',
    '@@+   %@@@@@@@@@@@@@  @@@@@@@@@@@@@@@  +@@',
    '@@+   %@@@@@@@@@@@@@  @@@@@@@@@@@@@@@  +@@',
    '@@+   %@@@@@@@@@@@@@  @@@@@@@@@@@@@@@  +@@',
    '@@+   %@@@@@@@@@@@@@  @@@@@@@@@@@@@@@  +@@',
    '@@+   %@@@@@@@@@@@@@  @@@@@@@@@@@@@@@  +@@',
    '@@+   %@@@@@@@@@@@@@  @@@@@@@@@@@@@@@  +@@',
    '@@+   %@@@@@@@@@@@@@  @@@@@@@@@@@@@@@  +@@',
    '@@+   %@@@@@@@@@@@@@  @@@@@@@@@@@@@@@  +@@',
    '@@@:  :-:::@@@@@@@@@  @@@@@@@@-:::    :@@@',
    '@@@@@#*+++-     =@@@  @@@=     -++++#@@@@@',
    '@@@@@@@@@@@@@@@-   +  +   -@@@@@@@@@@@@@@@',
    ' %.                                    .% ',
  ],
];

export type BookLoaderColor =
  | 'brand'
  | 'amber'
  | 'emerald'
  | 'cyan'
  | 'violet'
  | 'monochrome'
  | (string & {});

export type BookLoaderSize = 'xs' | 'sm' | 'md' | 'lg' | 'xl' | 'fullscreen';
export type BookLoaderSpeed = 'slow' | 'normal' | 'fast' | number;

const COLOR_MAP: Record<string, { text: string; glow: string; bar: string }> = {
  brand: {
    text: 'text-[#fa5d19]',
    glow: 'rgba(250, 93, 25, 0.25)',
    bar: 'bg-[#fa5d19]',
  },
  amber: {
    text: 'text-amber-500 dark:text-amber-400',
    glow: 'rgba(245, 158, 11, 0.25)',
    bar: 'bg-amber-500',
  },
  emerald: {
    text: 'text-emerald-500 dark:text-emerald-400',
    glow: 'rgba(16, 185, 129, 0.25)',
    bar: 'bg-emerald-500',
  },
  cyan: {
    text: 'text-cyan-500 dark:text-cyan-400',
    glow: 'rgba(6, 182, 212, 0.25)',
    bar: 'bg-cyan-500',
  },
  violet: {
    text: 'text-violet-500 dark:text-violet-400',
    glow: 'rgba(139, 92, 246, 0.25)',
    bar: 'bg-violet-500',
  },
  monochrome: {
    text: 'text-stone-800 dark:text-stone-200',
    glow: 'rgba(168, 162, 158, 0.18)',
    bar: 'bg-stone-800 dark:bg-stone-200',
  },
};

const SPEED_MAP: Record<string, number> = {
  slow: 160,
  normal: 100,
  fast: 65,
};

// Font sizing config for different ASCII loader scales - compact & refined
const SIZE_CONFIG: Record<
  BookLoaderSize,
  {
    fontSize: string;
    lineHeight: string;
    spacing: string;
    titleSize: string;
    subtextSize: string;
  }
> = {
  xs: {
    fontSize: 'text-[3px]',
    lineHeight: 'leading-[3.4px]',
    spacing: 'gap-1',
    titleSize: 'text-[11px]',
    subtextSize: 'text-[9px]',
  },
  sm: {
    fontSize: 'text-[4.2px]',
    lineHeight: 'leading-[4.8px]',
    spacing: 'gap-1.5',
    titleSize: 'text-xs font-medium',
    subtextSize: 'text-[10px]',
  },
  md: {
    fontSize: 'text-[5.4px]',
    lineHeight: 'leading-[6.2px]',
    spacing: 'gap-2',
    titleSize: 'text-xs font-semibold',
    subtextSize: 'text-[11px]',
  },
  lg: {
    fontSize: 'text-[7px]',
    lineHeight: 'leading-[7.8px]',
    spacing: 'gap-2.5',
    titleSize: 'text-sm font-semibold',
    subtextSize: 'text-xs',
  },
  xl: {
    fontSize: 'text-[8.5px]',
    lineHeight: 'leading-[9.5px]',
    spacing: 'gap-3',
    titleSize: 'text-base font-bold',
    subtextSize: 'text-xs',
  },
  fullscreen: {
    fontSize: 'text-[5.8px] sm:text-[7px]',
    lineHeight: 'leading-[6.6px] sm:leading-[7.8px]',
    spacing: 'gap-3.5',
    titleSize: 'text-base sm:text-lg font-bold tracking-tight',
    subtextSize: 'text-xs font-mono',
  },
};

export interface BookLoaderProps {
  /** Size variant of the ASCII book */
  size?: BookLoaderSize;
  /** Custom scaling multiplier (e.g. 0.8, 0.6) */
  scale?: number;
  /** Primary status message displayed beneath the flipping book */
  text?: React.ReactNode;
  /** Secondary subtitle or tip */
  subtext?: React.ReactNode;
  /** Color theme ('brand' | 'amber' | 'emerald' | 'cyan' | 'violet' | 'monochrome' | custom) */
  color?: BookLoaderColor;
  /** Animation speed */
  speed?: BookLoaderSpeed;
  /** Whether to animate the page flip or render statically at Frame 0 */
  animated?: boolean;
  /** Page flip direction ('rtl' for traditional right-to-left, 'ltr' for reverse) */
  direction?: 'rtl' | 'ltr';
  /** Renders full screen centered overlay with backdrop */
  fullscreen?: boolean;
  /** Ambient glowing radial backdrop behind ASCII art */
  showGlow?: boolean;
  /** Optional loading progress (0 - 100) or true for indeterminate shimmer bar */
  progress?: number | boolean;
  /** Extra container className */
  className?: string;
  /** Extra pre element className */
  preClassName?: string;
  /** Card container mode with border & translucent backdrop */
  card?: boolean;
}

/**
 * Modular ASCII Book Loader with smooth page-flipping animation
 */
export const BookLoader: React.FC<BookLoaderProps> = ({
  size = 'md',
  scale,
  text,
  subtext,
  color = 'brand',
  speed = 'normal',
  animated = true,
  direction = 'rtl',
  fullscreen = false,
  showGlow = true,
  progress,
  className = '',
  preClassName = '',
  card = false,
}) => {
  const [frameIndex, setFrameIndex] = useState(0);

  const delay = typeof speed === 'number' ? speed : SPEED_MAP[speed] ?? 100;
  const totalFrames = BOOK_ASCII_FRAMES.length;

  useEffect(() => {
    if (!animated) {
      setFrameIndex(0);
      return;
    }

    const timer = setInterval(() => {
      setFrameIndex((prev) => {
        if (direction === 'rtl') {
          return (prev + 1) % totalFrames;
        } else {
          return (prev - 1 + totalFrames) % totalFrames;
        }
      });
    }, delay);

    return () => clearInterval(timer);
  }, [animated, delay, direction, totalFrames]);

  const activeColor = COLOR_MAP[color] ?? {
    text: color.startsWith('text-') ? color : 'text-[#fa5d19]',
    glow: 'rgba(250, 93, 25, 0.25)',
    bar: 'bg-[#fa5d19]',
  };

  const currentFrame = BOOK_ASCII_FRAMES[frameIndex];
  const sizeCfg = SIZE_CONFIG[size] || SIZE_CONFIG.md;

  const content = (
    <div
      className={`flex flex-col items-center justify-center select-none ${sizeCfg.spacing} ${className}`}
      role="status"
      aria-label={typeof text === 'string' ? text : 'Loading'}
    >
      {/* ASCII Art Container with Optional Glow */}
      <div className="relative flex items-center justify-center">
        {showGlow && (
          <div
            className="absolute inset-0 -m-4 blur-xl rounded-full opacity-60 pointer-events-none transition-all duration-300"
            style={{
              backgroundColor: activeColor.glow,
            }}
          />
        )}

        {/* The ASCII Canvas */}
        <pre
          className={`relative z-10 font-mono font-bold whitespace-pre cursor-default tracking-tighter ${sizeCfg.fontSize} ${sizeCfg.lineHeight} ${activeColor.text} ${preClassName}`}
          style={{
            transform: scale ? `scale(${scale})` : undefined,
            transformOrigin: 'center center',
            fontFamily:
              '"JetBrains Mono", "Fira Code", ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
            textShadow: showGlow ? `0 0 12px ${activeColor.glow}` : 'none',
          }}
        >
          {currentFrame.join('\n')}
        </pre>
      </div>

      {/* Primary Text */}
      {text && (
        <div
          className={`text-center font-medium text-stone-900 dark:text-stone-100 ${sizeCfg.titleSize}`}
        >
          {text}
        </div>
      )}

      {/* Subtext */}
      {subtext && (
        <div
          className={`text-center text-stone-500 dark:text-stone-400 max-w-sm ${sizeCfg.subtextSize}`}
        >
          {subtext}
        </div>
      )}

      {/* Optional Progress Bar */}
      {progress !== undefined && (
        <div className="w-36 max-w-full h-1 bg-stone-200 dark:bg-stone-800 rounded-full overflow-hidden mt-1 relative">
          {typeof progress === 'number' ? (
            <div
              className={`h-full transition-all duration-300 rounded-full ${activeColor.bar}`}
              style={{ width: `${Math.min(Math.max(progress, 0), 100)}%` }}
            />
          ) : (
            <div
              className={`h-full w-1/3 rounded-full animate-[shimmer_1.5s_infinite] ${activeColor.bar}`}
              style={{
                animation: 'indeterminateProgress 1.4s ease-in-out infinite',
              }}
            />
          )}
        </div>
      )}
    </div>
  );

  if (fullscreen) {
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-stone-50/90 dark:bg-[#0c0c0c]/90 backdrop-blur-md transition-colors">
        {content}
      </div>
    );
  }

  if (card) {
    return (
      <div className="p-6 rounded-2xl bg-white/70 dark:bg-stone-900/70 border border-stone-200/80 dark:border-stone-800/80 shadow-lg backdrop-blur-sm">
        {content}
      </div>
    );
  }

  return content;
};

/* -------------------------------------------------------------------------- */
/*                                BookAsciiIcon                               */
/* -------------------------------------------------------------------------- */

export interface BookAsciiIconProps {
  /** Target pixel size or standard preset ('xs' | 'sm' | 'md' | 'lg' | number) */
  size?: number | 'xs' | 'sm' | 'md' | 'lg';
  /** Whether to animate page flipping */
  animated?: boolean;
  /** Speed of page turn in ms */
  speed?: BookLoaderSpeed;
  /** Color theme or Tailwind color string */
  color?: BookLoaderColor;
  /** Extra container className */
  className?: string;
  /** Accessibility title */
  title?: string;
  /** Flip direction */
  direction?: 'rtl' | 'ltr';
}

const ICON_SIZE_MAP: Record<string, number> = {
  xs: 16,
  sm: 20,
  md: 24,
  lg: 32,
};

/**
 * Compact, icon-sized ASCII book with optional continuous page-flip animation.
 * Scaled mathematically using SVG viewBox for pixel-perfect integration into
 * navbars, buttons, headers, tabs, and status badges.
 */
export const BookAsciiIcon: React.FC<BookAsciiIconProps> = ({
  size = 'md',
  animated = true,
  speed = 'normal',
  color = 'brand',
  className = '',
  title = 'Book',
  direction = 'rtl',
}) => {
  const [frameIndex, setFrameIndex] = useState(0);

  const delay = typeof speed === 'number' ? speed : SPEED_MAP[speed] ?? 100;
  const totalFrames = BOOK_ASCII_FRAMES.length;

  useEffect(() => {
    if (!animated) {
      setFrameIndex(0);
      return;
    }

    const timer = setInterval(() => {
      setFrameIndex((prev) => {
        if (direction === 'rtl') {
          return (prev + 1) % totalFrames;
        } else {
          return (prev - 1 + totalFrames) % totalFrames;
        }
      });
    }, delay);

    return () => clearInterval(timer);
  }, [animated, delay, direction, totalFrames]);

  const px = typeof size === 'number' ? size : ICON_SIZE_MAP[size] ?? 24;
  const currentFrame = BOOK_ASCII_FRAMES[frameIndex];

  const activeColor = COLOR_MAP[color] ?? {
    text: color.startsWith('text-') ? color : 'text-[#fa5d19]',
    glow: 'rgba(250, 93, 25, 0.25)',
    bar: 'bg-[#fa5d19]',
  };

  // 42 chars width * 9.6px ≈ 403.2, 17 lines * 15px ≈ 255
  return (
    <span
      className={`inline-flex items-center justify-center shrink-0 ${activeColor.text} ${className}`}
      style={{
        width: px,
        height: px,
      }}
      role="img"
      aria-label={title}
      title={title}
    >
      <svg
        viewBox="0 0 410 260"
        width={px}
        height={px}
        preserveAspectRatio="xMidYMid meet"
        className="overflow-visible"
      >
        <text
          x="50%"
          y="18"
          textAnchor="middle"
          fill="currentColor"
          fontFamily='"JetBrains Mono", "Courier New", monospace'
          fontWeight="bold"
          fontSize="14.5"
          letterSpacing="-0.5px"
        >
          {currentFrame.map((line, idx) => (
            <tspan key={idx} x="50%" dy={idx === 0 ? 0 : 14.8}>
              {line}
            </tspan>
          ))}
        </text>
      </svg>
    </span>
  );
};

// Aliases for developer convenience
export const BookIcon = BookAsciiIcon;

export default BookLoader;
