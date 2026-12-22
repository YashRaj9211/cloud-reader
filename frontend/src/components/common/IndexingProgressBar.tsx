import React from 'react';
import { Sparkles, AlertCircle, RefreshCw } from 'lucide-react';
import { DocumentProcessingResponse } from '../../types';
import { describeIndexing } from '../../lib/indexing';

export interface IndexingProgressBarProps {
  status?: DocumentProcessingResponse;
  onStartIndexing: () => void;
  onCheckStatus: () => void;
}

const button =
  'flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors cursor-pointer';

/** Index state of a document, with the one action that makes sense in that state. */
export const IndexingProgressBar: React.FC<IndexingProgressBarProps> = ({
  status,
  onStartIndexing,
  onCheckStatus,
}) => {
  const { phase, label, detail, percent } = describeIndexing(status);

  switch (phase) {
    case 'processing':
      return (
        <div
          role="progressbar"
          aria-valuenow={percent}
          aria-label={label}
          title={detail}
          className="flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-semibold bg-brand/10 text-brand border border-brand/30"
        >
          <RefreshCw size={13} className="animate-spin shrink-0" />
          <span className="hidden sm:inline tabular-nums">{label}</span>
          <span className="tabular-nums">{percent}%</span>
          <div className="w-10 bg-brand/20 h-1.5 rounded-full overflow-hidden hidden sm:block">
            <div className="bg-brand h-full transition-all duration-300" style={{ width: `${percent}%` }} />
          </div>
        </div>
      );
    case 'ready':
      return (
        <span title={detail} className="flex items-center gap-1 text-xs text-emerald-600 dark:text-emerald-400">
          <Sparkles size={12} /> {label}
        </span>
      );
    case 'unknown':
      return (
        <button
          onClick={onCheckStatus}
          title={detail}
          className={`${button} bg-stone-100 dark:bg-stone-800 text-stone-500 border-stone-200 dark:border-stone-700`}
        >
          <RefreshCw size={13} className="shrink-0" />
          <span className="hidden sm:inline">{label}</span>
        </button>
      );
    case 'failed':
      return (
        <button
          onClick={onStartIndexing}
          title={`${detail} Click to retry.`}
          className={`${button} bg-rose-500/10 text-rose-600 dark:text-rose-400 hover:bg-rose-500/20 border-rose-500/30`}
        >
          <AlertCircle size={14} className="shrink-0" />
          <span className="hidden sm:inline">{label}</span>
        </button>
      );
    default:
      return (
        <button
          onClick={onStartIndexing}
          title={detail}
          className={`${button} bg-brand-soft dark:bg-brand/15 text-brand hover:bg-brand hover:text-white border-brand/30`}
        >
          {phase === 'restore' ? (
            <RefreshCw size={13} className="shrink-0" />
          ) : (
            <Sparkles size={14} className="shrink-0" />
          )}
          <span className="hidden sm:inline">{label}</span>
        </button>
      );
  }
};
