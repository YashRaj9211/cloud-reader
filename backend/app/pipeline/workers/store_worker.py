import asyncio
import logging
from typing import List, Optional

from app.pipeline.workers.base import run_worker
from app.pipeline.constants import (
    TOPIC_PDF_EMBEDDED,
    GROUP_STORE,
)
from app.pipeline.schemas import PdfEmbeddedEvent
from app.pipeline.producer import publish_to_dlq
from app.pipeline.state import finish_run, has_record, is_active_run, update_run
from app.pipeline.workers.chunk_worker import chunk_id
from app.services.vector_store_service import (
    ChunkDocument,
    ChunkMetadata,
    vector_store_service,
)

logger = logging.getLogger(__name__)


async def process_store_message(event_data: dict) -> None:
    """Processes an embedded chunks batch event (Stage 5: ChromaDB Storage & Final Status Update)."""
    doc_id = event_data.get("document_id", "unknown")
    user_id = event_data.get("user_id")

    try:
        embed_event = PdfEmbeddedEvent(**event_data)
        user_id = embed_event.user_id
        doc_id = embed_event.document_id
        embedded_chunks = embed_event.embedded_chunks
        batch_idx = embed_event.batch_index
        total_batches = embed_event.total_batches

        logger.info(
            "[StoreWorker] Upserting batch %d/%d (%d chunks) for doc=%s to ChromaDB",
            batch_idx + 1, total_batches, len(embedded_chunks), doc_id
        )

        if not await asyncio.to_thread(is_active_run, doc_id, embed_event.run_id):
            logger.info("[StoreWorker] Run for doc %s is no longer active, skipping.", doc_id)
            return

        # 1. Map into ChunkDocument objects for ChromaDB
        chunk_docs: List[ChunkDocument] = []
        for ec in embedded_chunks:
            meta = ChunkMetadata(
                user_id=user_id,
                document_id=doc_id,
                chapter_id=ec.chapter_id or "",
                page_number=ec.page_number,
                chunk_index=ec.chunk_index,
            )
            chunk_docs.append(
                ChunkDocument(
                    id=ec.chunk_id,
                    document=ec.document,
                    metadata=meta,
                    embedding=ec.embedding,
                )
            )

        # 2. Upsert chunks into ChromaDB document_chunks collection
        await asyncio.to_thread(vector_store_service.upsert_chunks, chunk_docs)

        # 3. Batches of one document arrive in order (same partition key), so the highest
        #    stored index is the progress. Unlike a counter, it stays right on redelivery.
        is_final_batch = batch_idx + 1 >= total_batches
        stored = max(ec.chunk_index for ec in embedded_chunks) + 1
        if not await asyncio.to_thread(
            update_run, doc_id, embed_event.run_id, processed_chunks=stored
        ):
            logger.info("[StoreWorker] Run for doc %s was cancelled while storing.", doc_id)
            if not await asyncio.to_thread(has_record, doc_id):
                # Unindexed or deleted: take back what was just written
                await asyncio.to_thread(vector_store_service.delete_chunk_ids, [c.id for c in chunk_docs])
            return

        # 4. Only a complete index becomes INDEXED
        if is_final_batch:
            total_chunks = embed_event.total_chunks
            expected = {chunk_id(doc_id, i) for i in range(total_chunks)}
            present = await asyncio.to_thread(vector_store_service.get_chunk_ids, doc_id, user_id)
            missing = len(expected - present)
            if missing:
                raise RuntimeError(f"{missing} of {total_chunks} chunks are missing from the vector index.")
            # Left over from a previous index of this document
            await asyncio.to_thread(vector_store_service.delete_chunk_ids, present - expected)
            await asyncio.to_thread(finish_run, doc_id, embed_event.run_id, total_chunks)

        logger.info(
            "[StoreWorker] Stored batch %d/%d for doc %s in ChromaDB. Final batch: %s",
            batch_idx + 1, total_batches, doc_id, is_final_batch
        )

    except Exception as e:
        logger.error("[StoreWorker] Error storing chunks for doc %s: %s", doc_id, e)
        await publish_to_dlq(
            stage="STORE",
            document_id=doc_id,
            error=e,
            user_id=user_id,
            original_event=event_data,
        )


async def run_store_worker(stop_event: Optional[asyncio.Event] = None) -> None:
    """Kafka Consumer Loop for Stage 5 (Store in ChromaDB)."""
    await run_worker("StoreWorker", TOPIC_PDF_EMBEDDED, GROUP_STORE, process_store_message, stop_event)
