from typing import Dict, Optional
from fastapi import APIRouter, Depends, UploadFile, File
from sqlalchemy.orm import Session
from app.configs.db.config import get_db
from app.schema.library import LibraryBootstrapResponse
from app.schemas import Book, BookProgress, User
from app.schema.document_processing import DocumentProcessingResponse
from app.services.session import get_current_user_and_token
from app.controllers.books import (
    list_books_controller,
    get_book_content_controller,
    upload_book_controller,
    delete_book_controller,
    update_book_progress_controller,
    index_book_controller,
    get_book_index_status_controller,
    get_all_books_index_status_controller,
    get_book_markdown_controller,
    unindex_book_controller,
)

books_router = APIRouter(prefix="/books", tags=["books"])


@books_router.get("", response_model=LibraryBootstrapResponse)
async def list_books(
    auth_data: tuple[User, str] = Depends(get_current_user_and_token)
):
    """
    Everything the dashboard needs on load: books, reading progress and annotations,
    folders, and one index status per book.
    """
    return await list_books_controller(auth_data=auth_data)


@books_router.get("/index-statuses", response_model=Dict[str, DocumentProcessingResponse])
async def get_all_books_index_status(
    auth_data: tuple[User, str] = Depends(get_current_user_and_token),
    db: Session = Depends(get_db),
):
    """
    Returns bulk indexing status mapping for all documents belonging to the user.
    Called on dashboard landing to immediately display indexing badges without lag.
    """
    return await get_all_books_index_status_controller(auth_data=auth_data, db=db)


@books_router.get("/{book_id}/content")
async def get_book_content(
    book_id: str,
    v: Optional[str] = None,
    auth_data: tuple[User, str] = Depends(get_current_user_and_token),
    db: Session = Depends(get_db),
):
    """Serves the PDF with Range support. Pass the book's contentHash as `v` to allow browser caching."""
    return await get_book_content_controller(book_id=book_id, auth_data=auth_data, db=db, version=v)


@books_router.post("/upload", response_model=Book)
async def upload_book(
    file: UploadFile = File(...),
    auth_data: tuple[User, str] = Depends(get_current_user_and_token),
    db: Session = Depends(get_db),
):
    """Uploads a new PDF file to user's Google Drive and initializes reading progress"""
    return await upload_book_controller(file=file, auth_data=auth_data, db=db)


@books_router.delete("/{book_id}")
async def delete_book(
    book_id: str,
    auth_data: tuple[User, str] = Depends(get_current_user_and_token),
    db: Session = Depends(get_db),
):
    """Deletes a PDF file from Google Drive and purges its sync entry"""
    return await delete_book_controller(book_id=book_id, auth_data=auth_data, db=db)


@books_router.patch("/{book_id}/progress", response_model=BookProgress)
async def update_book_progress(
    book_id: str,
    progress: BookProgress,
    auth_data: tuple[User, str] = Depends(get_current_user_and_token)
):
    """Updates page progress and annotations for a specific book in Google Drive"""
    return await update_book_progress_controller(book_id=book_id, progress=progress, auth_data=auth_data)


@books_router.post("/{book_id}/index")
async def index_book(
    book_id: str,
    force: bool = False,
    auth_data: tuple[User, str] = Depends(get_current_user_and_token),
    db: Session = Depends(get_db),
):
    """
    Triggers asynchronous Kafka indexing pipeline for a PDF document.
    Dispatches event through 5 decoupled stages:
    Fetch -> Parse -> Chunk -> Embed -> ChromaDB store.
    Skips (returns already_indexed / already_processing) unless force=true.
    """
    return await index_book_controller(book_id=book_id, auth_data=auth_data, db=db, force=force)


@books_router.get("/{book_id}/index-status", response_model=DocumentProcessingResponse)
async def get_book_index_status(
    book_id: str,
    auth_data: tuple[User, str] = Depends(get_current_user_and_token),
    db: Session = Depends(get_db),
):
    """
    Returns the real-time processing status of a document in the indexing pipeline.
    """
    return await get_book_index_status_controller(book_id=book_id, auth_data=auth_data, db=db)


@books_router.get("/{book_id}/markdown")
async def get_book_markdown(
    book_id: str,
    auth_data: tuple[User, str] = Depends(get_current_user_and_token),
    db: Session = Depends(get_db),
):
    """
    Fetches the parsed Markdown text of an indexed PDF document.
    """
    return await get_book_markdown_controller(book_id=book_id, auth_data=auth_data, db=db)


@books_router.delete("/{book_id}/index")
async def unindex_book(
    book_id: str,
    auth_data: tuple[User, str] = Depends(get_current_user_and_token),
    db: Session = Depends(get_db),
):
    """
    Removes a document from the vector search index (ChromaDB). Cached files are kept.
    Resets the document status back to unindexed.
    """
    return await unindex_book_controller(book_id=book_id, auth_data=auth_data, db=db)


