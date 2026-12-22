import { DocumentProcessingResponse } from '../types';

export type IndexPhase = 'unknown' | 'none' | 'processing' | 'ready' | 'restore' | 'failed';

export interface IndexingView {
  phase: IndexPhase;
  /** Short text for buttons and badges */
  label: string;
  /** Longer explanation for tooltips */
  detail: string;
  percent: number;
}

/** The one place that turns a backend index status into what the UI shows. */
export function describeIndexing(status?: DocumentProcessingResponse): IndexingView {
  switch (status?.status) {
    case undefined:
      return {
        phase: 'unknown',
        label: 'Index status unavailable',
        detail: 'The index status could not be loaded. Click to check again.',
        percent: 0,
      };
    case 'INDEXED':
      return { phase: 'ready', label: 'AI ready', detail: 'Indexed for AI chat and search.', percent: 100 };
    case 'NEEDS_REINDEX':
      return {
        phase: 'restore',
        label: 'Restore index',
        detail: status.error_message || 'The search index is missing or outdated.',
        percent: 0,
      };
    case 'FAILED':
      return {
        phase: 'failed',
        label: 'Indexing failed · Retry',
        detail: status.error_message || 'Indexing failed.',
        percent: 0,
      };
    case 'PROCESSING': {
      const { total_pages: pages, total_chunks: total, processed_chunks: done } = status;
      // Share of the bar per stage: fetch 5, parse 15, then embedding and storing 25–99
      const [label, percent] =
        total > 0
          ? [`Indexing ${done}/${total}`, Math.min(99, Math.round(25 + (done / total) * 74))]
          : pages > 0
            ? [`Reading ${pages} pages`, 15]
            : ['Fetching PDF', 5];
      return { phase: 'processing', label, detail: `${label} (${percent}%)`, percent };
    }
    default:
      return {
        phase: 'none',
        label: 'Index for AI',
        detail: 'Index this document for AI chat and semantic search.',
        percent: 0,
      };
  }
}

/** Local status of a book that has no index. */
export function notIndexed(bookId: string): DocumentProcessingResponse {
  return {
    id: bookId,
    document_id: bookId,
    status: 'UPLOADED',
    total_pages: 0,
    total_chunks: 0,
    processed_chunks: 0,
  };
}
