import asyncio
import logging
from typing import List, Optional

from app.pipeline.workers.base import run_worker
from app.pipeline.constants import (
    TOPIC_PDF_CHUNKED,
    TOPIC_PDF_EMBEDDED,
    GROUP_EMBED,
    EMBEDDING_BATCH_SIZE,
)
from app.pipeline.schemas import (
    PdfChunkedEvent,
    PdfEmbeddedEvent,
    EmbeddedChunkPayload,
)
from app.pipeline.producer import publish_event, publish_to_dlq
from app.config import EMBEDDING_MODEL
from app.pipeline.state import is_active_run
from app.services.document_storage_service import document_storage_service
from app.services.embedding_service import embedding_service

logger = logging.getLogger(__name__)


async def process_embed_message(event_data: dict) -> None:
    """Processes a chunk batch event (Stage 4: Embedding Generation)."""
    doc_id = event_data.get("document_id", "unknown")
    user_id = event_data.get("user_id")

    try:
        chunk_event = PdfChunkedEvent(**event_data)
        user_id = chunk_event.user_id
        doc_id = chunk_event.document_id
        chunks = chunk_event.chunks

        logger.info(
            "[EmbedWorker] Generating embeddings for doc=%s, batch %d/%d (%d chunks)",
            doc_id, chunk_event.batch_index + 1, chunk_event.total_batches, len(chunks)
        )

        texts = [c.document for c in chunks]

        if not await asyncio.to_thread(is_active_run, doc_id, chunk_event.run_id):
            logger.info("[EmbedWorker] Run for doc %s is no longer active, skipping.", doc_id)
            return

        # Vectors of an unchanged batch come from disk: rebuilding an index costs no API calls
        embeddings = await asyncio.to_thread(
            document_storage_service.load_embeddings, user_id, doc_id, EMBEDDING_MODEL, texts
        )
        if embeddings is None:
            embeddings = []
            for i in range(0, len(texts), EMBEDDING_BATCH_SIZE):
                embeddings.extend(
                    await asyncio.to_thread(
                        embedding_service.embed_documents, texts[i : i + EMBEDDING_BATCH_SIZE]
                    )
                )
            if len(embeddings) != len(chunks):
                raise ValueError(
                    f"Embedding count mismatch: expected {len(chunks)}, got {len(embeddings)}"
                )
            await asyncio.to_thread(
                document_storage_service.save_embeddings,
                user_id, doc_id, EMBEDDING_MODEL, texts, embeddings,
            )

        # Pair chunks with embeddings
        embedded_chunks: List[EmbeddedChunkPayload] = []
        for chunk, emb in zip(chunks, embeddings):
            embedded_chunks.append(
                EmbeddedChunkPayload(
                    chunk_id=chunk.chunk_id,
                    document=chunk.document,
                    page_number=chunk.page_number,
                    chunk_index=chunk.chunk_index,
                    chapter_id=chunk.chapter_id,
                    embedding=emb,
                    metadata=chunk.metadata,
                )
            )

        # Emit next event in pipeline: PDF_EMBEDDED
        next_event = PdfEmbeddedEvent(
            document_id=doc_id,
            user_id=user_id,
            embedded_chunks=embedded_chunks,
            batch_index=chunk_event.batch_index,
            total_batches=chunk_event.total_batches,
            total_chunks=chunk_event.total_chunks,
            run_id=chunk_event.run_id,
        )
        await publish_event(TOPIC_PDF_EMBEDDED, next_event, key=doc_id)
        logger.info(
            "[EmbedWorker] Successfully queued embedded batch %d/%d for doc %s to [%s]",
            chunk_event.batch_index + 1, chunk_event.total_batches, doc_id, TOPIC_PDF_EMBEDDED
        )

    except Exception as e:
        logger.error("[EmbedWorker] Error embedding document %s: %s", doc_id, e)
        await publish_to_dlq(
            stage="EMBED",
            document_id=doc_id,
            error=e,
            user_id=user_id,
            original_event=event_data,
        )


async def run_embed_worker(stop_event: Optional[asyncio.Event] = None) -> None:
    """Kafka Consumer Loop for Stage 4 (Embed)."""
    await run_worker("EmbedWorker", TOPIC_PDF_CHUNKED, GROUP_EMBED, process_embed_message, stop_event)
