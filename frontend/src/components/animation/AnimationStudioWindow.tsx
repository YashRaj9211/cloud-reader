import React, { useState, useRef, useCallback, memo } from 'react';
import {
  Play, Pause, RotateCcw, Maximize2, Minimize2, X,
  Code2, Copy, Check, Sparkles, ExternalLink,
  ChevronDown, ChevronUp, BookOpen, Palette,
} from 'lucide-react';
import { useAppStore } from '../../store';
import { useShallow } from 'zustand/react/shallow';

interface AnimationStudioWindowProps {
  onJumpToPage?: (pageNumber: number, documentId?: string) => void;
}

// NOC warm-paper palette constants
const NOC = {
  bg:     '#F5F2EB',
  bgAlt:  '#EDE8DA',
  bgCode: '#F0EBE0',
  ink:    '#282820',
  soft:   '#6A6456',
  border: '#DDD8C8',
  red:    '#C84B31',   // coral — focal mover / forces
  blue:   '#46789A',   // slate — velocity / secondary
  green:  '#64904A',   // sage — fields / environment
  gold:   '#D2964A',   // amber — attractors / labels
  plum:   '#7A5566',   // muted plum — fourth accent
};

// The five NOC accent swatches shown in the palette card
const SWATCHES = [
  { color: NOC.red,   label: 'Focal / Force' },
  { color: NOC.blue,  label: 'Velocity' },
  { color: NOC.green, label: 'Field' },
  { color: NOC.gold,  label: 'Attractor' },
  { color: NOC.plum,  label: 'Secondary' },
];

export const AnimationStudioWindow: React.FC<AnimationStudioWindowProps> = memo(
  function AnimationStudioWindow({ onJumpToPage }) {
    const {
      activeAnimation,
      animationStudioOpen,
      setAnimationStudioOpen,
      activeBookPage,
      books,
      activeBookId,
      setChatOpen,
    } = useAppStore(
    useShallow((s) => ({ activeAnimation: s.activeAnimation, animationStudioOpen: s.animationStudioOpen, setAnimationStudioOpen: s.setAnimationStudioOpen, activeBookPage: s.activeBookPage, books: s.books, activeBookId: s.activeBookId, setChatOpen: s.setChatOpen })),
  );

    const [isDocked,      setIsDocked]      = useState(false);
    const [playbackSpeed, setPlaybackSpeed] = useState<number>(1);
    const [isPlaying,     setIsPlaying]     = useState(true);
    const [showCode,      setShowCode]      = useState(false);
    const [copied,        setCopied]        = useState(false);
    const [isFullscreen,  setIsFullscreen]  = useState(false);

    const iframeRef = useRef<HTMLIFrameElement>(null);

    if (!animationStudioOpen || !activeAnimation) return null;

    const cleanCode = activeAnimation.code
      .replace(/^```(?:p5js|p5\.js|p5|javascript|js|html|xml)?\s*\n?/i, '')
      .replace(/\n?```\s*$/, '')
      .trim();

    const groundedPageDisplay =
      activeAnimation.groundedPage || `Page ${activeBookPage || 1}`;

    // ── Sandbox HTML builder ───────────────────────────────────────────────
    const buildSrcdoc = useCallback(() => {
      const isFullHtml = /<!DOCTYPE\s+html|<html[\s>]|<body[\s>]/i.test(cleanCode);

      if (isFullHtml) {
        let html = cleanCode;
        html = html.replace(
          /<canvas\s+([^>]*?)id=["']canvas["']([^>]*?)>[\s\S]*?<\/canvas>/gi,
          '<div $1id="canvas"$2 style="display:flex;justify-content:center;align-items:center;width:100%;height:100%;"></div>'
        );
        const injectStyle = `
<style id="noc-studio-style">
  html, body {
    margin: 0; padding: 0; width: 100%; height: 100%;
    background: ${NOC.bg} !important;
    overflow: hidden;
    display: flex; align-items: center; justify-content: center;
  }
  canvas { max-width: 100% !important; max-height: 100% !important; object-fit: contain; }
  #error-overlay {
    display: none; position: fixed; inset: 0;
    background: rgba(245,242,235,0.97); color: ${NOC.red};
    font: 12px/1.5 ui-monospace, monospace; padding: 16px; overflow: auto; z-index: 99999;
  }
</style>
<script>
window.__STUDIO_SPEED__ = ${playbackSpeed};
window.onerror = function(msg, src, line) {
  var el = document.getElementById('error-overlay');
  if (el) { el.style.display='block'; el.textContent = 'Error: ' + msg; }
  return true;
};
</script>`;
        if (html.includes('</head>')) {
          html = html.replace('</head>', `${injectStyle}</head>`);
        } else {
          html = injectStyle + html;
        }
        if (!html.includes('p5.min.js') && !html.includes('p5.js')) {
          html = html.replace('<head>', '<head><script src="https://cdn.jsdelivr.net/npm/p5@1.11.3/lib/p5.min.js"></script>');
        }
        return html;
      }

      return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<style>
  * { box-sizing: border-box; }
  html, body {
    margin: 0; padding: 0; width: 100%; height: 100%;
    background: ${NOC.bg};
    overflow: hidden;
    display: flex; align-items: center; justify-content: center;
    user-select: none;
  }
  canvas { display: block !important; max-width: 100% !important; max-height: 100% !important; }
  #error-overlay {
    display: none; position: fixed; inset: 0;
    background: rgba(245,242,235,0.97); color: ${NOC.red};
    font: 12px/1.5 ui-monospace, monospace; padding: 16px; overflow: auto; z-index: 999;
  }
</style>
<script src="https://cdn.jsdelivr.net/npm/p5@1.11.3/lib/p5.min.js"><\/script>
</head>
<body>
<div id="error-overlay"></div>
<script>
window.__STUDIO_SPEED__ = ${playbackSpeed};
window.onerror = function(msg, src, line) {
  var el = document.getElementById('error-overlay');
  if (el) { el.style.display='block'; el.textContent = 'Runtime Error (line ' + line + '): ' + msg; }
  return true;
};
if (typeof p5 !== 'undefined') p5.disableFriendlyErrors = true;
try {
${cleanCode}
} catch(e) {
  var el = document.getElementById('error-overlay');
  if (el) { el.style.display='block'; el.textContent = 'Execution Error: ' + e.message; }
}
<\/script>
</body>
</html>`;
    }, [cleanCode, playbackSpeed]);

    // ── Transport controls ─────────────────────────────────────────────────
    const togglePlay = () => {
      const iframe = iframeRef.current;
      if (!iframe?.contentWindow) return;
      try {
        if (isPlaying) { (iframe.contentWindow as any).noLoop?.(); }
        else           { (iframe.contentWindow as any).loop?.();   }
        setIsPlaying(!isPlaying);
      } catch { setIsPlaying(!isPlaying); }
    };

    const restartSketch = () => {
      if (!iframeRef.current) return;
      setIsPlaying(true);
      iframeRef.current.srcdoc = buildSrcdoc();
    };

    const handleSpeedChange = (speed: number) => {
      setPlaybackSpeed(speed);
      const iframe = iframeRef.current;
      if (iframe?.contentWindow) {
        try {
          (iframe.contentWindow as any).__STUDIO_SPEED__ = speed;
          if (typeof (iframe.contentWindow as any).frameRate === 'function') {
            (iframe.contentWindow as any).frameRate(60 * speed);
          }
        } catch { restartSketch(); }
      }
    };

    const handleCopy = () => {
      navigator.clipboard.writeText(cleanCode).then(() => {
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
      });
    };

    return (
      <div
        id="animation-expanded-viewer"
        className={`absolute z-30 transition-all duration-300 flex flex-col overflow-hidden rounded-2xl shadow-2xl ${
          isFullscreen
            ? 'inset-3 max-h-none'
            : isDocked
            ? 'bottom-3 right-6 w-96 max-h-[48px]'
            : 'bottom-3 left-4 right-4 md:left-6 md:right-6 max-h-[520px]'
        }`}
        style={{
          background: NOC.bg,
          border: `1.5px solid ${NOC.border}`,
        }}
      >
        {/* ── Header Bar ── */}
        <div
          className="h-12 px-4 flex items-center justify-between flex-shrink-0 select-none border-b"
          style={{ background: NOC.bgAlt, borderColor: NOC.border }}
        >
          {/* Left: icon + title + grounded badge */}
          <div className="flex items-center gap-2.5 min-w-0">
            <div
              className="w-6 h-6 rounded-md flex items-center justify-center shadow-sm shrink-0"
              style={{ background: NOC.red }}
            >
              <Sparkles size={13} className="text-white" />
            </div>
            <div className="flex items-center gap-2 min-w-0">
              <span
                className="text-xs font-semibold truncate max-w-[240px] sm:max-w-md"
                style={{ color: NOC.ink }}
              >
                {activeAnimation.title || 'Concept Simulation'}
              </span>
              <button
                onClick={() => {
                  if (onJumpToPage && activeAnimation.groundedPage) {
                    const pNum =
                      typeof activeAnimation.groundedPage === 'number'
                        ? activeAnimation.groundedPage
                        : parseInt(String(activeAnimation.groundedPage).replace(/\D/g, ''), 10) || 1;
                    onJumpToPage(pNum, activeAnimation.sourceDocId);
                  }
                }}
                className="hidden sm:inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[10px] font-medium border transition-colors shrink-0 cursor-pointer"
                style={{
                  background: `${NOC.red}15`,
                  color: NOC.red,
                  borderColor: `${NOC.red}30`,
                }}
                title="Jump to source page"
              >
                <span>Grounded on {groundedPageDisplay}</span>
                <ExternalLink size={9} />
              </button>
            </div>
          </div>

          {/* Right: controls */}
          <div className="flex items-center gap-1.5 flex-shrink-0">
            {!isDocked && (
              <>
                {/* Speed pills */}
                <div
                  className="flex items-center rounded-lg p-0.5 mr-1"
                  style={{ background: NOC.bg, border: `1px solid ${NOC.border}` }}
                >
                  {[0.5, 1, 2].map((speed) => (
                    <button
                      key={speed}
                      onClick={() => handleSpeedChange(speed)}
                      className="px-2 py-0.5 text-[10px] rounded transition-colors"
                      style={
                        playbackSpeed === speed
                          ? { fontWeight: 600, background: `${NOC.red}20`, color: NOC.red }
                          : { fontWeight: 500, color: NOC.soft }
                      }
                    >
                      {speed}x
                    </button>
                  ))}
                </div>

                {/* Restart */}
                <button
                  onClick={restartSketch}
                  className="p-1.5 rounded-lg transition-colors"
                  style={{ color: NOC.soft }}
                  title="Restart"
                >
                  <RotateCcw size={15} />
                </button>

                {/* Code toggle */}
                <button
                  onClick={() => setShowCode(!showCode)}
                  className="p-1.5 rounded-lg transition-colors"
                  style={showCode
                    ? { background: `${NOC.red}18`, color: NOC.red }
                    : { color: NOC.soft }
                  }
                  title={showCode ? 'Show Canvas' : 'Inspect Code'}
                >
                  <Code2 size={15} />
                </button>

                {/* Fullscreen */}
                <button
                  onClick={() => setIsFullscreen(!isFullscreen)}
                  className="p-1.5 rounded-lg transition-colors"
                  style={{ color: NOC.soft }}
                  title={isFullscreen ? 'Exit Fullscreen' : 'Expand Fullscreen'}
                >
                  {isFullscreen ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
                </button>
              </>
            )}

            {/* Dock toggle */}
            <button
              onClick={() => setIsDocked(!isDocked)}
              className="p-1.5 rounded-lg transition-colors"
              style={{ color: NOC.soft }}
              title={isDocked ? 'Expand' : 'Dock'}
            >
              {isDocked ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
            </button>

            <div className="h-4 w-px mx-0.5" style={{ background: NOC.border }} />

            {/* Close */}
            <button
              onClick={() => setAnimationStudioOpen(false)}
              className="p-1.5 rounded-lg transition-colors"
              style={{ color: NOC.soft }}
              title="Close Studio"
            >
              <X size={16} />
            </button>
          </div>
        </div>

        {/* ── Studio Body ── */}
        {!isDocked && (
          <div
            className="p-4 grid grid-cols-12 gap-4 items-stretch overflow-hidden flex-1"
            style={{ background: NOC.bgAlt }}
          >
            {/* ── Canvas column (8 cols) ── */}
            <div
              className="col-span-12 lg:col-span-8 rounded-xl flex flex-col justify-between relative shadow-sm overflow-hidden"
              style={{ background: NOC.bg, border: `1.5px solid ${NOC.border}` }}
            >
              {/* Canvas top bar */}
              <div className="flex items-center justify-between px-3.5 pt-3 pb-2">
                <span
                  className="text-[11px] font-medium uppercase tracking-wider flex items-center gap-1.5"
                  style={{ color: NOC.ink }}
                >
                  <span
                    className="w-2 h-2 rounded-full animate-pulse"
                    style={{ background: NOC.green }}
                  />
                  Interactive Simulation Canvas
                </span>
                <span
                  className="text-[11px] font-mono px-2 py-0.5 rounded border"
                  style={{ background: NOC.bgAlt, borderColor: NOC.border, color: NOC.soft }}
                >
                  60 FPS target
                </span>
              </div>

              {/* Viewport */}
              <div
                className="relative mx-3.5 flex-1 min-h-[220px] max-h-[340px] w-auto flex items-center justify-center rounded-lg overflow-hidden"
                style={{ background: NOC.bg, border: `1px solid ${NOC.border}` }}
              >
                {!showCode ? (
                  <iframe
                    ref={iframeRef}
                    srcDoc={buildSrcdoc()}
                    sandbox="allow-scripts"
                    title="Nature of Code Simulation"
                    className="w-full h-full border-0"
                    style={{ background: NOC.bg }}
                  />
                ) : (
                  <div
                    className="w-full h-full overflow-auto p-3 text-[11px] font-mono select-text"
                    style={{ background: NOC.bgCode, color: NOC.ink }}
                  >
                    <pre className="whitespace-pre-wrap">{cleanCode}</pre>
                  </div>
                )}
              </div>

              {/* Transport bar */}
              <div
                className="flex flex-wrap items-center justify-between px-3.5 pt-2.5 pb-3 mt-1 border-t gap-2"
                style={{ borderColor: NOC.border }}
              >
                <div className="flex items-center gap-1.5">
                  <button
                    onClick={togglePlay}
                    className="w-7 h-7 rounded-md text-white flex items-center justify-center shadow-sm transition-colors"
                    style={{ background: NOC.red }}
                    title={isPlaying ? 'Pause' : 'Play'}
                  >
                    {isPlaying ? <Pause size={13} /> : <Play size={13} />}
                  </button>
                  <button
                    onClick={restartSketch}
                    className="w-7 h-7 rounded-md flex items-center justify-center border transition-colors"
                    style={{ background: NOC.bg, borderColor: NOC.border, color: NOC.soft }}
                    title="Restart from frame 0"
                  >
                    <RotateCcw size={12} />
                  </button>
                  <span className="text-[11px] font-mono ml-1" style={{ color: NOC.soft }}>
                    Euler integration · {playbackSpeed}x speed
                  </span>
                </div>

                <div
                  className="text-[11px] font-mono px-2.5 py-1 rounded-md border flex items-center gap-1"
                  style={{
                    background: `${NOC.red}12`,
                    borderColor: `${NOC.red}30`,
                    color: NOC.red,
                  }}
                >
                  <BookOpen size={11} />
                  Nature of Code Style
                </div>
              </div>
            </div>

            {/* ── Right Inspector Panel (4 cols) ── */}
            <div
              className="col-span-12 lg:col-span-4 flex flex-col gap-3 rounded-xl p-3.5 shadow-sm"
              style={{ background: NOC.bg, border: `1.5px solid ${NOC.border}` }}
            >
              {/* Section: Sketch Info */}
              <div>
                <span
                  className="text-[11px] font-semibold uppercase tracking-wider flex items-center gap-1.5 mb-2"
                  style={{ color: NOC.ink }}
                >
                  <BookOpen size={12} style={{ color: NOC.red }} />
                  Sketch Info
                </span>
                <div
                  className="rounded-lg p-2.5 space-y-1.5"
                  style={{ background: NOC.bgAlt, border: `1px solid ${NOC.border}` }}
                >
                  <p className="text-[11px] font-medium leading-snug" style={{ color: NOC.ink }}>
                    {activeAnimation.title || 'Concept Simulation'}
                  </p>
                  <p className="text-[10px]" style={{ color: NOC.soft }}>
                    Grounded on {groundedPageDisplay}
                    {(() => {
                      const bookName = books.find((b) => b.id === activeBookId)?.name;
                      return bookName ? ` · ${bookName.replace(/\.pdf$/i, '')}` : '';
                    })()}
                  </p>
                </div>
              </div>

              {/* Section: Playback Speed */}
              <div>
                <span
                  className="text-[11px] font-semibold uppercase tracking-wider flex items-center gap-1.5 mb-2"
                  style={{ color: NOC.ink }}
                >
                  Playback Speed
                </span>
                <div className="flex gap-2">
                  {[0.25, 0.5, 1, 2, 3].map((speed) => (
                    <button
                      key={speed}
                      onClick={() => handleSpeedChange(speed)}
                      className="flex-1 py-1.5 rounded-lg text-[11px] font-mono font-semibold border transition-colors"
                      style={
                        playbackSpeed === speed
                          ? { background: `${NOC.red}20`, color: NOC.red, borderColor: `${NOC.red}40` }
                          : { background: NOC.bgAlt, color: NOC.soft, borderColor: NOC.border }
                      }
                    >
                      {speed}×
                    </button>
                  ))}
                </div>
              </div>

              {/* Section: NOC Palette */}
              <div>
                <span
                  className="text-[11px] font-semibold uppercase tracking-wider flex items-center gap-1.5 mb-2"
                  style={{ color: NOC.ink }}
                >
                  <Palette size={12} style={{ color: NOC.gold }} />
                  NOC Color Palette
                </span>
                <div className="space-y-1.5">
                  {SWATCHES.map(({ color, label }) => (
                    <div key={color} className="flex items-center gap-2">
                      <div
                        className="w-4 h-4 rounded-sm shrink-0"
                        style={{ background: color, border: `1px solid ${NOC.border}` }}
                      />
                      <span className="text-[10px] font-mono" style={{ color: NOC.soft }}>
                        {color}
                      </span>
                      <span className="text-[10px] ml-auto" style={{ color: NOC.soft }}>
                        {label}
                      </span>
                    </div>
                  ))}
                  <div className="flex items-center gap-2 mt-1">
                    <div
                      className="w-4 h-4 rounded-sm shrink-0 border"
                      style={{ background: NOC.bg, borderColor: NOC.border }}
                    />
                    <span className="text-[10px] font-mono" style={{ color: NOC.soft }}>{NOC.bg}</span>
                    <span className="text-[10px] ml-auto" style={{ color: NOC.soft }}>Canvas BG</span>
                  </div>
                </div>
              </div>

              {/* Bottom actions */}
              <div className="pt-2 border-t mt-auto flex items-center justify-between" style={{ borderColor: NOC.border }}>
                <button
                  onClick={handleCopy}
                  className="flex items-center gap-1 text-[10px] transition-colors"
                  style={{ color: NOC.soft }}
                >
                  {copied
                    ? <Check size={12} style={{ color: NOC.green }} />
                    : <Copy size={12} />
                  }
                  <span>{copied ? 'Copied!' : 'Copy Code'}</span>
                </button>

                <button
                  onClick={() => { setAnimationStudioOpen(false); setChatOpen(true); }}
                  className="px-2.5 py-1 rounded-lg text-[11px] font-medium border transition-colors"
                  style={{ background: NOC.bgAlt, borderColor: NOC.border, color: NOC.ink }}
                >
                  Collapse to Chat
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }
);
