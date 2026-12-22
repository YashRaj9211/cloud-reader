import logging
from dataclasses import dataclass
from typing import Any, Callable, Dict, Iterable, List, Optional, Set
from app.configs.chroma import get_document_chunks_collection

logger = logging.getLogger(__name__)


@dataclass
class ChunkMetadata:
    user_id: str
    document_id: str
    chapter_id: str = ""
    page_number: int = 1
    chunk_index: int = 0

    def to_dict(self) -> Dict[str, Any]:
        return {
            "user_id": str(self.user_id),
            "document_id": str(self.document_id),
            "chapter_id": str(self.chapter_id or ""),
            "page_number": int(self.page_number),
            "chunk_index": int(self.chunk_index),
        }


@dataclass
class ChunkDocument:
    id: str
    document: str
    metadata: ChunkMetadata
    embedding: Optional[List[float]] = None


@dataclass
class SearchResult:
    id: str
    document: str
    metadata: Dict[str, Any]
    distance: Optional[float] = None


class VectorStoreService:
    """
    Service managing vector storage in a single ChromaDB collection: 'document_chunks'.
    Tenant isolation and scoped queries are strictly enforced using metadata filters.
    """

    def _run(self, operation: Callable[[Any], Any]) -> Any:
        """
        Runs an operation on the collection. The cached handle holds the collection's
        UUID, which is gone once ChromaDB was recreated, so look it up again once
        before giving up.
        """
        from chromadb.errors import NotFoundError

        try:
            return operation(get_document_chunks_collection())
        except NotFoundError:
            return operation(get_document_chunks_collection(refresh=True))

    @staticmethod
    def _document_filter(document_id: str, user_id: str) -> Dict[str, Any]:
        return {"$and": [{"user_id": {"$eq": user_id}}, {"document_id": {"$eq": document_id}}]}

    def upsert_chunks(self, chunks: List[ChunkDocument], batch_size: int = 250) -> None:
        """
        Upserts a list of document chunks with embeddings and metadata
        into the shared 'document_chunks' collection.
        """
        if not chunks:
            return

        total = len(chunks)

        for i in range(0, total, batch_size):
            batch = chunks[i : i + batch_size]
            ids = [chunk.id for chunk in batch]
            documents = [chunk.document for chunk in batch]
            metadatas = [chunk.metadata.to_dict() for chunk in batch]
            embeddings = [chunk.embedding for chunk in batch if chunk.embedding is not None]

            kwargs: Dict[str, Any] = {
                "ids": ids,
                "documents": documents,
                "metadatas": metadatas,
            }
            if len(embeddings) == len(batch):
                kwargs["embeddings"] = embeddings

            self._run(lambda col: col.upsert(**kwargs))
            logger.info("Upserted %d/%d chunks into document_chunks collection", min(i + batch_size, total), total)

    def delete_chunks_by_document(self, document_id: str, user_id: str) -> None:
        """
        Deletes all chunks belonging to a document under a specific user (tenant isolation).
        """
        where = self._document_filter(document_id, user_id)
        try:
            self._run(lambda col: col.delete(where=where))
            logger.info("Deleted chunks for document_id=%s, user_id=%s", document_id, user_id)
        except Exception as e:
            logger.error("Error deleting chunks for document_id=%s: %s", document_id, e)
            raise

    def delete_chunks_by_user(self, user_id: str) -> None:
        """
        Deletes all chunks belonging to a user (e.g. account wipe).
        """
        where = {"user_id": {"$eq": user_id}}
        try:
            self._run(lambda col: col.delete(where=where))
            logger.info("Deleted all chunks for user_id=%s", user_id)
        except Exception as e:
            logger.error("Error deleting chunks for user_id=%s: %s", user_id, e)
            raise

    def get_chunk_ids(self, document_id: str, user_id: str) -> Set[str]:
        """IDs of all stored chunks of a document. Raises if ChromaDB is unreachable."""
        where = self._document_filter(document_id, user_id)
        return set(self._run(lambda col: col.get(where=where, include=[]))["ids"])

    def delete_chunk_ids(self, ids: Iterable[str], batch_size: int = 250) -> None:
        pending = list(ids)
        for i in range(0, len(pending), batch_size):
            batch = pending[i : i + batch_size]
            self._run(lambda col: col.delete(ids=batch))

    def has_chunks_for_document(self, document_id: str, user_id: str) -> Optional[bool]:
        """
        Whether the document has at least one stored chunk, or None if ChromaDB is
        unreachable. Fetches a single id, so it stays cheap for large books.
        """
        where = self._document_filter(document_id, user_id)
        try:
            return bool(self._run(lambda col: col.get(where=where, include=[], limit=1))["ids"])
        except Exception as e:
            logger.warning("Could not check ChromaDB for document_id=%s: %s", document_id, e)
            return None

    def search(
        self,
        query_embedding: List[float],
        where: Optional[Dict[str, Any]] = None,
        n_results: int = 10,
    ) -> List[SearchResult]:
        """
        Executes a similarity search against the document_chunks collection
        filtered by the provided where clause.
        """
        query_params: Dict[str, Any] = {
            "query_embeddings": [query_embedding],
            "n_results": n_results,
            "include": ["documents", "metadatas", "distances"],
        }
        if where:
            query_params["where"] = where

        res = self._run(lambda col: col.query(**query_params))

        results: List[SearchResult] = []
        ids_list = res.get("ids", [[]])[0]
        docs_list = res.get("documents", [[]])[0]
        metas_list = res.get("metadatas", [[]])[0]
        dists_list = res.get("distances", [[]])[0] if res.get("distances") else [None] * len(ids_list)

        for cid, doc, meta, dist in zip(ids_list, docs_list, metas_list, dists_list):
            results.append(
                SearchResult(
                    id=cid,
                    document=doc,
                    metadata=meta or {},
                    distance=dist,
                )
            )

        return results


vector_store_service = VectorStoreService()

