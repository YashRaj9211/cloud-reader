import asyncio
import logging
import traceback
from typing import Any, Dict, Optional, Union
from pydantic import BaseModel

from app.configs.kafka.config import get_kafka_producer
from app.pipeline.constants import TOPIC_PDF_DLQ
from app.pipeline.schemas import PdfDlqEvent
from app.pipeline.state import fail_run

logger = logging.getLogger(__name__)


async def publish_event(
    topic: str,
    event: Union[BaseModel, Dict[str, Any]],
    key: Optional[str] = None,
) -> None:
    """
    Publishes a Pydantic model or dict payload to a Kafka topic.
    Key defaults to document_id if present in event.
    """
    producer = await get_kafka_producer()
    payload = event.model_dump() if isinstance(event, BaseModel) else event

    message_key = key
    if message_key is None and isinstance(payload, dict):
        message_key = payload.get("document_id")

    key_bytes = str(message_key).encode("utf-8") if message_key else None
    await producer.send_and_wait(topic, value=payload, key=key_bytes)
    logger.info("Published event to [%s] with key=%s (event_id=%s)", topic, message_key, payload.get("event_id"))


async def publish_to_dlq(
    stage: str,
    document_id: str,
    error: Exception,
    user_id: Optional[str] = None,
    original_event: Optional[Dict[str, Any]] = None,
) -> None:
    """
    Records a stage failure: marks the run FAILED in the database directly, so the UI
    learns about it even when Kafka is the thing that broke, then publishes a DLQ event.
    """
    details = traceback.format_exc()
    run_id = (original_event or {}).get("run_id") or ""
    try:
        await asyncio.to_thread(fail_run, document_id, run_id, f"[{stage}] {error}")
    except Exception as db_err:
        logger.error("Could not mark document %s as FAILED: %s", document_id, db_err)

    # Credentials and bulk payloads do not belong in the DLQ
    summary = {
        k: v for k, v in (original_event or {}).items()
        if k not in ("access_token", "chunks", "embedded_chunks")
    }
    dlq_event = PdfDlqEvent(
        stage=stage,
        document_id=document_id,
        user_id=user_id,
        error_message=str(error),
        traceback=details,
        original_event=summary,
        run_id=run_id,
    )
    try:
        await publish_event(TOPIC_PDF_DLQ, dlq_event, key=document_id)
        logger.warning("Dispatched DLQ event for stage [%s], document [%s]: %s", stage, document_id, error)
    except Exception as pub_err:
        logger.error("Failed to publish DLQ event for stage [%s]: %s", stage, pub_err)
