import { useState, useRef, useEffect, useCallback, memo } from 'react';
import { createPortal } from 'react-dom';
import { Play, Pause, RotateCcw, Maximize2, X, Code2, Copy, Check, Sparkles, AlertCircle, Sliders } from 'lucide-react';
import { useAppStore } from '../store';
import { useShallow } from 'zustand/react/shallow';

interface P5RendererProps {
  code: string;
}

/**
 * Renders a p5.js sketch inside a sandboxed iframe.
 * Toolbar chrome and surround use the NOC warm-paper palette so the canvas
 * feels like it lives on a physical sketchbook page rather than a dark UI.
 */
const P5Renderer = memo(function P5Renderer({ code }: P5RendererProps) {
  const inlineIframeRef = useRef<HTMLIFrameElement>(null);
  const modalIframeRef = useRef<HTMLIFrameElement>(null);
  const backdropMouseDownRef = useRef(false);

  const cleanCode = code
    .replace(/^```(?:p5js|p5\.js|p5|javascript|js|html|xml)?\s*\n?/i, '')
    .replace(/\n?```\s*$/, '')
    .trim();

  const { setActiveAnimation, setAnimationStudioOpen, activeBookPage, activeBookId } = useAppStore(
    useShallow((s) => ({ setActiveAnimation: s.setActiveAnimation, setAnimationStudioOpen: s.setAnimationStudioOpen, activeBookPage: s.activeBookPage, activeBookId: s.activeBookId })),
  );

  const titleMatch = cleanCode.match(/\/\/\s*(?:Title:|Topic:)?\s*([^\n\r]+)/i);
  const detectedTitle = titleMatch ? titleMatch[1].trim() : 'Dynamic Concept Simulation';

  const isComplete =
    /<!DOCTYPE\s+html|<html[\s>]|<body[\s>]/i.test(cleanCode) ||
    /function\s+setup\s*\(|setup\s*=\s*(?:function|\()/.test(cleanCode) ||
    /createCanvas\s*\(/.test(cleanCode);

  const [debouncedCode, setDebouncedCode] = useState(cleanCode);
  const [isPlaying, setIsPlaying] = useState(true);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [hasError, setHasError] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [showCode, setShowCode] = useState(false);
  const [copied, setCopied] = useState(false);

  // NOC warm-paper palette constants for toolbar chrome
  const NOC_BG     = '#F5F2EB';
  const NOC_BORDER = '#DDD8C8';
  const NOC_INK    = '#282820';
  const NOC_SOFT   = '#6A6456';
  const NOC_RED    = '#C84B31';
  const NOC_BLUE   = '#46789A';

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedCode(cleanCode);
      setHasError(false);
      setErrorMessage(null);
    }, 350);
    return () => clearTimeout(timer);
  }, [cleanCode]);

  useEffect(() => {
    const handleMsg = (e: MessageEvent) => {
      if (e.data?.type === 'p5-error') {
        setHasError(true);
        setErrorMessage(e.data.error || 'Animation runtime error');
      }
    };
    window.addEventListener('message', handleMsg);
    return () => window.removeEventListener('message', handleMsg);
  }, []);

  const buildSrcdoc = useCallback(() => {
    const isFullHtml = /<!DOCTYPE\s+html|<html[\s>]|<body[\s>]/i.test(debouncedCode);

    if (isFullHtml) {
      let html = debouncedCode;
      html = html.replace(
        /<canvas\s+([^>]*?)id=["']canvas["']([^>]*?)>[\s\S]*?<\/canvas>/gi,
        '<div $1id="canvas"$2 style="display:flex;justify-content:center;align-items:center;width:100%;"></div>'
      );

      const responsiveStyle = `
<style id="p5-container-style">
  html, body { background: ${NOC_BG}; }
  canvas {
    max-width: 100% !important;
    height: auto !important;
    object-fit: contain;
  }
  #error-overlay {
    display: none;
    position: fixed;
    inset: 0;
    background: rgba(248,244,235,0.97);
    color: #C84B31;
    font: 12px/1.5 ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    padding: 16px;
    overflow: auto;
    z-index: 99999;
  }
</style>
<script id="p5-error-handler">
window.onerror = function(msg, src, line, col, err) {
  var el = document.getElementById('error-overlay');
  if (el) {
    el.style.display = 'block';
    el.innerHTML = '<div style="color:#C84B31;font-weight:bold;margin-bottom:6px;">Runtime Error (line ' + line + ')</div>' +
                   '<div style="white-space:pre-wrap;">' + msg + '</div>';
  }
  try { window.parent.postMessage({ type: 'p5-error', error: msg, line: line }, '*'); } catch(e) {}
  return true;
};
</script>
`;
      if (html.includes('</head>')) {
        html = html.replace('</head>', `${responsiveStyle}</head>`);
      } else {
        html = responsiveStyle + html;
      }
      if (!html.includes('id="error-overlay"')) {
        if (html.includes('<body>')) {
          html = html.replace('<body>', '<body><div id="error-overlay"></div>');
        } else {
          html = '<div id="error-overlay"></div>' + html;
        }
      }
      if (!html.includes('p5.min.js') && !html.includes('p5.js')) {
        html = html.replace('<head>', '<head><script src="https://cdn.jsdelivr.net/npm/p5@1.11.3/lib/p5.min.js"></script>');
      }
      return html;
    }

    // Standard JS sketch — wrap in NOC warm-paper sandbox
    return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<style>
  * { margin: 0; padding: 0; box-sizing: border-box; }
  html, body {
    width: 100%;
    height: 100%;
    overflow: hidden;
    background: ${NOC_BG};
    display: flex;
    align-items: center;
    justify-content: center;
    user-select: none;
    -webkit-user-select: none;
  }
  canvas {
    display: block !important;
    max-width: 100% !important;
    max-height: 100% !important;
  }
  #error-overlay {
    display: none;
    position: fixed;
    inset: 0;
    background: rgba(245,242,235,0.97);
    color: #C84B31;
    font: 12px/1.5 ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    padding: 16px;
    overflow: auto;
    z-index: 999;
  }
</style>
<script src="https://cdn.jsdelivr.net/npm/p5@1.11.3/lib/p5.min.js"><\/script>
</head>
<body>
<div id="error-overlay"></div>
<script>
window.onerror = function(msg, src, line, col, err) {
  var el = document.getElementById('error-overlay');
  if (el) {
    el.style.display = 'block';
    el.innerHTML = '<div style="color:#C84B31;font-weight:bold;margin-bottom:6px;">Runtime Error (line ' + line + ')</div>' +
                   '<div style="white-space:pre-wrap;">' + msg + '</div>';
  }
  try { window.parent.postMessage({ type: 'p5-error', error: msg, line: line }, '*'); } catch(e) {}
  return true;
};

if (typeof p5 !== 'undefined') { p5.disableFriendlyErrors = true; }

try {
${debouncedCode}
} catch(e) {
  var el = document.getElementById('error-overlay');
  if (el) {
    el.style.display = 'block';
    el.innerHTML = '<div style="color:#C84B31;font-weight:bold;margin-bottom:6px;">Parse / Execution Error</div>' +
                   '<div style="white-space:pre-wrap;">' + e.message + '</div>';
  }
  try { window.parent.postMessage({ type: 'p5-error', error: e.message }, '*'); } catch(err) {}
}
<\/script>
</body>
</html>`;
  }, [debouncedCode]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (!isFullscreen) return;
      if (e.key === 'Escape') {
        setIsFullscreen(false);
      } else if (e.key === ' ' && !(e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement)) {
        e.preventDefault();
        togglePlay();
      } else if ((e.key === 'r' || e.key === 'R') && !(e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement)) {
        e.preventDefault();
        restart();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isFullscreen, isPlaying]);

  const togglePlay = (e?: React.MouseEvent, targetIframe?: HTMLIFrameElement | null) => {
    if (e) e.stopPropagation();
    const iframe = targetIframe || (isFullscreen ? modalIframeRef.current : inlineIframeRef.current);
    if (!iframe?.contentWindow) return;
    try {
      if (isPlaying) {
        (iframe.contentWindow as any).noLoop?.();
      } else {
        (iframe.contentWindow as any).loop?.();
      }
      setIsPlaying(!isPlaying);
    } catch { /* cross-origin fallback */ }
  };

  const restart = (e?: React.MouseEvent, targetIframe?: HTMLIFrameElement | null) => {
    if (e) e.stopPropagation();
    const iframe = targetIframe || (isFullscreen ? modalIframeRef.current : inlineIframeRef.current);
    if (!iframe) return;
    setHasError(false);
    setErrorMessage(null);
    setIsPlaying(true);
    iframe.srcdoc = buildSrcdoc();
  };

  const handleCopy = (e: React.MouseEvent) => {
    e.stopPropagation();
    navigator.clipboard.writeText(cleanCode).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  };

  const openFullscreen = (e: React.MouseEvent) => {
    e.stopPropagation();
    e.preventDefault();
    setIsFullscreen(true);
  };

  const closeFullscreen = (e?: React.MouseEvent) => {
    if (e) { e.stopPropagation(); e.preventDefault(); }
    setIsFullscreen(false);
  };

  // NOC-themed toolbar — warm paper chrome (not dark UI)
  const renderControls = (isModal: boolean) => (
    <div
      className="flex items-center justify-between px-3 py-2 border-b select-none"
      style={{ background: NOC_BG, borderColor: NOC_BORDER }}
      onClick={(e) => e.stopPropagation()}
    >
      {/* Left: traffic-light dots + label */}
      <div className="flex items-center gap-2">
        <div className="flex items-center gap-1.5">
          <div className="w-2.5 h-2.5 rounded-full" style={{ background: NOC_RED,  opacity: 0.75 }} />
          <div className="w-2.5 h-2.5 rounded-full" style={{ background: NOC_BLUE, opacity: 0.65 }} />
          <div className="w-2.5 h-2.5 rounded-full" style={{ background: '#64904A', opacity: 0.65 }} />
        </div>
        <div className="flex items-center gap-1.5 ml-1">
          <Sparkles size={11} style={{ color: NOC_RED }} />
          <span className="text-[11px] font-mono font-semibold tracking-wide" style={{ color: NOC_INK }}>
            {isModal ? 'p5.js · Nature of Code' : 'p5.js Canvas'}
          </span>
          <span
            className="text-[9px] font-mono px-1.5 py-0.5 rounded border"
            style={{ background: NOC_BG, borderColor: NOC_BORDER, color: NOC_SOFT }}
          >
            60 FPS
          </span>
        </div>
      </div>

      {/* Right: controls */}
      <div className="flex items-center gap-1">
        {/* Toggle Code/Canvas */}
        <button
          onClick={(e) => { e.stopPropagation(); setShowCode((s) => !s); }}
          className="p-1.5 rounded-lg transition-colors"
          style={{
            background: showCode ? `${NOC_RED}22` : 'transparent',
            color: showCode ? NOC_RED : NOC_SOFT,
          }}
          title={showCode ? 'View Animation' : 'View Code'}
        >
          <Code2 size={13} />
        </button>

        {/* Copy */}
        <button
          onClick={handleCopy}
          className="p-1.5 rounded-lg transition-colors"
          style={{ color: NOC_SOFT }}
          title={copied ? 'Copied!' : 'Copy Code'}
        >
          {copied ? <Check size={13} style={{ color: '#64904A' }} /> : <Copy size={13} />}
        </button>

        {/* Play/Pause */}
        <button
          onClick={(e) => togglePlay(e, isModal ? modalIframeRef.current : inlineIframeRef.current)}
          className="p-1.5 rounded-lg transition-colors"
          style={{ color: NOC_SOFT }}
          title={isPlaying ? 'Pause (Space)' : 'Play (Space)'}
        >
          {isPlaying ? <Pause size={13} /> : <Play size={13} />}
        </button>

        {/* Restart */}
        <button
          onClick={(e) => restart(e, isModal ? modalIframeRef.current : inlineIframeRef.current)}
          className="p-1.5 rounded-lg transition-colors"
          style={{ color: NOC_SOFT }}
          title="Restart (R)"
        >
          <RotateCcw size={13} />
        </button>

        {/* Open in Studio (inline only) */}
        {!isModal && (
          <button
            onClick={(e) => {
              e.stopPropagation();
              setActiveAnimation({
                code: cleanCode,
                title: detectedTitle,
                groundedPage: activeBookPage || 1,
                sourceDocId: activeBookId || undefined,
              });
              setAnimationStudioOpen(true);
            }}
            className="p-1.5 rounded-lg transition-colors"
            style={{ color: NOC_SOFT }}
            title="Open in Animation Studio"
          >
            <Sliders size={13} />
          </button>
        )}

        {/* Fullscreen / Close */}
        {isModal ? (
          <button
            onClick={closeFullscreen}
            className="p-1.5 rounded-lg transition-colors ml-1"
            style={{ background: `${NOC_RED}18`, color: NOC_RED }}
            title="Exit Fullscreen (Esc)"
          >
            <X size={14} />
          </button>
        ) : (
          <button
            onClick={openFullscreen}
            className="p-1.5 rounded-lg transition-colors"
            style={{ color: NOC_SOFT }}
            title="Expand to Fullscreen"
          >
            <Maximize2 size={13} />
          </button>
        )}
      </div>
    </div>
  );

  return (
    <>
      {/* ── Inline Chat Component ── */}
      <div
        className="my-3 rounded-xl overflow-hidden shadow-sm transition-all"
        style={{
          width: '100%',
          maxWidth: '100%',
          border: `1.5px solid ${hasError ? '#C84B3155' : NOC_BORDER}`,
          background: NOC_BG,
        }}
      >
        {renderControls(false)}

        {/* Generating state */}
        {!isComplete ? (
          <div
            className="flex flex-col items-center justify-center p-8 text-center min-h-[240px]"
            style={{ background: NOC_BG }}
          >
            <div
              className="w-10 h-10 rounded-full flex items-center justify-center mb-3"
              style={{ background: '#C84B3115', border: '1px solid #C84B3130' }}
            >
              <Sparkles className="w-5 h-5 animate-pulse" style={{ color: '#C84B31' }} />
            </div>
            <span className="text-xs font-mono font-medium" style={{ color: '#282820' }}>
              Generating p5.js sketch…
            </span>
            <span className="text-[11px] mt-1" style={{ color: '#6A6456' }}>
              Constructing simulation logic &amp; visual frames
            </span>
          </div>
        ) : !showCode ? (
          /* Canvas */
          <div
            className="relative w-full overflow-hidden flex items-center justify-center"
            style={{ background: NOC_BG, minHeight: '240px' }}
          >
            <iframe
              ref={inlineIframeRef}
              srcDoc={buildSrcdoc()}
              sandbox="allow-scripts"
              title="p5.js animation"
              className="w-full border-0"
              style={{ height: 300, background: NOC_BG, display: 'block' }}
            />

            {/* Quick-action overlay */}
            <div className="absolute bottom-2.5 right-2.5 flex items-center gap-1.5">
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  setActiveAnimation({
                    code: cleanCode,
                    title: detectedTitle,
                    groundedPage: activeBookPage || 1,
                    sourceDocId: activeBookId || undefined,
                  });
                  setAnimationStudioOpen(true);
                }}
                className="px-2 py-1 rounded-md text-[10px] font-medium shadow-sm border transition-all flex items-center gap-1.5"
                style={{
                  background: '#C84B31ee',
                  borderColor: '#C84B3155',
                  color: '#fff',
                }}
                title="Open in Animation Studio"
              >
                <Sliders size={10} /> Open in Studio
              </button>
              <button
                onClick={openFullscreen}
                className="px-2 py-1 rounded-md text-[10px] shadow-sm border transition-all flex items-center gap-1.5"
                style={{
                  background: `${NOC_BG}ee`,
                  borderColor: NOC_BORDER,
                  color: NOC_SOFT,
                }}
              >
                <Maximize2 size={10} style={{ color: '#C84B31' }} /> Fullscreen
              </button>
            </div>
          </div>
        ) : (
          /* Code inspector */
          <div
            className="overflow-auto text-[11px] font-mono p-3.5 max-h-[300px]"
            style={{ background: '#F0EBE0', color: '#282820' }}
          >
            <pre className="whitespace-pre-wrap leading-relaxed select-text">{cleanCode}</pre>
          </div>
        )}

        {/* Error banner */}
        {hasError && errorMessage && (
          <div
            className="px-3 py-1.5 border-t flex items-center justify-between text-[11px]"
            style={{ background: '#C84B3112', borderColor: '#C84B3130', color: '#C84B31' }}
          >
            <div className="flex items-center gap-1.5 truncate mr-2">
              <AlertCircle size={12} className="shrink-0" />
              <span className="truncate">{errorMessage}</span>
            </div>
            <button
              onClick={(e) => restart(e, inlineIframeRef.current)}
              className="text-[10px] underline shrink-0"
            >
              Retry
            </button>
          </div>
        )}
      </div>

      {/* ── Fullscreen Lightbox Modal (Portal) ── */}
      {isFullscreen &&
        createPortal(
          <div
            className="fixed inset-0 z-[9999] flex items-center justify-center p-3 sm:p-6 md:p-10"
            onClick={(e) => {
              if (e.target === e.currentTarget && backdropMouseDownRef.current) closeFullscreen(e);
              backdropMouseDownRef.current = false;
            }}
            onMouseDown={(e) => { backdropMouseDownRef.current = e.target === e.currentTarget; }}
          >
            {/* Backdrop */}
            <div
              className="fixed inset-0 backdrop-blur-md transition-opacity -z-10"
              style={{ background: 'rgba(40,40,32,0.60)' }}
              aria-hidden="true"
            />

            {/* Modal card */}
            <div
              className="relative w-full max-w-5xl h-[88vh] max-h-[900px] rounded-2xl shadow-2xl overflow-hidden flex flex-col z-10"
              style={{ background: NOC_BG, border: `1.5px solid ${NOC_BORDER}` }}
              onClick={(e) => e.stopPropagation()}
              onMouseDown={(e) => e.stopPropagation()}
            >
              {renderControls(true)}

              <div
                className="flex-1 relative w-full flex items-center justify-center p-2 overflow-hidden"
                style={{ background: NOC_BG }}
              >
                {!showCode ? (
                  <iframe
                    ref={modalIframeRef}
                    srcDoc={buildSrcdoc()}
                    sandbox="allow-scripts"
                    title="p5.js fullscreen animation"
                    className="w-full h-full border-0"
                    style={{ background: NOC_BG, display: 'block' }}
                  />
                ) : (
                  <div
                    className="w-full h-full overflow-auto text-xs font-mono p-6 select-text"
                    style={{ background: '#F0EBE0', color: '#282820' }}
                  >
                    <pre className="whitespace-pre-wrap leading-relaxed">{cleanCode}</pre>
                  </div>
                )}
              </div>

              {/* Modal footer */}
              <div
                className="px-4 py-2.5 border-t flex items-center justify-between text-[11px]"
                style={{ background: NOC_BG, borderColor: NOC_BORDER, color: '#6A6456' }}
              >
                <div className="flex items-center gap-3">
                  <span>
                    <kbd
                      className="px-1.5 py-0.5 rounded text-[10px] font-mono border"
                      style={{ borderColor: NOC_BORDER, background: '#EDE8DA', color: '#282820' }}
                    >Space</kbd>{' '}Play / Pause
                  </span>
                  <span>
                    <kbd
                      className="px-1.5 py-0.5 rounded text-[10px] font-mono border"
                      style={{ borderColor: NOC_BORDER, background: '#EDE8DA', color: '#282820' }}
                    >R</kbd>{' '}Restart
                  </span>
                  <span>
                    <kbd
                      className="px-1.5 py-0.5 rounded text-[10px] font-mono border"
                      style={{ borderColor: NOC_BORDER, background: '#EDE8DA', color: '#282820' }}
                    >Esc</kbd>{' '}Exit
                  </span>
                </div>
                <div className="flex items-center gap-1 font-mono text-[10px]" style={{ color: NOC_RED }}>
                  <Sparkles size={11} />
                  <span>Nature of Code · p5.js</span>
                </div>
              </div>
            </div>
          </div>,
          document.body
        )}
    </>
  );
});

export default P5Renderer;
