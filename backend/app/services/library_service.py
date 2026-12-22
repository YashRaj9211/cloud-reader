"""Builds library views from raw Google Drive listings."""

import asyncio
import logging
from typing import Any, Dict, List, Optional

from app.configs.db import config as db_config
from app.models.user import User as DBUser
from app.schema.folder import FolderResponse
from app.schema.library import LibraryBootstrapResponse
from app.schemas import Book, SyncData, User
from app.services import index_status_service
from app.services.google_drive_service import collect_notes_folder_ids, google_drive_service
from app.services.index_status_service import DocumentState

logger = logging.getLogger(__name__)


def build_books(
    pdfs: List[Dict[str, Any]],
    sync_data: SyncData,
    folder_ids: set[str] = frozenset(),
    notes_folder_ids: set[str] = frozenset(),
) -> List[Book]:
    """Drive PDFs as library books, without the AI-generated notes."""
    books: List[Book] = []
    for pdf in pdfs:
        parents = pdf.get("parents") or []
        if notes_folder_ids.intersection(parents):
            continue
        progress = sync_data.books.get(pdf["id"])
        books.append(Book(
            id=pdf["id"],
            name=pdf.get("name", "Untitled.pdf"),
            size=int(pdf["size"]) if pdf.get("size") else None,
            createdTime=pdf.get("createdTime"),
            currentPage=progress.currentPage if progress else 1,
            totalPages=progress.totalPages if progress else 1,
            # None for a book that was never opened, so it cannot look like the latest read
            lastReadTime=(progress.lastReadTime or None) if progress else None,
            directoryId=next((p for p in parents if p in folder_ids), None),
            contentHash=pdf.get("md5Checksum"),
        ))
    return books


def build_folders(
    folders: List[Dict[str, Any]],
    pdfs: List[Dict[str, Any]],
    parent_id: Optional[str] = None,
) -> List[FolderResponse]:
    """The user's folders with their book counts, without the AI notes folders."""
    notes_ids = collect_notes_folder_ids(folders)
    counts: Dict[str, int] = {}
    for pdf in pdfs:
        for parent in pdf.get("parents") or []:
            counts[parent] = counts.get(parent, 0) + 1
    return [
        FolderResponse(
            id=f["id"],
            name=f.get("name", "Untitled Folder"),
            parent_folder_id=next(iter(f.get("parents") or []), None),
            created_time=f.get("createdTime"),
            modified_time=f.get("modifiedTime"),
            book_count=counts.get(f["id"], 0),
        )
        for f in folders
        if f["id"] not in notes_ids and (parent_id is None or parent_id in (f.get("parents") or []))
    ]


def _load_states(user: User) -> List[DocumentState]:
    if not db_config.SessionLocal:
        raise RuntimeError("Database is not configured")
    with db_config.SessionLocal() as db:
        db_user = db.query(DBUser).filter(
            (DBUser.google_id == user.id) | (DBUser.email == user.email)
        ).first()
        return index_status_service.load_user_states(db, db_user.id) if db_user else []


async def _states_or_none(user: User) -> Optional[List[DocumentState]]:
    """Reading must keep working without the database, so its failure is not fatal here."""
    try:
        return await asyncio.to_thread(_load_states, user)
    except Exception as e:
        logger.error("Could not load index statuses: %s", e)
        return None


async def load_library(user: User, token: str) -> LibraryBootstrapResponse:
    (sync_file_id, sync_data), pdfs, folders, states = await asyncio.gather(
        google_drive_service.find_or_create_sync_file(token),
        google_drive_service.list_pdf_files(token),
        google_drive_service.list_folders(token),
        _states_or_none(user),
    )
    books = build_books(pdfs, sync_data, {f["id"] for f in folders}, collect_notes_folder_ids(folders))

    statuses = None
    if states is not None:
        known = index_status_service.by_book_id(states)
        statuses = {
            book.id: index_status_service.describe(known[book.id], book.contentHash)
            if book.id in known
            else index_status_service.not_indexed(book.id)
            for book in books
        }
    return LibraryBootstrapResponse(
        books=books,
        syncData=sync_data,
        syncFileId=sync_file_id,
        folders=build_folders(folders, pdfs),
        indexStatuses=statuses,
    )
