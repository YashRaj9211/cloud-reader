import asyncio
import logging
import re
from pathlib import Path
from typing import List, Optional

from app.pipeline.workers.base import run_worker
from app.configs.db.config import SessionLocal
from app.models.chapter import Chapter
from app.pipeline.constants import (
    TOPIC_PDF_PARSED,
    TOPIC_PDF_CHUNKED,
    GROUP_CHUNK,
    CHUNK_BATCH_SIZE,
)
from app.pipeline.schemas import PdfParsedEvent, PdfChunkedEvent, ChunkPayload
from app.pipeline.producer import publish_event, publish_to_dlq
from app.pipeline.state import update_run
from app.functions.text_splitter import markdown_splitter

logger = logging.getLogger(__name__)

PAGE_MARKER_PATTERN = re.compile(r"<!--\s*PAGE:\s*(\d+)\s*-->")


def chunk_id(document_id: str, index: int) -> str:
    return f"{document_id}:{index}"


def _load_chapters(document_id: str) -> List[Chapter]:
    if not SessionLocal:
        return []
    with SessionLocal() as db:
        return db.query(Chapter).filter(Chapter.document_id == document_id).all()


async def process_chunk_message(event_data: dict) -> None:
    """Processes a parsed Markdown event (Stage 3: Chunking)."""
    doc_id = event_data.get("document_id", "unknown")
    user_id = event_data.get("user_id")

    try:
        parsed = PdfParsedEvent(**event_data)
        user_id = parsed.user_id
        doc_id = parsed.document_id
        md_path = Path(parsed.markdown_path)

        logger.info("[ChunkWorker] Starting chunking for doc=%s from %s", doc_id, md_path)

        if not md_path.exists():
            raise FileNotFoundError(f"Markdown file not found at {md_path}")

        markdown_text = await asyncio.to_thread(md_path.read_text, encoding="utf-8")

        # 1. Retrieve chapters for mapping
        chapters = await asyncio.to_thread(_load_chapters, doc_id)

        def find_chapter_id(page_num: int) -> str:
            for chap in chapters:
                if chap.page_start <= page_num <= chap.page_end:
                    return str(chap.id)
            return ""

        # 2. Extract sections per page or as full text
        page_sections: List[tuple[int, str]] = []
        parts = PAGE_MARKER_PATTERN.split(markdown_text)

        if len(parts) > 1:
            # First part (before first <!-- PAGE: N --> marker) if non-empty
            if parts[0].strip():
                page_sections.append((1, parts[0].strip()))
            for i in range(1, len(parts), 2):
                p_num = int(parts[i])
                p_text = parts[i + 1].strip()
                if p_text:
                    page_sections.append((p_num, p_text))
        else:
            page_sections.append((1, markdown_text.strip()))

        # 3. Split each page section and attach metadata
        chunk_payloads: List[ChunkPayload] = []
        chunk_idx = 0

        for page_num, section_text in page_sections:
            raw_chunks = markdown_splitter(section_text)
            chap_id = find_chapter_id(page_num)

            for text in raw_chunks:
                if not text.strip():
                    continue
                # Deterministic: a redelivered event or a re-index overwrites, never duplicates
                cid = chunk_id(doc_id, chunk_idx)
                chunk_payloads.append(
                    ChunkPayload(
                        chunk_id=cid,
                        document=text,
                        chunk_index=chunk_idx,
                        page_number=page_num,
                        chapter_id=chap_id,
                        metadata={
                            "user_id": user_id,
                            "document_id": doc_id,
                            "chunk_index": chunk_idx,
                            "page_number": page_num,
                            "chapter_id": chap_id,
                        }
                    )
                )
                chunk_idx += 1

        if not chunk_payloads:
            raise ValueError("The document contains no indexable text.")

        total_chunks = len(chunk_payloads)
        logger.info("[ChunkWorker] Split document %s into %d chunks", doc_id, total_chunks)

        # 4. Record total_chunks; this also stops runs that were cancelled meanwhile
        if not await asyncio.to_thread(
            update_run, doc_id, parsed.run_id, total_chunks=total_chunks, processed_chunks=0
        ):
            logger.info("[ChunkWorker] Run for doc %s is no longer active, skipping.", doc_id)
            return

        # 5. Batch and emit to PDF_CHUNKED topic
        batches = [
            chunk_payloads[i : i + CHUNK_BATCH_SIZE]
            for i in range(0, total_chunks, CHUNK_BATCH_SIZE)
        ]
        total_batches = len(batches)

        for b_idx, batch in enumerate(batches):
            chunk_event = PdfChunkedEvent(
                document_id=doc_id,
                user_id=user_id,
                chunks=batch,
                batch_index=b_idx,
                total_batches=total_batches,
                total_chunks=total_chunks,
                run_id=parsed.run_id,
            )
            await publish_event(TOPIC_PDF_CHUNKED, chunk_event, key=doc_id)

        logger.info(
            "[ChunkWorker] Successfully queued %d chunk batches (%d total chunks) for doc %s to [%s]",
            total_batches, total_chunks, doc_id, TOPIC_PDF_CHUNKED
        )

    except Exception as e:
        logger.error("[ChunkWorker] Error chunking document %s: %s", doc_id, e)
        await publish_to_dlq(
            stage="CHUNK",
            document_id=doc_id,
            error=e,
            user_id=user_id,
            original_event=event_data,
        )


async def run_chunk_worker(stop_event: Optional[asyncio.Event] = None) -> None:
    """Kafka Consumer Loop for Stage 3 (Chunk)."""
    await run_worker("ChunkWorker", TOPIC_PDF_PARSED, GROUP_CHUNK, process_chunk_message, stop_event)
