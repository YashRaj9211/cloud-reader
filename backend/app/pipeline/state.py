"""
Database state of an indexing run.

Every run is identified by a run id derived from DocumentProcessing.started_at.
Workers carry it in their events, so events left over from an earlier run (or from a
document that was unindexed or deleted meanwhile) are dropped instead of being mixed in.

The functions here block; workers call them through asyncio.to_thread.
"""

import asyncio
import logging
import os
from contextlib import asynccontextmanager
from datetime import datetime, timedelta, timezone
from typing import Any, Optional

from app.configs.db import config as db_config
from app.models.document import Document
from app.models.document_processing import DocumentProcessing
from app.schema.enums import DocumentStatus

logger = logging.getLogger(__name__)

# A PROCESSING document without any sign of life for this long is considered dead.
STALE_AFTER = timedelta(minutes=int(os.getenv("INDEXING_STALE_MINUTES", "30")))
HEARTBEAT_SECONDS = 60


def as_utc(value: Optional[datetime]) -> Optional[datetime]:
    if value is None:
        return None
    return value.replace(tzinfo=timezone.utc) if value.tzinfo is None else value.astimezone(timezone.utc)


def run_id_for(started_at: Optional[datetime]) -> str:
    started = as_utc(started_at)
    return started.isoformat(timespec="microseconds") if started else ""


def is_stale(doc: Document, rec: Optional[DocumentProcessing]) -> bool:
    """True when a PROCESSING document has shown no progress for STALE_AFTER."""
    signs_of_life = [as_utc(doc.updated_at), as_utc(doc.created_at), as_utc(rec.started_at) if rec else None]
    latest = max((t for t in signs_of_life if t), default=None)
    return latest is None or datetime.now(timezone.utc) - latest > STALE_AFTER


def _active_record(db, document_id: str, run_id: str) -> Optional[DocumentProcessing]:
    rec = db.query(DocumentProcessing).filter(DocumentProcessing.document_id == document_id).first()
    if rec is None or rec.status != DocumentStatus.PROCESSING:
        return None
    # Events published before run ids existed carry none; accept them for the active run.
    if run_id and run_id != run_id_for(rec.started_at):
        return None
    return rec


def is_active_run(document_id: str, run_id: str) -> bool:
    if not db_config.SessionLocal:
        return True
    with db_config.SessionLocal() as db:
        return _active_record(db, document_id, run_id) is not None


def has_record(document_id: str) -> bool:
    """False once a document was unindexed or deleted."""
    if not db_config.SessionLocal:
        return True
    with db_config.SessionLocal() as db:
        return db.query(DocumentProcessing.id).filter(
            DocumentProcessing.document_id == document_id
        ).first() is not None


def update_run(document_id: str, run_id: str, **fields: Any) -> bool:
    """Updates the active run and its heartbeat. Returns False if the run is no longer active."""
    if not db_config.SessionLocal:
        return True
    with db_config.SessionLocal() as db:
        rec = _active_record(db, document_id, run_id)
        if rec is None:
            return False
        for name, value in fields.items():
            setattr(rec, name, value)
        db.query(Document).filter(Document.id == document_id).update(
            {Document.updated_at: datetime.now(timezone.utc)}, synchronize_session=False
        )
        db.commit()
        return True


def finish_run(document_id: str, run_id: str, total_chunks: int) -> bool:
    """Marks the run INDEXED and records which file content the index was built from."""
    if not db_config.SessionLocal:
        return True
    from app.services.document_storage_service import document_storage_service

    with db_config.SessionLocal() as db:
        rec = _active_record(db, document_id, run_id)
        doc = db.get(Document, document_id)
        if rec is None or doc is None:
            return False
        now = datetime.now(timezone.utc)
        rec.status = DocumentStatus.INDEXED
        rec.total_chunks = rec.processed_chunks = total_chunks
        rec.error_message = None
        rec.completed_at = now
        doc.status = DocumentStatus.INDEXED
        doc.indexed_at = now
        doc.content_hash = document_storage_service.pdf_md5(doc.user_id, doc.id)
        db.commit()
        return True


def fail_run(document_id: str, run_id: str, message: str) -> bool:
    """Marks the active run FAILED. A run that is finished or superseded stays untouched."""
    if not db_config.SessionLocal:
        return False
    with db_config.SessionLocal() as db:
        rec = _active_record(db, document_id, run_id)
        if rec is None:
            return False
        rec.status = DocumentStatus.FAILED
        rec.error_message = message
        rec.completed_at = datetime.now(timezone.utc)
        db.query(Document).filter(Document.id == document_id).update(
            {Document.status: DocumentStatus.FAILED}, synchronize_session=False
        )
        db.commit()
        return True


@asynccontextmanager
async def heartbeat(document_id: str, run_id: str):
    """Keeps a long stage (OCR of a scanned book) from looking dead."""

    async def beat():
        while True:
            await asyncio.sleep(HEARTBEAT_SECONDS)
            try:
                await asyncio.to_thread(update_run, document_id, run_id)
            except Exception as e:
                logger.warning("Heartbeat for document %s failed: %s", document_id, e)

    task = asyncio.create_task(beat())
    try:
        yield
    finally:
        task.cancel()
