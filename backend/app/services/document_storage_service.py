import hashlib
import io
import os
import shutil
import uuid
from pathlib import Path
from typing import List, Optional

import numpy as np

# Base storage directory for documents: backend/storage/documents/
BASE_STORAGE_DIR = Path(__file__).resolve().parents[2] / "storage" / "documents"


class DocumentStorageService:
    """
    Manages persistent filesystem storage for user documents.
    Directory structure:
        backend/storage/documents/{user_id}/{document_id}/
            ├── source.pdf      # PDF from Google Drive (reader and indexer share it)
            ├── source.md5      # MD5 of source.pdf, compared with Drive's md5Checksum
            ├── parsed.md       # Extracted Markdown text
            └── embeddings/     # Embedding vectors keyed by model + text hash
    A PDF that was opened but never indexed has no Document row; it lives under
    the pseudo document id "drive-{google_drive_file_id}" until it is indexed.
    """

    def __init__(self, base_dir: Path = BASE_STORAGE_DIR):
        self.base_dir = base_dir
        self.base_dir.mkdir(parents=True, exist_ok=True)

    @staticmethod
    def drive_cache_id(drive_file_id: str) -> str:
        return f"drive-{drive_file_id}"

    def _dir(self, user_id: str, document_id: str) -> Path:
        """Document directory path; rejects ids that would escape the storage root."""
        for part in (str(user_id), str(document_id)):
            if not part or part in (".", "..") or any(c in part for c in "/\\:"):
                raise ValueError(f"Invalid storage id: {part!r}")
        return self.base_dir / str(user_id) / str(document_id)

    @staticmethod
    def _write_atomic(path: Path, data: bytes) -> None:
        """Readers never see a half-written file, even if the process dies mid-write."""
        path.parent.mkdir(parents=True, exist_ok=True)
        tmp = path.with_name(f"{uuid.uuid4().hex}.tmp")
        try:
            tmp.write_bytes(data)
            os.replace(tmp, path)
        finally:
            tmp.unlink(missing_ok=True)

    def get_pdf_path(self, user_id: str, document_id: str) -> Path:
        return self._dir(user_id, document_id) / "source.pdf"

    def get_markdown_path(self, user_id: str, document_id: str) -> Path:
        return self._dir(user_id, document_id) / "parsed.md"

    @staticmethod
    def _non_empty(path: Path) -> bool:
        return path.is_file() and path.stat().st_size > 0

    def has_pdf(self, user_id: str, document_id: str) -> bool:
        return self._non_empty(self.get_pdf_path(user_id, document_id))

    def has_markdown(self, user_id: str, document_id: str) -> bool:
        return self._non_empty(self.get_markdown_path(user_id, document_id))

    def save_pdf(self, user_id: str, document_id: str, pdf_bytes: bytes) -> Path:
        """
        Persists PDF bytes into source.pdf. Replacing a PDF with different content
        drops the Markdown parsed from the old one.
        """
        pdf_path = self.get_pdf_path(user_id, document_id)
        digest = hashlib.md5(pdf_bytes).hexdigest()
        if self.pdf_md5(user_id, document_id) not in (None, digest):
            self.get_markdown_path(user_id, document_id).unlink(missing_ok=True)
        self._write_atomic(pdf_path, pdf_bytes)
        self._write_atomic(pdf_path.with_name("source.md5"), digest.encode())
        return pdf_path

    def pdf_md5(self, user_id: str, document_id: str) -> Optional[str]:
        """MD5 of the cached PDF (computed once, then read from source.md5)."""
        pdf_path = self.get_pdf_path(user_id, document_id)
        if not self._non_empty(pdf_path):
            return None
        sidecar = pdf_path.with_name("source.md5")
        if sidecar.is_file():
            return sidecar.read_text().strip()
        with pdf_path.open("rb") as f:
            digest = hashlib.file_digest(f, "md5").hexdigest()
        self._write_atomic(sidecar, digest.encode())
        return digest

    def adopt_drive_cache(self, user_id: str, document_id: str, drive_file_id: str) -> None:
        """Moves a PDF cached before indexing into the document's own directory."""
        cache_dir = self._dir(user_id, self.drive_cache_id(drive_file_id))
        if not cache_dir.is_dir():
            return
        source = cache_dir / "source.pdf"
        if not self.has_pdf(user_id, document_id) and self._non_empty(source):
            self.save_pdf(user_id, document_id, source.read_bytes())
        shutil.rmtree(cache_dir, ignore_errors=True)

    def save_markdown(self, user_id: str, document_id: str, markdown_text: str) -> Path:
        md_path = self.get_markdown_path(user_id, document_id)
        self._write_atomic(md_path, markdown_text.encode("utf-8"))
        return md_path

    def read_markdown(self, user_id: str, document_id: str) -> Optional[str]:
        md_path = self.get_markdown_path(user_id, document_id)
        return md_path.read_text(encoding="utf-8") if md_path.is_file() else None

    # ── Embedding cache ───────────────────────────────────────────────────────
    # Rebuilding a lost vector index, or resuming a failed run, reuses these
    # vectors instead of paying for the embedding API again.

    def _embedding_path(self, user_id: str, document_id: str, model: str, texts: List[str]) -> Path:
        digest = hashlib.sha256()
        for part in (model, *texts):
            digest.update(part.encode("utf-8"))
            digest.update(b"\0")
        return self._dir(user_id, document_id) / "embeddings" / f"{digest.hexdigest()[:32]}.npy"

    def load_embeddings(
        self, user_id: str, document_id: str, model: str, texts: List[str]
    ) -> Optional[List[List[float]]]:
        path = self._embedding_path(user_id, document_id, model, texts)
        if not path.is_file():
            return None
        try:
            vectors = np.load(path, allow_pickle=False)
        except (OSError, ValueError):
            return None
        return vectors.tolist() if len(vectors) == len(texts) else None

    def save_embeddings(
        self, user_id: str, document_id: str, model: str, texts: List[str], vectors: List[List[float]]
    ) -> None:
        buffer = io.BytesIO()
        np.save(buffer, np.asarray(vectors, dtype=np.float32), allow_pickle=False)
        self._write_atomic(self._embedding_path(user_id, document_id, model, texts), buffer.getvalue())

    def cleanup_document(self, user_id: str, document_id: str) -> None:
        """Removes the document directory and all contents."""
        shutil.rmtree(self._dir(user_id, document_id), ignore_errors=True)


document_storage_service = DocumentStorageService()
