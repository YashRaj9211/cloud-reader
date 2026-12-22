import asyncio
import logging
from typing import Optional

from app.pipeline.workers.base import run_worker
from app.pipeline.constants import TOPIC_PDF_DLQ, GROUP_DLQ
from app.pipeline.schemas import PdfDlqEvent
from app.pipeline.state import fail_run

logger = logging.getLogger(__name__)


async def process_dlq_message(event_data: dict) -> None:
    """Processes a Dead-Letter Queue event by updating DB and logging."""
    try:
        dlq = PdfDlqEvent(**event_data)
        doc_id = dlq.document_id

        logger.error(
            "[DLQWorker] Caught failure in stage [%s] for document [%s]: %s\nTraceback:\n%s",
            dlq.stage, doc_id, dlq.error_message, dlq.traceback or ""
        )

        # Usually done already by publish_to_dlq; this covers a database that was down then
        await asyncio.to_thread(fail_run, doc_id, dlq.run_id, f"[{dlq.stage}] {dlq.error_message}")
    except Exception as e:
        logger.error("[DLQWorker] Error handling DLQ message: %s", e)


async def run_dlq_worker(stop_event: Optional[asyncio.Event] = None) -> None:
    """Kafka Consumer Loop for Dead-Letter Queue."""
    await run_worker("DLQWorker", TOPIC_PDF_DLQ, GROUP_DLQ, process_dlq_message, stop_event)
