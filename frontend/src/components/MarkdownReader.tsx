import React, { useMemo, useState } from 'react';
import { Copy, Check, Sparkles } from 'lucide-react';
import AssetSlot from './library/AssetSlot';
import { primaryBtn, quietBtn } from './library/shared';
import { copyText } from '../lib/textSelection';
import { DocumentProcessingResponse } from '../types';
import { describeIndexing } from '../lib/indexing';
import { useAppStore } from '../store';
import { AI_OFF } from './ConnectionNotice';

export interface MarkdownReaderProps {
  markdown: string | null;
  isLoading?: boolean;
  bookTitle?: string;
  indexingStatus?: DocumentProcessingResponse;
  onStartIndexing?: () => void;
}

export const MarkdownReader: React.FC<MarkdownReaderProps> = ({
  markdown,
  isLoading = false,
  bookTitle,
  indexingStatus,
  onStartIndexing,
}) => {
  const indexing = describeIndexing(indexingStatus);
  const isAiOff = useAppStore((s) => s.connection !== 'server');
  const [copied, setCopied] = useState(false);

  const handleCopy = () => {
    if (!markdown) return;
    void copyText(markdown);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const blocks = useMemo(() => (markdown ? splitBlocks(markdown) : []), [markdown]);

  if (isLoading) {
    return (
      <div className="h-full grid place-items-center bg-[var(--surface)] text-[15px] text-[var(--text-muted)]" role="status">
        Loading the text…
      </div>
    );
  }

  if (!markdown) {
    return (
      <div className="h-full overflow-y-auto bg-[var(--surface)] grid place-items-center p-6 text-center">
        <div className="max-w-md flex flex-col items-center">
          <AssetSlot file="text-empty.webp" className="w-44 h-44 mb-4" />
          <p className="font-display font-semibold text-[26px] leading-tight tracking-[-0.03em] text-[var(--text)]">No text version yet</p>
          <p className="mt-2 text-[16px] leading-relaxed text-[var(--text-muted)]">
            {isAiOff ? AI_OFF : 'Index this document to read it as plain text. Indexing also lets you search inside it and ask questions about it.'}
          </p>
          {isAiOff ? null : indexing.phase === 'processing' ? (
            <p className="mt-6 text-[15px] tabular-nums text-[var(--text)]" role="status">{indexing.detail}</p>
          ) : (
            onStartIndexing &&
            indexing.phase !== 'ready' && (
              <button onClick={onStartIndexing} className={`${primaryBtn} mt-6`}>
                <Sparkles size={17} /> {indexing.phase === 'none' ? 'Index this document' : indexing.label}
              </button>
            )
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="h-full overflow-y-auto custom-scrollbar bg-[var(--surface)] text-[var(--text)]">
      <div className="mx-auto w-full max-w-[72ch] px-6 sm:px-10 py-8 sm:py-14">
        <div className="flex items-start justify-between gap-4 mb-8">
          <p className="pt-2 text-[14px] text-[var(--text-muted)]">Text of {bookTitle?.replace(/\.[^/.]+$/, '') || 'this document'}</p>
          <button onClick={handleCopy} className={`${quietBtn} h-9 px-4 text-[14px] shrink-0`}>
            {copied ? <Check size={15} /> : <Copy size={15} />} {copied ? 'Copied' : 'Copy all'}
          </button>
        </div>
        <div className="reading-prose text-[17px] sm:text-[18px] break-words">
          {blocks.map((block, i) => (
            <TextBlock key={i} text={block} />
          ))}
        </div>
      </div>
    </div>
  );
};

/** Paragraphs, headings, lists and code of the extracted text */
function splitBlocks(markdown: string): string[] {
  // A heading may be followed by its paragraph without an empty line in between
  return markdown.replace(/\r/g, '').replace(/^(#{1,6} .*)$/gm, '\n$1\n').split(/\n{2,}/).filter((b) => b.trim());
}

const HEADING = ['text-[30px] mt-12', 'text-[25px] mt-10', 'text-[21px] mt-8', 'text-[18px] mt-6', 'text-[18px] mt-6', 'text-[18px] mt-6'];

/**
 * One block, formatted lightly. A whole book can have thousands: `content-visibility` lets
 * the browser skip those off screen, which a full Markdown tree would not survive.
 */
const TextBlock = React.memo(({ text }: { key?: React.Key; text: string }) => {
  const skip: React.CSSProperties = { contentVisibility: 'auto', containIntrinsicSize: 'auto 90px' };
  const heading = /^(#{1,6}) +(.*)$/.exec(text.trim());
  if (heading) {
    const level = heading[1].length;
    return (
      <p role="heading" aria-level={level + 1} className={`${HEADING[level - 1]} mb-3 first:mt-0 font-semibold leading-snug`}>
        {inline(heading[2])}
      </p>
    );
  }
  // Tables, code and formulas keep their own line breaks
  if (/^\s*(\||```|\$\$)/.test(text)) {
    return <pre style={skip} className="my-5 overflow-x-auto rounded-2xl bg-[var(--surface-muted)] p-4 font-mono text-[13px] leading-relaxed">{text}</pre>;
  }
  const lines = text.split('\n');
  if (lines.every((l) => /^\s*([-*•]|\d+[.)]) +/.test(l))) {
    return (
      <ul style={skip} className="my-4 space-y-1.5">
        {lines.map((l, i) => {
          const [, mark, rest] = /^\s*([-*•]|\d+[.)]) +(.*)$/.exec(l)!;
          return (
            <li key={i} className="flex gap-3">
              <span className="shrink-0 min-w-4 text-[var(--text-muted)]">{/\d/.test(mark) ? mark : '•'}</span>
              <span>{inline(rest)}</span>
            </li>
          );
        })}
      </ul>
    );
  }
  return <p style={skip} className="my-4 whitespace-pre-line">{inline(text)}</p>;
});

/** **bold** is the only inline mark the extraction produces often enough to matter */
function inline(text: string): React.ReactNode {
  return text.split(/(\*\*[^*\n]+\*\*)/).map((part, i) =>
    /^\*\*[^*]+\*\*$/.test(part) ? <strong key={i}>{part.slice(2, -2)}</strong> : part,
  );
}
