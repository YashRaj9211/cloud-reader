import asyncio
import logging
from pathlib import Path
from typing import Optional

from app.pipeline.workers.base import run_worker
from app.pipeline.constants import (
    TOPIC_PDF_FETCHED,
    TOPIC_PDF_PARSED,
    GROUP_PARSE,
)
from app.pipeline.schemas import PdfFetchedEvent, PdfParsedEvent
from app.pipeline.producer import publish_event, publish_to_dlq
from app.pipeline.state import heartbeat, update_run
from app.functions.parser import pdf_parser, get_pdf_page_count
from app.services.document_storage_service import document_storage_service

logger = logging.getLogger(__name__)


def is_usable_markdown(text: Optional[str]) -> bool:
    """Rejects files cached by older versions: object reprs and the no-text placeholder."""
    return bool(
        text
        and text.strip()
        and not text.startswith(("PdfResult(", "<PdfResult"))
        and "(No textual content could be extracted from this PDF.)" not in text
    )


async def process_parse_message(event_data: dict) -> None:
    """Processes a fetched PDF event (Stage 2: Parse to Markdown)."""
    doc_id = event_data.get("document_id", "unknown")
    user_id = event_data.get("user_id")

    try:
        fetched = PdfFetchedEvent(**event_data)
        user_id = fetched.user_id
        doc_id = fetched.document_id
        pdf_path = Path(fetched.pdf_path)

        logger.info("[ParseWorker] Starting parse for doc=%s at %s", doc_id, pdf_path)

        if not pdf_path.exists():
            raise FileNotFoundError(f"PDF file not found at {pdf_path}")

        # Record the page count first, so the UI can show "Parsing N pages" while it happens
        total_pages = await asyncio.to_thread(get_pdf_page_count, str(pdf_path))
        if not await asyncio.to_thread(update_run, doc_id, fetched.run_id, total_pages=total_pages):
            logger.info("[ParseWorker] Run for doc %s is no longer active, skipping.", doc_id)
            return

        markdown_content = await asyncio.to_thread(document_storage_service.read_markdown, user_id, doc_id)
        if is_usable_markdown(markdown_content):
            md_path = document_storage_service.get_markdown_path(user_id, doc_id)
            logger.info("[ParseWorker] Valid cached markdown found for doc %s. Reusing.", doc_id)
        else:
            async with heartbeat(doc_id, fetched.run_id):
                markdown_content = await asyncio.to_thread(pdf_parser, str(pdf_path))
            if not markdown_content.strip():
                raise ValueError("No text could be extracted from this PDF, even with OCR.")
            md_path = await asyncio.to_thread(
                document_storage_service.save_markdown, user_id, doc_id, markdown_content
            )
            logger.info("[ParseWorker] Saved parsed markdown to %s (%d chars)", md_path, len(markdown_content))

        # Emit next event in pipeline: PDF_PARSED
        next_event = PdfParsedEvent(
            document_id=doc_id,
            user_id=user_id,
            markdown_path=str(md_path.resolve()),
            character_count=len(markdown_content),
            total_pages=total_pages,
            filename=fetched.filename,
            run_id=fetched.run_id,
        )
        await publish_event(TOPIC_PDF_PARSED, next_event, key=doc_id)
        logger.info("[ParseWorker] Successfully queued doc %s to [%s] (%d pages)", doc_id, TOPIC_PDF_PARSED, total_pages)

    except Exception as e:
        logger.error("[ParseWorker] Error parsing document %s: %s", doc_id, e)
        await publish_to_dlq(
            stage="PARSE",
            document_id=doc_id,
            error=e,
            user_id=user_id,
            original_event=event_data,
        )


async def run_parse_worker(stop_event: Optional[asyncio.Event] = None) -> None:
    """Kafka Consumer Loop for Stage 2 (Parse)."""
    await run_worker("ParseWorker", TOPIC_PDF_FETCHED, GROUP_PARSE, process_parse_message, stop_event)
