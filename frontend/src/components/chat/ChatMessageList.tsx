import React, { useState, lazy, Suspense } from 'react';
import ReactMarkdown from 'react-markdown';
import { motion, AnimatePresence } from 'motion/react';
import { PlayCircle, NotebookPen, Lightbulb, Sigma, Sliders, FileText, Download, ExternalLink, CheckCircle2, Cloud, Brain, ChevronDown, ChevronRight, Loader2, Copy, Check } from 'lucide-react';
import { ChatMessageResponse } from '../../types';
import { CitationCard } from './CitationCard';
import AssetSlot from '../library/AssetSlot';
import { PALETTE, primaryBtn, quietBtn } from '../library/shared';
import { copyText } from '../../lib/textSelection';
// p5 (~1 MB) loads only when a message actually holds an animation
const AnimationPlayer = lazy(() => import('../AnimationPlayer'));
const P5Renderer = lazy(() => import('../P5Renderer'));
const AnimationFallback = () => (
  <div className="my-2 h-40 rounded-xl bg-[var(--surface-muted)] animate-pulse" />
);
import { useAppStore } from '../../store';

const API_BASE = import.meta.env.VITE_API_URL || '';

function downloadPdfBase64(base64Data: string, filename: string) {
  try {
    const byteCharacters = atob(base64Data);
    const byteNumbers = new Uint8Array(byteCharacters.length);
    for (let i = 0; i < byteCharacters.length; i++) {
      byteNumbers[i] = byteCharacters.charCodeAt(i);
    }
    const blob = new Blob([byteNumbers], { type: 'application/pdf' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename.endsWith('.pdf') ? filename : `${filename}.pdf`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch (err) {
    console.error('Failed to download PDF:', err);
  }
}

function openPdfBase64(base64Data: string) {
  try {
    const byteCharacters = atob(base64Data);
    const byteNumbers = new Uint8Array(byteCharacters.length);
    for (let i = 0; i < byteCharacters.length; i++) {
      byteNumbers[i] = byteCharacters.charCodeAt(i);
    }
    const blob = new Blob([byteNumbers], { type: 'application/pdf' });
    const url = URL.createObjectURL(blob);
    window.open(url, '_blank');
  } catch (err) {
    console.error('Failed to open PDF:', err);
  }
}

const markdownComponents = {
  code({ className, children, ...props }: any) {
    const rawLang = className?.replace(/^language-/, '').trim().toLowerCase() || '';
    const codeStr = String(children).trim();

    // Declarative animation engine support
    if (rawLang === 'animation-spec') {
      try {
        const sanitized = codeStr.replace(
          /"((?:[^"\\]|\\.)*)"/g,
          (_match, inner: string) =>
            '"' + inner.replace(/\n/g, '\\n').replace(/\r/g, '').replace(/\t/g, '\\t') + '"'
        );
        const spec = JSON.parse(sanitized);
        return <Suspense fallback={<AnimationFallback />}><AnimationPlayer spec={spec} /></Suspense>;
      } catch (e) {
        console.error('[AnimationPlayer] Parse error:', e);
        return (
          <pre className="text-xs text-red-500 p-2 bg-red-50 dark:bg-red-950/40 rounded border border-red-200 dark:border-red-900 overflow-auto">
            {codeStr}
          </pre>
        );
      }
    }

    // p5.js script detection (supports ```p5js, ```p5, ```p5.js, ```html containing p5/canvas, or javascript with setup/draw)
    const isHtmlSketch =
      (rawLang === 'html' || rawLang === 'htm' || rawLang === 'xml') &&
      (/p5(?:\.min)?\.js/i.test(codeStr) ||
        /createCanvas|function\s+setup/i.test(codeStr) ||
        /<canvas/i.test(codeStr));

    const isFullHtmlDoc = /<!DOCTYPE\s+html|<html[\s>]/i.test(codeStr);

    const isP5 =
      rawLang === 'p5js' ||
      rawLang === 'p5' ||
      rawLang === 'p5.js' ||
      isHtmlSketch ||
      isFullHtmlDoc ||
      ((rawLang === 'javascript' || rawLang === 'js' || !rawLang) &&
        (/function\s+setup\s*\(|setup\s*=\s*(?:function|\()/.test(codeStr) || /createCanvas\s*\(/.test(codeStr)) &&
        (/function\s+draw\s*\(|draw\s*=\s*(?:function|\()/.test(codeStr) || /background\s*\(/.test(codeStr)));

    if (isP5) {
      return <Suspense fallback={<AnimationFallback />}><P5Renderer code={codeStr} /></Suspense>;
    }

    return (
      <code className="bg-stone-200/60 dark:bg-stone-700/60 px-1 py-0.5 rounded text-[13px] font-mono" {...props}>
        {children}
      </code>
    );
  },
  p: ({ children }: any) => <p className="mb-3 last:mb-0 leading-relaxed">{children}</p>,
  ul: ({ children }: any) => <ul className="list-disc pl-4 mb-2 space-y-1">{children}</ul>,
  ol: ({ children }: any) => <ol className="list-decimal pl-4 mb-2 space-y-1">{children}</ol>,
  li: ({ children }: any) => <li className="leading-relaxed">{children}</li>,
  h1: ({ children }: any) => <h1 className="text-[19px] font-semibold mb-2 mt-5 first:mt-0">{children}</h1>,
  h2: ({ children }: any) => <h2 className="text-[17px] font-semibold mb-1.5 mt-4 first:mt-0">{children}</h2>,
  h3: ({ children }: any) => <h3 className="text-[15px] font-semibold mb-1 mt-3 first:mt-0">{children}</h3>,
  blockquote: ({ children }: any) => (
    <blockquote className="border-l-2 border-brand pl-3 py-0.5 my-2 italic text-stone-600 dark:text-stone-300">
      {children}
    </blockquote>
  ),
  strong: ({ children }: any) => <strong className="font-semibold">{children}</strong>,
  table: ({ children }: any) => (
    <div className="overflow-x-auto my-2">
      <table className="min-w-full text-[13px] border border-stone-200 dark:border-stone-700 divide-y divide-stone-200 dark:divide-stone-700">
        {children}
      </table>
    </div>
  ),
  th: ({ children }: any) => (
    <th className="bg-stone-200/50 dark:bg-stone-700/50 px-2 py-1 text-left font-semibold">{children}</th>
  ),
  td: ({ children }: any) => (
    <td className="px-2 py-1 border-t border-stone-200 dark:border-stone-700">{children}</td>
  ),
};

/** Ready-made questions: cards in an empty chat, chips above the input afterwards */
export const SUGGESTIONS = [
  {
    title: 'Sum up the main points',
    prompt: 'What are the top 5 key takeaways and conclusions explained in this document?',
    icon: Lightbulb,
    color: PALETTE[0].base,
    ink: PALETTE[0].ink,
  },
  {
    title: 'Write study notes',
    prompt: 'Generate comprehensive study notes and key concept summaries for this document',
    icon: NotebookPen,
    color: PALETTE[4].base,
    ink: PALETTE[4].ink,
  },
  {
    title: 'Animate the idea',
    prompt: 'Generate an interactive p5.js animation to visually explain the main concept of this document',
    icon: PlayCircle,
    color: PALETTE[3].base,
    ink: PALETTE[3].ink,
  },
  {
    title: 'Find the formulas',
    prompt: 'Extract the methodology, key formulas, and primary findings from the text',
    icon: Sigma,
    color: PALETTE[2].base,
    ink: PALETTE[2].ink,
  },
];

export interface ChatMessageListProps {
  messages: ChatMessageResponse[];
  loading?: boolean;
  onJumpToPage: (pageNumber: number, documentId?: string) => void;
  onPromptClick?: (prompt: string) => void;
}

const ThoughtAccordion: React.FC<{ thought?: string; status?: string; isLive?: boolean }> = ({
  thought,
  status,
  isLive,
}) => {
  const [isOpen, setIsOpen] = useState(false);

  if (!thought && !status) return null;

  return (
    <div className="mb-3 rounded-2xl bg-black/[.04] dark:bg-white/[.06] overflow-hidden text-[14px]">
      <button
        onClick={() => setIsOpen(!isOpen)}
        className="w-full px-3.5 h-10 flex items-center justify-between text-[var(--text-muted)] hover:text-[var(--text)] transition-colors cursor-pointer select-none"
      >
        <div className="flex items-center gap-1.5 font-medium">
          <Brain className={`w-3.5 h-3.5 ${isLive ? 'text-brand animate-pulse' : 'text-stone-400'}`} />
          <span>{status || (isLive ? 'Thinking…' : 'How it got there')}</span>
        </div>
        <div className="flex items-center gap-1 text-[11px] text-stone-400">
          {isLive && <Loader2 className="w-3 h-3 animate-spin text-brand" />}
          {isOpen ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
        </div>
      </button>

      {isOpen && thought && (
        <div className="px-3.5 pb-3 text-[13px] leading-relaxed text-[var(--text-muted)] max-h-48 overflow-y-auto whitespace-pre-wrap">
          {thought}
        </div>
      )}
    </div>
  );
};

export const ChatMessageList: React.FC<ChatMessageListProps> = ({
  messages,
  loading = false,
  onJumpToPage,
  onPromptClick,
}) => {
  const [copiedIndex, setCopiedIndex] = useState<number | null>(null);

  const handleCopy = (text: string, index: number) => {
    void copyText(text);
    setCopiedIndex(index);
    setTimeout(() => setCopiedIndex(null), 2000);
  };

  if (messages.length === 0 && !loading) {
    return (
      <div className="flex-1 min-h-0 overflow-y-auto custom-scrollbar px-5 py-6 flex flex-col">
        <div className="my-auto">
          <AssetSlot file="chat-empty.webp" className="w-36 h-36 sm:w-44 sm:h-44 mb-4" />
          <p className="font-display font-bold text-[32px] leading-[1] tracking-[-0.04em] text-balance">What would you like to know?</p>
          <p className="mt-2.5 text-[15px] leading-relaxed text-[var(--text-muted)]">
            Answers come from your documents and link to the page. A document has to be indexed before you can ask about it.
          </p>
          {onPromptClick && (
            <div className="mt-6 grid grid-cols-2 gap-2.5">
              {SUGGESTIONS.map(({ title, prompt, color, ink, icon: Icon }) => (
                <button
                  key={title}
                  onClick={() => onPromptClick(prompt)}
                  className="min-h-[104px] flex flex-col justify-between gap-4 rounded-[20px] p-4 text-left text-[15px] font-medium leading-tight cursor-pointer transition-transform hover:-translate-y-0.5 active:scale-[.98] outline-none focus-visible:ring-2 ring-offset-2 ring-[var(--text)] ring-offset-[var(--surface)]"
                  style={{ backgroundColor: color, color: ink }}
                >
                  <Icon size={20} strokeWidth={1.75} />
                  {title}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="flex-1 min-h-0 overflow-y-auto custom-scrollbar px-5 py-5 space-y-6">
      {messages.map((msg, index) => {
        const isUser = msg.role === 'USER';

        return (
          <motion.div
            key={msg.id || index}
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            className={`flex ${isUser ? 'justify-end' : 'justify-start'}`}
          >
            <div
              className={
                isUser
                  ? 'max-w-[85%] rounded-[22px] rounded-br-[8px] px-4 py-2.5 bg-[#16150f] dark:bg-white text-white dark:text-black'
                  : 'w-full min-w-0 text-[var(--text)]'
              }
            >
              {isUser ? (
                <div className="whitespace-pre-wrap break-words leading-relaxed text-[15px]">
                  {msg.content}
                </div>
              ) : (
                <>
                  <ThoughtAccordion
                    thought={msg.thought}
                    status={msg.status}
                    isLive={!msg.content && !!(msg.thought || msg.status)}
                  />
                  {msg.content ? (
                    <div className="text-[15px] leading-relaxed break-words">
                      <ReactMarkdown components={markdownComponents}>
                        {/* If raw <!DOCTYPE html> ... </html> is present outside a code block, wrap it in ```p5js so it renders */}
                        {/(?:<!DOCTYPE\s+html|<html[\s>])/i.test(msg.content) && !msg.content.includes('```p5js') && !msg.content.includes('```html')
                          ? msg.content.replace(
                              /(<!DOCTYPE\s+html[\s\S]*?<\/html>|<html[\s\S]*?<\/html>)/gi,
                              '\n```p5js\n$1\n```\n'
                            )
                          : msg.content}
                      </ReactMarkdown>
                    </div>
                  ) : null}

                  {/* Copy message button */}
                  {msg.content && (
                    <div className="mt-1 -ml-2.5">
                      <button
                        onClick={() => handleCopy(msg.content, index)}
                        className="h-8 px-2.5 inline-flex items-center gap-1.5 rounded-full text-[13px] text-[var(--text-muted)] hover:text-[var(--text)] hover:bg-black/[.05] dark:hover:bg-white/10 cursor-pointer transition-colors"
                        title="Copy response"
                      >
                        {copiedIndex === index ? (
                          <>
                            <Check size={14} />
                            <span>Copied</span>
                          </>
                        ) : (
                          <>
                            <Copy size={14} />
                            <span>Copy</span>
                          </>
                        )}
                      </button>
                    </div>
                  )}
                </>
              )}

              {/* Render sources citations for assistant messages if present */}
              {msg.sources && msg.sources.length > 0 && (
                <div className="mt-3">
                  <p className="mb-2 text-[13px] text-[var(--text-muted)]">From these pages</p>
                  <div className="space-y-1.5">
                    {msg.sources.map((src, sIdx) => (
                      <CitationCard
                        key={`${src.document_id}-${src.page_number}-${sIdx}`}
                        citation={src}
                        onJumpToPage={onJumpToPage}
                      />
                    ))}
                  </div>
                </div>
              )}

              {/* PDF Notes Download Card */}
              {!isUser && (() => {
                const pdfObj = msg.generated_pdf;
                const pdfMatch = !pdfObj && (
                  msg.content.match(/\[(?:📄\s*)?Download PDF Notes[:\s]*([^\]]+)\]\(([\/][^)]+\.pdf[^)]*)\)/i) ||
                  msg.content.match(/\[([^\]]+)\]\(([\/]api[\/]notes[\/]generated[\/][^)]+)\)/i)
                );

                if (!pdfObj && !pdfMatch) return null;

                const noteTitle = pdfObj?.title || (pdfMatch ? pdfMatch[1]?.replace(/📄\s*/, '').trim() : 'Study Notes');
                const noteSize = pdfObj?.size_bytes ? `${Math.round(pdfObj.size_bytes / 1024)} KB` : 'PDF';
                const noteSummary = pdfObj?.summary;
                const legacyUrl = pdfMatch ? (pdfMatch[2].startsWith('http') ? pdfMatch[2] : `${API_BASE}${pdfMatch[2]}`) : null;

                return (
                  <div className="mt-3 p-4 rounded-[20px] bg-[var(--surface-muted)] flex flex-col gap-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-3">
                        <div className="w-10 h-10 rounded-full bg-[#45C986] text-[#0f2a1b] flex items-center justify-center shrink-0">
                          <FileText size={16} />
                        </div>
                        <div>
                          <div className="font-medium text-[15px] leading-tight">
                            {noteTitle}
                          </div>
                          <div className="text-[13px] text-[var(--text-muted)]">
                            Study notes, {noteSize}
                          </div>
                        </div>
                      </div>
                    </div>

                    {noteSummary && <p className="text-[14px] text-[var(--text-muted)] leading-relaxed">{noteSummary}</p>}

                    {/* Google Drive Document Folder Location Badge */}
                    {pdfObj?.drive_saved && (
                      <div className="flex items-center gap-2 text-[13px] text-[var(--text-muted)]">
                        <Cloud size={15} className="shrink-0" />
                        <span className="truncate">
                          Saved in Google Drive: <strong className="font-semibold">{pdfObj.drive_folder_name || 'Document Notes'}</strong>
                        </span>
                        {pdfObj.drive_web_link && (
                          <a
                            href={pdfObj.drive_web_link}
                            target="_blank"
                            rel="noreferrer"
                            className="ml-auto inline-flex items-center gap-1 font-medium text-[var(--text)] hover:underline shrink-0"
                          >
                            <span>Open Drive</span>
                            <ExternalLink size={13} />
                          </a>
                        )}
                      </div>
                    )}

                    <div className="flex gap-2">
                      {pdfObj ? (
                        <>
                          <button
                            type="button"
                            onClick={() => downloadPdfBase64(pdfObj.data, pdfObj.filename || `${noteTitle}.pdf`)}
                            className={`${primaryBtn} flex-1 h-10 px-4 text-[14px]`}
                          >
                            <Download size={16} />
                            <span>Download</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => openPdfBase64(pdfObj.data)}
                            className={`${quietBtn} flex-1 h-10 px-4 text-[14px]`}
                          >
                            <ExternalLink size={16} />
                            <span>Open</span>
                          </button>
                        </>
                      ) : (
                        <>
                          <a
                            href={legacyUrl!}
                            download
                            target="_blank"
                            rel="noreferrer"
                            className={`${primaryBtn} flex-1 h-10 px-4 text-[14px]`}
                          >
                            <Download size={16} />
                            <span>Download</span>
                          </a>
                          <a
                            href={legacyUrl!}
                            target="_blank"
                            rel="noreferrer"
                            className={`${quietBtn} flex-1 h-10 px-4 text-[14px]`}
                          >
                            <ExternalLink size={16} />
                            <span>Open</span>
                          </a>
                        </>
                      )}
                    </div>
                  </div>
                );
              })()}

              {/* Stitch Simulation Highlight Banner if message contains animation code */}
              {!isUser &&
                (/```(?:p5js|p5|javascript|js|html)?[\s\S]*?(?:setup\s*\(|createCanvas)/i.test(msg.content) ||
                  /<!DOCTYPE\s+html|<html[\s>]/i.test(msg.content)) && (
                  <div className="mt-3 p-4 rounded-[20px] bg-[var(--surface-muted)] flex flex-col gap-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-3">
                        <div className="w-10 h-10 rounded-full bg-[#C9B5EA] text-[#1b1a17] flex items-center justify-center shrink-0">
                          <PlayCircle size={20} />
                        </div>
                        <div>
                          <div className="font-medium text-[15px] leading-tight">
                            Interactive animation
                          </div>
                          <div className="text-[13px] text-[var(--text-muted)]">
                            Opens over the page, with sliders to try
                          </div>
                        </div>
                      </div>
                    </div>

                    <button
                      onClick={() => {
                        const codeBlock =
                          msg.content.match(/```(?:p5js|p5|javascript|js|html)?([\s\S]*?)```/i)?.[1] ||
                          msg.content.match(/(<!DOCTYPE\s+html[\s\S]*?<\/html>|<html[\s\S]*?<\/html>)/i)?.[1] ||
                          msg.content;
                        const titleMatch = msg.content.match(/\/\/\s*(?:Title:|Topic:)?\s*([^\n\r]+)/i);
                        const clean = codeBlock.replace(/^```[a-z]*\n?/i, '').replace(/\n?```$/i, '').trim();

                        useAppStore.getState().setActiveAnimation({
                          code: clean,
                          title: titleMatch ? titleMatch[1].trim() : 'Dynamic Concept Simulation',
                          groundedPage: msg.sources?.[0]?.page_number || 1,
                          sourceDocId: msg.sources?.[0]?.document_id,
                        });
                        useAppStore.getState().setAnimationStudioOpen(true);
                      }}
                      className={`${primaryBtn} h-10 w-full text-[14px]`}
                    >
                      <Sliders size={13} />
                      <span>Open animation</span>
                    </button>
                  </div>
                )}
            </div>

          </motion.div>
        );
      })}

      {loading && (
        <div className="flex gap-3 items-center text-stone-400 text-xs">
          <div className="flex items-center gap-1.5" role="status">
            <span className="w-1.5 h-1.5 rounded-full bg-brand animate-bounce" />
            <span className="w-1.5 h-1.5 rounded-full bg-brand animate-bounce [animation-delay:0.2s]" />
            <span className="w-1.5 h-1.5 rounded-full bg-brand animate-bounce [animation-delay:0.4s]" />
            <span className="ml-1.5 text-[14px] text-[var(--text-muted)]">Reading your documents</span>
          </div>
        </div>
      )}
    </div>
  );
};
