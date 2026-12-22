import asyncio
import logging
from typing import Optional

from tenacity import AsyncRetrying, retry_if_not_exception_type, stop_after_attempt, wait_exponential

from app.pipeline.workers.base import run_worker
from app.pipeline.constants import (
    TOPIC_PDF_INDEX_REQUEST,
    TOPIC_PDF_FETCHED,
    GROUP_FETCH,
)
from app.pipeline.schemas import PdfIndexRequestEvent, PdfFetchedEvent
from app.pipeline.producer import publish_event, publish_to_dlq
from app.pipeline.state import is_active_run
from app.services.google_drive_service import GoogleDriveAuthError, google_drive_service
from app.services.document_storage_service import document_storage_service

logger = logging.getLogger(__name__)


async def process_fetch_message(event_data: dict) -> None:
    """Processes a single PDF index request event (Stage 1: Fetch)."""
    doc_id = event_data.get("document_id", "unknown")
    user_id = event_data.get("user_id")

    try:
        req = PdfIndexRequestEvent(**event_data)
        user_id = req.user_id
        doc_id = req.document_id
        file_id = req.google_drive_file_id
        token = req.access_token

        logger.info("[FetchWorker] Starting fetch for doc=%s, file_id=%s, user=%s", doc_id, file_id, user_id)

        if not await asyncio.to_thread(is_active_run, doc_id, req.run_id):
            logger.info("[FetchWorker] Run for doc %s is no longer active, skipping.", doc_id)
            return

        # The reader may already have cached this file; reuse it unless Drive has newer content
        cached_md5 = await asyncio.to_thread(document_storage_service.pdf_md5, user_id, doc_id)
        if cached_md5 and req.content_md5 in ("", cached_md5):
            logger.info("[FetchWorker] Document %s already cached in storage. Reusing local copy.", doc_id)
        else:
            async for attempt in AsyncRetrying(
                stop=stop_after_attempt(3),
                wait=wait_exponential(min=2, max=20),
                retry=retry_if_not_exception_type(GoogleDriveAuthError),
                reraise=True,
            ):
                with attempt:
                    pdf_bytes = await google_drive_service.download_pdf_content(token, file_id)
            await asyncio.to_thread(document_storage_service.save_pdf, user_id, doc_id, pdf_bytes)
            logger.info("[FetchWorker] Downloaded %d bytes for doc %s", len(pdf_bytes), doc_id)
        pdf_path = document_storage_service.get_pdf_path(user_id, doc_id)

        # Emit next event in pipeline: PDF_FETCHED
        next_event = PdfFetchedEvent(
            document_id=doc_id,
            google_drive_file_id=file_id,
            user_id=user_id,
            pdf_path=str(pdf_path.resolve()),
            file_size=pdf_path.stat().st_size,
            filename=req.filename,
            run_id=req.run_id,
        )
        await publish_event(TOPIC_PDF_FETCHED, next_event, key=doc_id)
        logger.info("[FetchWorker] Successfully queued doc %s to [%s]", doc_id, TOPIC_PDF_FETCHED)

    except Exception as e:
        logger.error("[FetchWorker] Error fetching document %s: %s", doc_id, e)
        await publish_to_dlq(
            stage="FETCH",
            document_id=doc_id,
            error=e,
            user_id=user_id,
            original_event=event_data,
        )


async def run_fetch_worker(stop_event: Optional[asyncio.Event] = None) -> None:
    """Kafka Consumer Loop for Stage 1 (Fetch)."""
    await run_worker("FetchWorker", TOPIC_PDF_INDEX_REQUEST, GROUP_FETCH, process_fetch_message, stop_event)
