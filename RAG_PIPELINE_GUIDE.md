# RAG Pipeline Guide

How books are indexed and searched, and how to test and inspect it. Flow diagrams: `FLOW.md`, section 2.

## 1. Stages

Kafka connects five workers in `backend/app/pipeline/workers/`. They run inside the API process.

| Stage | What it does | Reused when unchanged |
| :--- | :--- | :--- |
| fetch | Downloads the PDF from Google Drive | `source.pdf`, compared by Drive's MD5 |
| parse | Extracts Markdown per page; OCRs pages without text | `parsed.md` |
| chunk | Splits at headings, then to 1000 characters with 150 overlap; merges sections under 200 characters | – |
| embed | NVIDIA embeddings (`EMBEDDING_MODEL`) | `embeddings/*.npy`, keyed by model and text |
| store | Upserts into the ChromaDB collection `document_chunks`, verifies that every chunk is present | – |

Cached files live in `backend/storage/documents/{user_id}/{document_id}/`.

**Search** (`services/query_service.py`): 30 candidates by vector similarity, reranked with
`RERANK_MODEL`. Chat uses the best `RAG_RERANK_TOP_N` (default 5). If reranking fails, vector order is used.

## 2. Status

| Status | Meaning | UI |
| :--- | :--- | :--- |
| `UPLOADED` | Never indexed, or removed from the index | Index for AI |
| `PROCESSING` | Running | Progress |
| `INDEXED` | Complete | AI Copilot |
| `NEEDS_REINDEX` | Vectors missing in ChromaDB, or the file changed in Drive | Restore index |
| `FAILED` | A stage failed, or no progress for `INDEXING_STALE_MINUTES` (default 30) | Retry |

`POST /api/books/{id}/index` does nothing for a book that is running or complete; add `?force=true` to
rebuild anyway.

**Every book shows "Restore index"?** The app is talking to an empty ChromaDB. Port 8001 may belong to
another project's container: check `docker ps`, then set `CHROMA_PORT`.

## 3. Tests

```powershell
cd backend
.venv\Scripts\python -m unittest discover -s tests
```

They run the real API and workers with SQLite, an in-memory ChromaDB, and fake Drive, embeddings and LLM.
No external service is touched. `scripts/test_pipeline.py` is the variant that uses the configured services.

## 4. Inspecting ChromaDB

```python
import chromadb

client = chromadb.HttpClient(host="localhost", port=8001)  # CHROMA_HOST / CHROMA_PORT
chunks = client.get_collection("document_chunks")
print(chunks.count())
print(chunks.get(where={"document_id": "<document id>"}, limit=3))
```

Chunk ids are `{document_id}:{index}`.

## 5. Outdated scripts

`backend/inspect_pipeline.py` and `backend/test_pipeline.py` belong to the earlier Celery pipeline.
`inspect_pipeline.py` no longer starts, and neither script covers the pipeline described here.
