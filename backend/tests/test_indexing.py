"""
End-to-end tests of the library, PDF and indexing APIs.

Run from backend/:  .venv/Scripts/python -m unittest discover -s tests -v

Nothing external is touched: SQLite instead of Neon, an in-memory ChromaDB, a fake Google
Drive behind httpx, fake embeddings, and an in-process queue that drives the real workers.
"""

import asyncio
import contextlib
import hashlib
import json
import sys
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import chromadb
import httpx
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

import app.main as main
import app.models  # noqa: F401  (registers all tables)
from app.agents.chat_agent import tools as chat_tools
from app.configs.chroma import config as chroma_config
from app.configs.db import config as db_config
from app.controllers import books as books_controller
from app.functions.text_splitter import markdown_splitter
from app.middlewares.auth import AuthenticationMiddleware
from app.models.document import Document
from app.models.document_processing import DocumentProcessing
from app.pipeline import producer, state
from app.pipeline.workers import chunk_worker, dlq_worker, embed_worker, fetch_worker, parse_worker, store_worker
from app.pipeline import constants as topics
from app.schema.enums import DocumentStatus
from app.schemas import User
from app.services import google_drive_service as drive
from app.services import query_service as query_module
from app.services.document_storage_service import document_storage_service as storage
from app.services.embedding_service import embedding_service

USER = User(id="google-1", email="reader@example.com", name="Reader")


def make_pdf(pages: list[str]) -> bytes:
    """A minimal text PDF with one line per sentence."""
    objects = ["<< /Type /Catalog /Pages 2 0 R >>"]
    kids = " ".join(f"{4 + i * 2} 0 R" for i in range(len(pages)))
    objects.append(f"<< /Type /Pages /Kids [{kids}] /Count {len(pages)} >>")
    objects.append("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>")
    for i, text in enumerate(pages):
        lines = " ".join(f"({line.strip()}.) Tj 0 -16 Td" for line in text.split(".") if line.strip())
        stream = f"BT /F1 11 Tf 50 750 Td {lines} ET"
        objects.append(
            f"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents {5 + i * 2} 0 R "
            f"/Resources << /Font << /F1 3 0 R >> >> >>"
        )
        objects.append(f"<< /Length {len(stream)} >>\nstream\n{stream}\nendstream")
    out, offsets = b"%PDF-1.4\n", []
    for number, body in enumerate(objects, 1):
        offsets.append(len(out))
        out += f"{number} 0 obj\n{body}\nendobj\n".encode()
    xref = len(out)
    out += f"xref\n0 {len(objects) + 1}\n0000000000 65535 f \n".encode()
    out += b"".join(f"{o:010d} 00000 n \n".encode() for o in offsets)
    return out + f"trailer << /Size {len(objects) + 1} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF".encode()


def book_pages(topic: str, count: int = 30) -> list[str]:
    return [
        " ".join(f"Page {p} sentence {s} explains {topic} in some detail for the reader." for s in range(25))
        for p in range(1, count + 1)
    ]


class FakeDrive:
    """Implements the few Drive REST calls the app makes, two files per result page."""

    def __init__(self):
        self.files, self.content, self.calls = {}, {}, []
        self.break_sync_download = False

    def add(self, file_id, name, content=b"", mime="application/pdf", parents=("root",)):
        self.files[file_id] = {
            "id": file_id, "name": name, "mimeType": mime, "parents": list(parents),
            "createdTime": "2026-01-01T00:00:00Z", "modifiedTime": "2026-01-01T00:00:00Z",
        }
        self.put(file_id, content)

    def put(self, file_id, content):
        self.content[file_id] = content
        self.files[file_id].update(size=str(len(content)), md5Checksum=hashlib.md5(content).hexdigest())

    @property
    def sync_books(self):
        return json.loads(self.content["sync"])["books"]

    def handle(self, request: httpx.Request) -> httpx.Response:
        self.calls.append(f"{request.method} {request.url.path}")
        path, params = request.url.path, request.url.params
        if path == "/drive/v3/files":
            q = params["q"]
            found = [
                f for f in self.files.values()
                if ("mimeType = " not in q or f"mimeType = '{f['mimeType']}'" in q)
                and ("name = " not in q or f"name = '{f['name']}'" in q)
                and (" in parents" not in q or any(f"'{p}' in parents" in q for p in f["parents"]))
            ]
            start = int(params.get("pageToken", 0))
            body = {"files": found[start:start + 2]}
            if start + 2 < len(found):
                body["nextPageToken"] = str(start + 2)
            return httpx.Response(200, json=body)
        file_id = path.rsplit("/", 1)[1]
        if file_id not in self.files:
            return httpx.Response(404, text="File not found: 401kbook")
        if request.method == "PATCH":
            self.put(file_id, request.content)
            return httpx.Response(200, json={"id": file_id})
        if request.method == "DELETE":
            del self.files[file_id]
            return httpx.Response(204)
        if params.get("alt") == "media":
            if file_id == "sync" and self.break_sync_download:
                return httpx.Response(500, text="backend error")
            return httpx.Response(200, content=self.content[file_id])
        return httpx.Response(200, json=self.files[file_id])


class IndexingTest(unittest.TestCase):
    def setUp(self):
        stack = contextlib.ExitStack()
        self.addCleanup(stack.close)
        patch = lambda *a, **k: stack.enter_context(mock.patch.object(*a, **k))

        engine = create_engine("sqlite://", poolclass=StaticPool, connect_args={"check_same_thread": False})
        db_config.Base.metadata.create_all(engine)
        self.Session = sessionmaker(bind=engine, autoflush=False)
        for module in (db_config, chunk_worker, chat_tools):
            patch(module, "SessionLocal", self.Session)

        patch(storage, "base_dir", Path(stack.enter_context(tempfile.TemporaryDirectory(ignore_cleanup_errors=True))))
        self.chroma = chromadb.EphemeralClient()
        self.wipe_chroma()
        patch(chroma_config, "_chroma_client", self.chroma)
        patch(chroma_config, "_document_chunks_collection", None)

        self.drive = FakeDrive()

        @contextlib.asynccontextmanager
        async def drive_client():
            async with httpx.AsyncClient(transport=httpx.MockTransport(self.drive.handle)) as client:
                yield client

        patch(drive, "_drive_client", drive_client)

        self.embed_calls = 0
        self.embed_error = None

        def embed(texts):
            self.embed_calls += 1
            if self.embed_error and self.embed_calls >= self.embed_error:
                raise RuntimeError("embedding API down")
            return [[float(b) for b in hashlib.sha256(t.encode()).digest()] for t in texts]

        patch(embedding_service, "embed_documents", embed)
        patch(embedding_service, "embed_query", lambda text: embed([text])[0])
        self.rerank = patch(query_module, "rerank_chunks", side_effect=lambda q, c, top_n: c[:top_n])

        self.queue = []

        async def publish(topic, event, key=None):
            payload = event if isinstance(event, dict) else event.model_dump()
            self.queue.append((topic, json.loads(json.dumps(payload))))

        for module in (books_controller, producer, fetch_worker, parse_worker, chunk_worker, embed_worker):
            patch(module, "publish_event", publish)

        async def authenticate(middleware, request, token):
            request.state.user, request.state.access_token = USER, "drive-token"

        patch(AuthenticationMiddleware, "_authenticate_token", authenticate)
        patch(books_controller, "_pdf_locations", {})
        self.api = TestClient(main.app, headers={"Authorization": "Bearer t"})

        def get_db():
            with self.Session() as db:
                yield db

        main.app.dependency_overrides[db_config.get_db] = get_db
        self.addCleanup(main.app.dependency_overrides.clear)

        self.pdf = make_pdf(book_pages("gradient descent"))
        self.drive.add("sync", "cloud_pdf_reader_sync.json", b'{"books": {}}', "application/json")
        self.drive.add("book1", "Book One.pdf", self.pdf)

    # ── helpers ──
    def wipe_chroma(self):
        with contextlib.suppress(Exception):
            self.chroma.delete_collection("document_chunks")

    HANDLERS = {
        topics.TOPIC_PDF_INDEX_REQUEST: fetch_worker.process_fetch_message,
        topics.TOPIC_PDF_FETCHED: parse_worker.process_parse_message,
        topics.TOPIC_PDF_PARSED: chunk_worker.process_chunk_message,
        topics.TOPIC_PDF_CHUNKED: embed_worker.process_embed_message,
        topics.TOPIC_PDF_EMBEDDED: store_worker.process_store_message,
        topics.TOPIC_PDF_DLQ: dlq_worker.process_dlq_message,
    }

    def run_pipeline(self, deliveries=1):
        delivered = []

        async def drain():
            while self.queue:
                topic, payload = self.queue.pop(0)
                delivered.append((topic, payload))
                for _ in range(deliveries):
                    await self.HANDLERS[topic](payload)

        asyncio.run(drain())
        return delivered

    def index(self, book="book1", **params):
        return self.api.post(f"/api/books/{book}/index", params=params).json()

    def status(self, book="book1"):
        return self.api.get(f"/api/books/{book}/index-status").json()

    def library(self):
        response = self.api.get("/api/books")
        self.assertEqual(response.status_code, 200, response.text)
        return response.json()

    def chunk_count(self):
        return self.chroma.get_collection("document_chunks").count()

    # ── indexing ──
    def test_index_reports_real_progress_and_completes(self):
        self.assertEqual(self.status()["status"], "UPLOADED")
        self.assertEqual(self.index()["status"], "queued")
        self.assertEqual(self.status()["status"], "PROCESSING")
        self.run_pipeline()
        status = self.status()
        self.assertEqual(status["status"], "INDEXED", status)
        self.assertEqual(status["total_pages"], 30)
        self.assertGreater(status["total_chunks"], 40)
        self.assertEqual(status["processed_chunks"], status["total_chunks"])
        self.assertEqual(self.chunk_count(), status["total_chunks"])

    def test_finished_index_is_not_rebuilt(self):
        self.index()
        self.assertEqual(self.index()["status"], "already_processing")
        self.run_pipeline()
        self.assertEqual(self.index()["status"], "already_indexed")
        self.assertEqual(self.queue, [])

    def test_redelivered_events_do_not_duplicate_chunks(self):
        self.index()
        self.run_pipeline(deliveries=2)
        status = self.status()
        self.assertEqual(status["status"], "INDEXED")
        self.assertEqual(self.chunk_count(), status["total_chunks"])

    def test_lost_vector_db_is_restored_without_embedding_again(self):
        self.index()
        self.run_pipeline()
        self.wipe_chroma()
        status = self.status()
        self.assertEqual(status["status"], "NEEDS_REINDEX", status)
        with self.Session() as db:  # reading a status must not change it
            self.assertEqual(db.query(Document).one().status, DocumentStatus.INDEXED)
        calls, self.drive.calls = self.embed_calls, []
        self.assertEqual(self.index()["status"], "queued")
        self.run_pipeline()
        self.assertEqual(self.status()["status"], "INDEXED")
        self.assertEqual(self.embed_calls, calls)
        self.assertFalse([c for c in self.drive.calls if "alt" in c])

    def test_unreachable_vector_db_does_not_invalidate_the_index(self):
        self.index()
        self.run_pipeline()
        with mock.patch.object(chroma_config, "_document_chunks_collection", None), \
                mock.patch.object(chroma_config, "_chroma_client", mock.Mock(
                    get_or_create_collection=mock.Mock(side_effect=ConnectionError))):
            self.assertEqual(self.status()["status"], "INDEXED")
            self.assertEqual(self.index()["status"], "already_indexed")
            self.assertEqual(self.api.delete("/api/books/book1/index").status_code, 503)
        self.assertEqual(self.status()["status"], "INDEXED")

    def test_documents_wrongly_marked_failed_by_older_versions_recover(self):
        self.index()
        self.run_pipeline()
        with self.Session() as db:
            for row in (db.query(Document).one(), db.query(DocumentProcessing).one()):
                row.status = DocumentStatus.FAILED
            row.error_message = "Vector index is missing from database. Please click Re-index."
            db.commit()
        self.assertEqual(self.status()["status"], "INDEXED")
        self.assertEqual(self.index()["status"], "already_indexed")
        with self.Session() as db:
            self.assertEqual(db.query(Document).one().status, DocumentStatus.INDEXED)

    def test_failed_batch_fails_the_run_and_retry_resumes(self):
        self.index()
        self.embed_error = 2
        delivered = self.run_pipeline()
        status = self.status()
        self.assertEqual(status["status"], "FAILED")
        self.assertIn("embedding API down", status["error_message"])
        dlq = [p for t, p in delivered if t == topics.TOPIC_PDF_DLQ]
        self.assertTrue(dlq)
        self.assertNotIn("chunks", dlq[0]["original_event"])
        self.embed_error, self.embed_calls = None, 0
        self.assertEqual(self.index()["status"], "queued")
        delivered = self.run_pipeline()
        self.assertEqual(self.status()["status"], "INDEXED")
        batches = len([1 for t, _ in delivered if t == topics.TOPIC_PDF_CHUNKED])
        self.assertEqual(self.embed_calls, batches - 1)  # the first batch came from the cache

    def test_events_of_a_superseded_run_are_ignored(self):
        self.index()
        old, self.queue = self.queue, []
        self.index(force=True)
        self.queue = old + self.queue
        delivered = self.run_pipeline()
        self.assertEqual(len([1 for t, _ in delivered if t == topics.TOPIC_PDF_FETCHED]), 1)
        self.assertEqual(self.status()["status"], "INDEXED")

    def test_removing_the_index_cancels_a_running_job(self):
        self.index()
        self.api.delete("/api/books/book1/index").raise_for_status()
        self.run_pipeline()
        self.assertEqual(self.status()["status"], "UPLOADED")

    def test_stalled_run_can_be_restarted(self):
        self.index()
        self.queue.clear()
        with self.Session() as db:
            old = datetime.now(timezone.utc) - 2 * state.STALE_AFTER
            doc, rec = db.query(Document).one(), db.query(DocumentProcessing).one()
            doc.created_at = rec.started_at = old
            doc.updated_at = old
            db.commit()
        self.assertEqual(self.status()["status"], "FAILED")
        self.assertEqual(self.index()["status"], "queued")

    def test_changed_file_is_reindexed_and_old_chunks_disappear(self):
        self.index()
        self.run_pipeline()
        self.drive.put("book1", make_pdf(book_pages("tensor products", 5)))
        self.assertEqual(self.library()["indexStatuses"]["book1"]["status"], "NEEDS_REINDEX")
        self.assertEqual(self.index()["status"], "queued")
        self.run_pipeline()
        status = self.library()["indexStatuses"]["book1"]
        self.assertEqual((status["status"], status["total_pages"]), ("INDEXED", 5))
        self.assertEqual(self.chunk_count(), status["total_chunks"])
        self.assertIn("tensor products", self.api.get("/api/books/book1/markdown").json()["markdown"])

    def test_queue_failure_is_reported(self):
        with mock.patch.object(books_controller, "publish_event", side_effect=ConnectionError("no broker")):
            self.assertEqual(self.api.post("/api/books/book1/index").status_code, 503)
        self.assertEqual(self.status()["status"], "FAILED")

    # ── library ──
    def test_library_returns_everything_the_dashboard_needs(self):
        folder = "application/vnd.google-apps.folder"
        self.drive.add("f1", "Maths", mime=folder)
        self.drive.add("notes", "Cloud PDF Reader Notes", mime=folder)
        self.drive.add("notes-b1", "Book One", mime=folder, parents=("notes",))
        self.drive.add("book2", "Book Two.pdf", self.pdf, parents=("f1",))
        self.drive.add("book3", "Book Three.pdf", self.pdf)
        self.drive.add("note1", "Note.pdf", self.pdf, parents=("notes-b1",))
        self.index()
        self.run_pipeline()
        self.drive.calls = []
        data = self.library()
        self.assertEqual({b["id"]: b["directoryId"] for b in data["books"]}, {"book1": None, "book2": "f1", "book3": None})
        self.assertEqual([(f["id"], f["book_count"]) for f in data["folders"]], [("f1", 1)])
        self.assertEqual({k: v["status"] for k, v in data["indexStatuses"].items()},
                         {"book1": "INDEXED", "book2": "UPLOADED", "book3": "UPLOADED"})
        self.assertEqual([f["id"] for f in self.api.get("/api/directories").json()], ["f1"])
        notes = self.api.get("/api/notes/drive").json()
        self.assertEqual([[n["id"] for n in g["notes"]] for g in notes], [["note1"]])

    def test_library_loads_without_database(self):
        with mock.patch.object(db_config, "SessionLocal", side_effect=ConnectionError):
            data = self.library()
        self.assertEqual(len(data["books"]), 1)
        self.assertIsNone(data["indexStatuses"])

    def test_progress_save_never_destroys_other_data(self):
        rects = [{"x": 1.0, "y": 2.0, "width": 3.0, "height": 4.0}]
        highlight = {"id": "h", "page": 1, "x": 1, "y": 1, "width": 1, "height": 1,
                     "color": "#fff", "createdAt": "now", "rects": rects}
        self.drive.put("sync", json.dumps({"books": {"odd": {"currentPage": "not a number"}}}).encode())
        self.api.patch("/api/books/book1/progress", json={"currentPage": 7, "highlights": [highlight]}).raise_for_status()
        self.assertEqual(set(self.drive.sync_books), {"odd", "book1"})
        self.assertEqual(self.drive.sync_books["book1"]["highlights"][0]["rects"], rects)
        self.assertEqual(self.library()["syncData"]["books"]["book1"]["currentPage"], 7)

        before = self.drive.content["sync"]
        self.drive.break_sync_download = True
        self.assertEqual(self.api.patch("/api/books/book1/progress", json={"currentPage": 9}).status_code, 502)
        self.assertEqual(self.drive.content["sync"], before)

    # ── PDF content ──
    def test_pdf_is_served_in_ranges_from_cache(self):
        version = hashlib.md5(self.pdf).hexdigest()
        url = f"/api/books/book1/content?v={version}"
        full = self.api.get(url)
        self.assertEqual((full.status_code, full.content), (200, self.pdf))
        self.assertEqual(full.headers["accept-ranges"], "bytes")
        self.assertIn("max-age", full.headers["cache-control"])
        part = self.api.get(url, headers={"Range": "bytes=100-199"})
        self.assertEqual((part.status_code, part.content), (206, self.pdf[100:200]))
        self.index()
        self.run_pipeline()
        self.assertEqual(self.api.get(url).content, self.pdf)
        downloads = [c for c in self.drive.calls if c == "GET /drive/v3/files/book1"]
        self.assertEqual(len(downloads), 2)  # one download, one metadata request

    def test_replaced_pdf_is_downloaded_again_once(self):
        self.api.get("/api/books/book1/content")
        new = make_pdf(["A new edition."])
        self.drive.put("book1", new)
        self.assertEqual(self.api.get(f"/api/books/book1/content?v={hashlib.md5(new).hexdigest()}").content, new)
        self.drive.calls = []
        for _ in range(3):
            self.api.get("/api/books/book1/content?v=outdated")
        self.assertEqual(len(self.drive.calls), 1)

    def test_missing_file_is_404_not_a_logout(self):
        self.assertEqual(self.api.get("/api/books/gone/content").status_code, 404)

    def test_delete_removes_everything(self):
        self.index()
        self.run_pipeline()
        self.api.patch("/api/books/book1/progress", json={"currentPage": 2})
        self.api.delete("/api/books/book1").raise_for_status()
        self.assertEqual((self.chunk_count(), self.drive.sync_books), (0, {}))
        self.assertEqual([p for p in storage.base_dir.rglob("*") if p.is_file()], [])

    # ── retrieval ──
    def test_folder_scope_uses_drive_folders_and_results_are_reranked(self):
        self.drive.add("f1", "Maths", mime="application/vnd.google-apps.folder")
        self.drive.add("book2", "Book Two.pdf", make_pdf(book_pages("topology", 3)), parents=("f1",))
        for book in ("book1", "book2"):
            self.index(book)
            self.run_pipeline()
        real_client = httpx.Client
        with mock.patch.object(drive.httpx, "Client", lambda **k: real_client(transport=httpx.MockTransport(self.drive.handle))):
            response = self.api.post("/api/chat/query", json={
                "query": "topology", "scope": {"type": "FOLDER", "id": "f1"}, "n_results": 3})
        results = response.json()["results"]
        self.assertEqual(len(results), 3)
        self.assertEqual({r["metadata"]["document_id"] for r in results}, {self.status("book2")["document_id"]})
        self.assertGreater(len(self.rerank.call_args.args[1]), 3)


class SplitterTest(unittest.TestCase):
    def test_headings_stay_with_their_text(self):
        body = "Sentence about the topic. " * 20
        chunks = markdown_splitter(f"# Title\n\n## 1.1 Intro\n\n{body}\n\n## 1.2 Next\n\n{body}")
        self.assertEqual(len(chunks), 2)
        self.assertTrue(chunks[0].startswith("# Title"))
        self.assertIn("1.1 Intro", chunks[0])


if __name__ == "__main__":
    unittest.main()
