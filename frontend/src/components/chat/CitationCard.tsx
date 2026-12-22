import React, { useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { ChevronDown } from 'lucide-react';
import { SourceCitation } from '../../types';

export interface CitationCardProps {
  citation: SourceCitation;
  onJumpToPage: (pageNumber: number, documentId?: string) => void;
}

export const CitationCard: React.FC<CitationCardProps> = ({
  citation,
  onJumpToPage,
}) => {
  const [expanded, setExpanded] = useState(false);

  return (
    <div className="rounded-2xl bg-[var(--surface-muted)] text-[14px] text-[var(--text)]">
      <div className="flex items-center gap-1 pr-1.5">
        <button
          type="button"
          onClick={() => onJumpToPage(citation.page_number, citation.document_id)}
          title={`Go to page ${citation.page_number}`}
          className="flex-1 min-w-0 flex items-center gap-3 pl-1.5 py-1.5 text-left cursor-pointer group"
        >
          <span className="shrink-0 min-w-9 h-9 px-2 rounded-xl bg-[#FFD21F] text-[#1b1a17] grid place-items-center font-semibold tabular-nums">
            {citation.page_number}
          </span>
          <span className="truncate group-hover:underline underline-offset-4">
            {(citation.document_name || 'Document').replace(/\.pdf$/i, '')}
          </span>
        </button>
        <button
          type="button"
          onClick={() => setExpanded(!expanded)}
          className="w-9 h-9 shrink-0 rounded-full grid place-items-center text-[var(--text-muted)] hover:text-[var(--text)] hover:bg-black/[.05] dark:hover:bg-white/10 cursor-pointer"
          aria-label={expanded ? 'Hide the passage' : 'Show the passage'}
          aria-expanded={expanded}
        >
          <ChevronDown size={17} className={`transition-transform ${expanded ? 'rotate-180' : ''}`} />
        </button>
      </div>

      <AnimatePresence initial={false}>
        {expanded && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.2 }}
            className="overflow-hidden"
          >
            <p className="px-4 pt-1 pb-4 font-reading text-[15px] leading-relaxed">{citation.content}</p>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};
