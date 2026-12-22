"""
Single source of truth for "is this book indexed?".

Reading a status never changes it. What the database recorded is combined with what
ChromaDB actually holds and with the file's current content hash in Google Drive.
"""

from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from typing import Dict, List, Optional

from sqlalchemy.orm import Session

from app.models.document import Document
from app.models.document_processing import DocumentProcessing
from app.pipeline.state import is_stale
from app.schema.document_processing import DocumentProcessingResponse
from app.schema.enums import DocumentStatus
from app.services.vector_store_service import vector_store_service

# Older versions stored FAILED with this text whenever ChromaDB looked empty
_LEGACY_MISSING_INDEX = "Vector index is missing from database"

MISSING_INDEX = (
    "The search index for this document is missing from the vector database. "
    "Restoring it reuses the stored text and embeddings where available."
)
CONTENT_CHANGED = "This file has changed in Google Drive since it was indexed."
STALLED = "Indexing stopped making progress. Start it again to continue."


@dataclass
class DocumentState:
    doc: Document
    record: Optional[DocumentProcessing]
    has_chunks: Optional[bool] = None  # None: not applicable, or ChromaDB unreachable


def claims_index(doc: Document, record: Optional[DocumentProcessing]) -> bool:
    """Whether the database says an index was built (it may be gone from ChromaDB)."""
    if record is None:
        return doc.status == DocumentStatus.INDEXED
    return record.status == DocumentStatus.INDEXED or (
        record.status == DocumentStatus.FAILED
        and (record.error_message or "").startswith(_LEGACY_MISSING_INDEX)
    )


def describe(state: DocumentState, drive_md5: Optional[str] = None) -> DocumentProcessingResponse:
    doc, record = state.doc, state.record
    result = DocumentProcessingResponse(
        id=record.id if record else doc.id,
        document_id=doc.id,
        status=record.status if record else doc.status,
        total_pages=record.total_pages if record else 0,
        total_chunks=record.total_chunks if record else 0,
        processed_chunks=record.processed_chunks if record else 0,
        error_message=record.error_message if record else None,
        started_at=record.started_at if record else None,
        completed_at=record.completed_at if record else None,
    )
    if claims_index(doc, record):
        if state.has_chunks is False:
            result.status, result.error_message = DocumentStatus.NEEDS_REINDEX, MISSING_INDEX
        elif drive_md5 and doc.content_hash and drive_md5 != doc.content_hash:
            result.status, result.error_message = DocumentStatus.NEEDS_REINDEX, CONTENT_CHANGED
        else:
            result.status, result.error_message = DocumentStatus.INDEXED, None
            result.processed_chunks = result.total_chunks
    elif result.status == DocumentStatus.PROCESSING and is_stale(doc, record):
        result.status, result.error_message = DocumentStatus.FAILED, STALLED
    return result


def not_indexed(book_id: str) -> DocumentProcessingResponse:
    return DocumentProcessingResponse(id=book_id, document_id=book_id, status=DocumentStatus.UPLOADED)


def find_document(db: Session, user_id: str, book_id: str) -> Optional[Document]:
    """Looks a document up by Google Drive file id or internal id, scoped to its owner."""
    return (
        db.query(Document)
        .filter(
            (Document.google_drive_file_id == book_id) | (Document.id == book_id),
            Document.user_id == user_id,
        )
        .order_by(Document.created_at)
        .first()
    )


def load_state(db: Session, doc: Document) -> DocumentState:
    record = db.query(DocumentProcessing).filter(DocumentProcessing.document_id == doc.id).first()
    state = DocumentState(doc, record)
    if claims_index(doc, record):
        state.has_chunks = vector_store_service.has_chunks_for_document(doc.id, doc.user_id)
    return state


def load_user_states(db: Session, user_id: str) -> List[DocumentState]:
    """States of all documents of a user, with the ChromaDB lookups done in parallel."""
    rows = (
        db.query(Document, DocumentProcessing)
        .outerjoin(DocumentProcessing, DocumentProcessing.document_id == Document.id)
        .filter(Document.user_id == user_id)
        .order_by(Document.created_at)
        .all()
    )
    states = [DocumentState(doc, record) for doc, record in rows]
    to_check = [s for s in states if claims_index(s.doc, s.record)]

    def check(state: DocumentState) -> None:
        state.has_chunks = vector_store_service.has_chunks_for_document(state.doc.id, user_id)

    if to_check:
        check(to_check[0])
        # The first lookup failed: ChromaDB is down, don't wait for a timeout per document
        if to_check[0].has_chunks is not None and len(to_check) > 1:
            with ThreadPoolExecutor(max_workers=8) as pool:
                list(pool.map(check, to_check[1:]))
    return states


def by_book_id(states: List[DocumentState]) -> Dict[str, DocumentState]:
    """Keyed by the id the library uses: the Drive file id, or the internal id without one."""
    result: Dict[str, DocumentState] = {}
    for state in states:
        result.setdefault(state.doc.google_drive_file_id or state.doc.id, state)
    return result
