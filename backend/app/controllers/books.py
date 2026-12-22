import asyncio
import logging
import uuid
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Dict, Optional, Set, Tuple
from urllib.parse import quote

from fastapi import HTTPException, UploadFile, status
from fastapi.responses import FileResponse
from sqlalchemy.orm import Session

from app.models.document import Document
from app.models.document_processing import DocumentProcessing
from app.models.user import User as DBUser
from app.pipeline.constants import TOPIC_PDF_INDEX_REQUEST
from app.pipeline.producer import publish_event
from app.pipeline.schemas import PdfIndexRequestEvent
from app.pipeline.state import run_id_for
from app.schema.document_processing import DocumentProcessingResponse
from app.schema.enums import DocumentStatus
from app.schema.library import LibraryBootstrapResponse
from app.schemas import Book, BookProgress, User
from app.services import index_status_service
from app.services.document_storage_service import document_storage_service
from app.services.google_drive_service import (
    GoogleDriveAuthError,
    GoogleDriveError,
    google_drive_service,
)
from app.services.library_service import load_library
from app.services.vector_store_service import vector_store_service

logger = logging.getLogger(__name__)


def handle_controller_error(e: Exception, context_msg: str) -> HTTPException:
    if isinstance(e, HTTPException):
        return e
    if isinstance(e, GoogleDriveAuthError):
        return HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Google session expired. Please sign in again."
        )
    if isinstance(e, GoogleDriveError) and e.status_code == 404:
        return HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="This file no longer exists in Google Drive, or the app has no access to it."
        )
    logger.error("%s: %s", context_msg, e)
    return HTTPException(
        status_code=status.HTTP_502_BAD_GATEWAY if isinstance(e, GoogleDriveError)
        else status.HTTP_500_INTERNAL_SERVER_ERROR,
        detail=f"{context_msg}: {e}"
    )


def _pdf_disposition(filename: str) -> str:
    """Content-Disposition that survives quotes and non-ASCII names (headers are latin-1)."""
    name = filename if filename.lower().endswith(".pdf") else f"{filename}.pdf"
    ascii_name = name.encode("ascii", "ignore").decode().replace('"', "").replace("\\", "") or "document.pdf"
    return f"inline; filename=\"{ascii_name}\"; filename*=UTF-8''{quote(name)}"


def empty_progress(page: int = 1) -> BookProgress:
    return BookProgress(currentPage=page, lastReadTime=datetime.now(timezone.utc).isoformat())


def _get_or_create_db_user(db: Session, schema_user: User) -> DBUser:
    """Ensures a corresponding User row exists in PostgreSQL for foreign key relationships."""
    db_user = db.query(DBUser).filter(
        (DBUser.google_id == schema_user.id) | (DBUser.email == schema_user.email)
    ).first()
    if not db_user:
        db_user = DBUser(
            google_id=schema_user.id or str(uuid.uuid4()),
            email=schema_user.email,
            name=schema_user.name,
            picture_url=schema_user.picture,
        )
        db.add(db_user)
        db.commit()
        db.refresh(db_user)
    return db_user


def _require_document(db: Session, user_id: str, book_id: str) -> Document:
    doc = index_status_service.find_document(db, user_id, book_id)
    if not doc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Document '{book_id}' not found."
        )
    return doc


# ── Library ───────────────────────────────────────────────────────────────────

async def list_books_controller(auth_data: tuple[User, str]) -> LibraryBootstrapResponse:
    """Books, reading progress, folders and index statuses in one response."""
    user, token = auth_data
    try:
        return await load_library(user, token)
    except Exception as e:
        raise handle_controller_error(e, "Failed to load library")


# ── PDF content ───────────────────────────────────────────────────────────────

@dataclass
class _CachedPdf:
    user_id: str
    storage_id: str
    drive_file_id: str
    filename: str
    lock: asyncio.Lock = field(default_factory=asyncio.Lock)
    # Versions already fetched from Drive, so an outdated ?v= cannot trigger endless downloads
    checked_versions: Set[str] = field(default_factory=set)


# pdf.js reads a book in many range requests. Remembering where a book is stored saves
# each of them two round trips to the database.
_pdf_locations: Dict[Tuple[str, str], _CachedPdf] = {}


def _locate_pdf(db: Session, user: User, book_id: str) -> _CachedPdf:
    db_user = _get_or_create_db_user(db, user)
    doc = index_status_service.find_document(db, db_user.id, book_id)
    if doc:
        return _CachedPdf(db_user.id, doc.id, doc.google_drive_file_id or book_id, doc.filename)
    return _CachedPdf(db_user.id, document_storage_service.drive_cache_id(book_id), book_id, book_id)


async def get_book_content_controller(
    book_id: str,
    auth_data: tuple[User, str],
    db: Session,
    version: Optional[str] = None,
) -> FileResponse:
    """
    Serves a PDF from the local cache, downloading it from Google Drive on first use.

    FileResponse supports Range requests, so the reader shows a page without waiting for
    the whole file. `version` is the file's md5Checksum: it makes the URL cacheable in the
    browser and triggers a new download when the file was replaced in Drive.
    """
    user, token = auth_data
    key = (f"{user.id}|{user.email}", book_id)

    def is_current(pdf: _CachedPdf) -> bool:
        md5 = document_storage_service.pdf_md5(pdf.user_id, pdf.storage_id)
        return md5 is not None and (not version or version == md5 or version in pdf.checked_versions)

    try:
        pdf = _pdf_locations.get(key)
        if pdf is None or not await asyncio.to_thread(is_current, pdf):
            # Unknown, or moved since (indexing moves the file into the document's directory)
            located = await asyncio.to_thread(_locate_pdf, db, user, book_id)
            if pdf is None or pdf.storage_id != located.storage_id:
                pdf = _pdf_locations.setdefault(key, located) if pdf is None else located
                _pdf_locations[key] = pdf
            async with pdf.lock:  # parallel requests for one book share a single download
                if not await asyncio.to_thread(is_current, pdf):
                    content = await google_drive_service.download_pdf_content(token, pdf.drive_file_id)
                    await asyncio.to_thread(
                        document_storage_service.save_pdf, pdf.user_id, pdf.storage_id, content
                    )
                    if version:
                        pdf.checked_versions.add(version)
    except Exception as e:
        raise handle_controller_error(e, "Failed to download book content")

    return FileResponse(
        document_storage_service.get_pdf_path(pdf.user_id, pdf.storage_id),
        media_type="application/pdf",
        headers={
            "Content-Disposition": _pdf_disposition(pdf.filename),
            "Cache-Control": "private, max-age=86400" if version else "private, no-cache",
            # Another account on the same browser must not get this copy
            "Vary": "Authorization, Cookie",
        },
    )


async def upload_book_controller(file: UploadFile, auth_data: tuple[User, str], db: Session) -> Book:
    """
    Uploads a new PDF file to user's Google Drive and initializes reading progress.
    """
    user, token = auth_data
    try:
        content = await file.read()
        filename = file.filename or "Document.pdf"
        if not content.startswith(b"%PDF-") and b"%PDF-" not in content[:1024]:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST, detail="This file is not a valid PDF."
            )

        new_file_id = await google_drive_service.upload_pdf_file(
            token=token,
            filename=filename,
            content_type="application/pdf",
            file_bytes=content
        )
    except Exception as e:
        raise handle_controller_error(e, "Failed to upload book")

    # The file is in Drive now. Caching it and recording progress are conveniences;
    # reporting a failed upload here would make the user upload it twice.
    content_hash = None
    try:
        pdf = await asyncio.to_thread(_locate_pdf, db, user, new_file_id)
        await asyncio.to_thread(document_storage_service.save_pdf, pdf.user_id, pdf.storage_id, content)
        content_hash = await asyncio.to_thread(
            document_storage_service.pdf_md5, pdf.user_id, pdf.storage_id
        )
    except Exception as e:
        logger.warning("Could not cache uploaded book %s: %s", new_file_id, e)

    progress = empty_progress()
    try:
        await _save_progress(user, token, new_file_id, progress)
    except Exception as e:
        logger.warning("Could not record progress for uploaded book %s: %s", new_file_id, e)

    return Book(
        id=new_file_id,
        name=filename,
        size=len(content),
        createdTime=datetime.now(timezone.utc).isoformat(),
        lastReadTime=progress.lastReadTime,
        contentHash=content_hash,
    )


async def delete_book_controller(book_id: str, auth_data: tuple[User, str], db: Session) -> dict:
    """
    Deletes a PDF file from Google Drive, purges its sync entry,
    and removes its indexed chunks from ChromaDB.
    """
    user, token = auth_data
    try:
        await google_drive_service.delete_file(token, book_id)
    except GoogleDriveError as e:
        # Already gone from Drive: still clean up what we keep about it
        if e.status_code != 404:
            raise handle_controller_error(e, "Failed to delete book")
    except Exception as e:
        raise handle_controller_error(e, "Failed to delete book")

    # The file is deleted; a failing cleanup step must neither hide that nor stop the others
    try:
        await google_drive_service.mutate_sync_books(
            user.id or user.email, token, lambda books: books.pop(book_id, None) is not None
        )
    except Exception as e:
        logger.error("Could not remove book %s from the sync file: %s", book_id, e)

    def purge() -> None:
        db_user = _get_or_create_db_user(db, user)
        document_storage_service.cleanup_document(
            db_user.id, document_storage_service.drive_cache_id(book_id)
        )
        doc = index_status_service.find_document(db, db_user.id, book_id)
        if doc:
            doc_id = doc.id
            vector_store_service.delete_chunks_by_document(document_id=doc_id, user_id=db_user.id)
            db.delete(doc)
            db.commit()
            document_storage_service.cleanup_document(db_user.id, doc_id)

    try:
        await asyncio.to_thread(purge)
    except Exception as e:
        logger.error("Could not purge the index of deleted book %s: %s", book_id, e)
        db.rollback()

    _pdf_locations.pop((f"{user.id}|{user.email}", book_id), None)
    return {"message": "File deleted successfully", "id": book_id}


async def _save_progress(user: User, token: str, book_id: str, progress: BookProgress) -> None:
    def mutate(books: dict) -> bool:
        data = progress.model_dump()
        if books.get(book_id) == data:
            return False
        books[book_id] = data
        return True

    await google_drive_service.mutate_sync_books(user.id or user.email, token, mutate)


async def update_book_progress_controller(book_id: str, progress: BookProgress, auth_data: tuple[User, str]) -> BookProgress:
    """
    Updates page progress and annotations for a specific book in Google Drive.
    """
    user, token = auth_data
    try:
        await _save_progress(user, token, book_id, progress)
        return progress
    except Exception as e:
        raise handle_controller_error(e, "Failed to update book progress")


# ── Indexing ──────────────────────────────────────────────────────────────────

async def index_book_controller(
    book_id: str,
    auth_data: tuple[User, str],
    db: Session,
    force: bool = False,
) -> dict:
    """
    Queues a document for the 5-stage Kafka indexing pipeline.

    Without force, a document that is being indexed, or whose index is complete and built
    from the current file content, is left alone ("already_processing"/"already_indexed").
    Failed, stalled, missing and outdated indexes are rebuilt. The existing vectors stay
    searchable until the new run has replaced them.
    """
    schema_user, token = auth_data
    metadata = await google_drive_service.get_file_metadata(token, book_id)
    drive_md5 = metadata.get("md5Checksum") or ""

    def prepare() -> tuple[Optional[str], Document, Optional[DocumentProcessing]]:
        db_user = _get_or_create_db_user(db, schema_user)
        doc = index_status_service.find_document(db, db_user.id, book_id)
        if not doc:
            doc = Document(
                user_id=db_user.id,
                google_drive_file_id=book_id,
                filename=metadata.get("name") or f"{book_id}.pdf",
                status=DocumentStatus.UPLOADED,
            )
            db.add(doc)
            db.flush()

        state = index_status_service.load_state(db, doc)
        if not force:
            current = index_status_service.describe(state, drive_md5).status
            if current == DocumentStatus.PROCESSING and state.record is not None:
                return "already_processing", doc, None
            if current == DocumentStatus.INDEXED and state.record is not None:
                # Repairs rows an older version marked FAILED while ChromaDB was unavailable
                state.record.status = doc.status = DocumentStatus.INDEXED
                state.record.error_message = None
                db.commit()
                return "already_indexed", doc, None

        record = state.record
        if not record:
            record = DocumentProcessing(document_id=doc.id)
            db.add(record)
        record.status = doc.status = DocumentStatus.PROCESSING
        record.started_at = datetime.now(timezone.utc)
        record.completed_at = None
        record.total_pages = record.total_chunks = record.processed_chunks = 0
        record.error_message = None
        db.commit()
        document_storage_service.adopt_drive_cache(db_user.id, doc.id, doc.google_drive_file_id or book_id)
        return None, doc, record

    outcome, doc, record = await asyncio.to_thread(prepare)
    if outcome:
        verb = "being indexed" if outcome == "already_processing" else "indexed"
        return {
            "status": outcome,
            "document_id": doc.id,
            "filename": doc.filename,
            "message": f"'{doc.filename}' is already {verb}.",
        }

    event = PdfIndexRequestEvent(
        document_id=doc.id,
        google_drive_file_id=doc.google_drive_file_id or book_id,
        user_id=doc.user_id,
        access_token=token,
        filename=doc.filename,
        content_md5=drive_md5,
        run_id=run_id_for(record.started_at),
    )
    try:
        await publish_event(TOPIC_PDF_INDEX_REQUEST, event, key=doc.id)
    except Exception as e:
        logger.error("Could not queue document %s: %s", doc.id, e)
        message = "The indexing service is unavailable right now. Please try again later."
        doc.status = record.status = DocumentStatus.FAILED
        record.error_message = message
        db.commit()
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=message)

    return {
        "status": "queued",
        "document_id": doc.id,
        "filename": doc.filename,
        "message": f"Indexing initiated for '{doc.filename}'. Event dispatched to Kafka pipeline.",
    }


async def get_book_index_status_controller(
    book_id: str,
    auth_data: tuple[User, str],
    db: Session,
) -> DocumentProcessingResponse:
    """Current index status of one book. A book that was never indexed is UPLOADED, not a 404."""
    def load() -> DocumentProcessingResponse:
        db_user = _get_or_create_db_user(db, auth_data[0])
        doc = index_status_service.find_document(db, db_user.id, book_id)
        if not doc:
            return index_status_service.not_indexed(book_id)
        return index_status_service.describe(index_status_service.load_state(db, doc))

    return await asyncio.to_thread(load)


async def get_all_books_index_status_controller(
    auth_data: tuple[User, str],
    db: Session,
) -> Dict[str, DocumentProcessingResponse]:
    """Index statuses of all known documents of the user, keyed by book (Drive file) id."""
    def load() -> Dict[str, DocumentProcessingResponse]:
        db_user = _get_or_create_db_user(db, auth_data[0])
        states = index_status_service.by_book_id(index_status_service.load_user_states(db, db_user.id))
        return {book_id: index_status_service.describe(state) for book_id, state in states.items()}

    return await asyncio.to_thread(load)


async def get_book_markdown_controller(
    book_id: str,
    auth_data: tuple[User, str],
    db: Session,
) -> dict:
    """
    Returns the parsed Markdown text for a document if already processed.
    """
    db_user = _get_or_create_db_user(db, auth_data[0])
    doc = _require_document(db, db_user.id, book_id)
    md_text = await asyncio.to_thread(document_storage_service.read_markdown, db_user.id, doc.id)
    if md_text is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Parsed markdown for document '{doc.filename}' is not available yet. Please index it first."
        )
    return {
        "document_id": doc.id,
        "filename": doc.filename,
        "markdown": md_text,
    }


async def unindex_book_controller(
    book_id: str,
    auth_data: tuple[User, str],
    db: Session,
) -> dict:
    """
    Removes a document from the vector index and resets its indexing state.

    The PDF, its parsed Markdown and its embeddings stay cached on disk: the reader uses the
    PDF, and indexing the book again later is then fast and free. Deleting the book removes them.
    """
    db_user = _get_or_create_db_user(db, auth_data[0])
    doc = _require_document(db, db_user.id, book_id)

    # Removing the record first makes events still in flight stop at the next stage
    db.query(DocumentProcessing).filter(DocumentProcessing.document_id == doc.id).delete()
    doc.status = DocumentStatus.UPLOADED
    doc.indexed_at = None
    try:
        await asyncio.to_thread(
            vector_store_service.delete_chunks_by_document, document_id=doc.id, user_id=db_user.id
        )
    except Exception:
        # Keep the record: without it the remaining vectors would be searchable but invisible
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="The vector database is unavailable, so the index could not be removed. Please try again later."
        )
    db.commit()

    return {
        "status": "unindexed",
        "document_id": doc.id,
        "filename": doc.filename,
        "message": f"Successfully removed index for '{doc.filename}'.",
    }
