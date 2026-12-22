from typing import Dict, List, Optional

from pydantic import Field

from app.schema.document_processing import DocumentProcessingResponse
from app.schema.folder import FolderResponse
from app.schemas import LibraryResponse


class LibraryBootstrapResponse(LibraryResponse):
    """Everything the dashboard needs on load, from one request."""

    folders: List[FolderResponse] = Field(default_factory=list)
    # One entry per book, keyed by book id. None: the database was unreachable, status unknown.
    indexStatuses: Optional[Dict[str, DocumentProcessingResponse]] = None
